import * as Y from 'yjs';
import type {
  TeamDocument,
  TeamMember,
  PtoSpan,
  ExtraDayOff,
} from '../../domain/timeline/teamTypes';
import { DEFAULT_TEAM_SETTINGS } from '../../domain/timeline/teamTypes';
import type { TeamStore } from './teamStore';
import {
  cleanWorkPriorityLabel,
  DEFAULT_WORK_PRIORITIES,
  type WorkPriorityLevel,
  withWorkPrioritiesReordered,
} from '../../domain/requirements/workPriority';
import {
  cleanStatusLabel,
  DEFAULT_WORKFLOW,
  isStatusCategory,
  isUsableWorkflow,
  STATUS_CATEGORY_COLORS,
  type WorkflowStatus,
  withStatusesReordered,
  withStatusRemoved,
  withStatusSaved,
} from '../../domain/requirements/workflow';
import {
  type ItemTemplate,
  parseItemTemplate,
  withTemplateSaved,
} from '../../domain/requirements/itemTemplates';

/** The Y.Map of the team's templates - see the schema below. */
export const ITEM_TEMPLATES_MAP = 'itemTemplates';
/** The Y.Map of the team's priority levels - see the schema below. */
export const PRIORITY_LEVELS_MAP = 'priorityLevels';
/** The key in "settings" that says the team has levels of its own. */
export const PRIORITIES_CUSTOMIZED_KEY = 'prioritiesCustomized';
/** The Y.Map of the team's workflow statuses - kept as the priority levels are. */
export const WORKFLOW_STATUSES_MAP = 'workflowStatuses';
export const STATUSES_CUSTOMIZED_KEY = 'statusesCustomized';

/**
 * Yjs-backed TeamStore. See teamStore.ts for why the operations are
 * shaped the way they are; this file is about the schema choices that
 * make those operations merge correctly under concurrent, independent
 * edits from different peers.
 *
 * Schema (all held on the given Y.Doc):
 *  - "memberOrder": Y.Array<string> - member ids, in display order. A
 *    separate ordering array (rather than relying on Y.Map iteration
 *    order, which isn't something to depend on) lets concurrent inserts
 *    from different peers merge into one deterministic combined order,
 *    the same way Yjs's array CRDT is designed to handle concurrent
 *    inserts generally.
 *  - "members": Y.Map<string, Y.Map> - keyed by member id. Each value is
 *    itself a Y.Map (NOT a plain object) holding that member's own
 *    scalar fields (name, role, avatarColor, defaultPointsPerDay) plus a
 *    nested Y.Array for ptoSpans. This nesting is the important part:
 *    if a member were stored as a single plain object value, Yjs would
 *    only be able to merge at the granularity of "the whole member
 *    changed" - one peer's edit would overwrite another's, even if they
 *    touched different fields. With each field as its own key on a
 *    nested Y.Map, two peers editing DIFFERENT fields of the SAME
 *    member (e.g. one changes name, another changes role) both survive
 *    the merge, which is the actual point of using a CRDT here.
 *  - "extraDaysOff": Y.Map<string, ExtraDayOff> - keyed by id, plain
 *    object values. No operation ever patches an existing entry's
 *    fields (only add/delete), so there's nothing to gain from nesting
 *    these the way members are nested - a plain value per id, replaced
 *    wholesale on the rare case of a concurrent double-write to the same
 *    id, is sufficient. No separate ordering array either: display order
 *    for these doesn't need to reflect insertion order the way a
 *    member list does.
 *  - "settings": Y.Map - the two scalar settings fields directly as
 *    keys. extraDaysOff is deliberately NOT part of this map (see
 *    TeamStore.updateSettings's doc comment).
 *  - "priorityLevels": Y.Map<string, Y.Map> - keyed by level id, each a
 *    nested Y.Map of label, color and rank, so renaming one level while
 *    someone else reorders the list keeps both changes. The order is each
 *    level's own `rank` (ties broken by id) rather than a separate array:
 *    a reorder rewrites ranks, and two concurrent reorders settle rank by
 *    rank instead of leaving duplicate entries behind. Empty until the team
 *    first changes its levels - "settings" then gets `prioritiesCustomized`
 *    and every level is written, defaults included. Until then nothing is
 *    stored and the snapshot leaves `priorities` out, for the reason
 *    writeDefaults below gives: defaults written by every browser that opens
 *    the team would be concurrent with a real change.
 *  - "workflowStatuses": Y.Map<string, Y.Map> - the team's statuses, keyed
 *    by id, each a nested Y.Map of label, color, category and rank. Kept
 *    exactly as "priorityLevels" is, for the same reasons, with
 *    `statusesCustomized` in "settings". A set of statuses work could not be
 *    done with (two people each removing a different one of the last two
 *    finishing statuses, say) reads as the defaults rather than as broken.
 *  - "itemTemplates": Y.Map<string, Y.Map> - the templates for new items,
 *    keyed by id, each a nested Y.Map of its fields and a rank, so that
 *    renaming one while someone else writes its text keeps both. There are
 *    no defaults to write, so nothing says whether the team changed them.
 *
 * ptoSpans themselves are a Y.Array of plain objects (not further nested
 * per-span Y.Maps) because, like extraDaysOff, no operation ever patches
 * an existing span's fields - only whole-span add/delete.
 */
export interface YjsTeamStoreOptions {
  /**
   * Write DEFAULT_TEAM_SETTINGS into a document that has no settings yet.
   * On by default, as it always was.
   *
   * Off for a workspace's team (workspaceTeam.ts), which is opened before
   * what the store holds has arrived. Defaults written then are concurrent
   * with the real settings, and Yjs settles concurrent writes to one key by
   * client id, not by time - so a browser opening the team for the first
   * time could put everyone's settings back to the defaults. The snapshot
   * reads the defaults for anything unset either way.
   */
  writeDefaults?: boolean;
}

export function createYjsTeamStore(doc: Y.Doc, options: YjsTeamStoreOptions = {}): TeamStore {
  const memberOrder = doc.getArray<string>('memberOrder');
  const members = doc.getMap<Y.Map<unknown>>('members');
  const extraDaysOff = doc.getMap<ExtraDayOff>('extraDaysOff');
  const settings = doc.getMap<unknown>('settings');
  const priorityLevels = doc.getMap<Y.Map<unknown>>(PRIORITY_LEVELS_MAP);

  /** The team's own levels in rank order, or undefined when it has never
   * changed them. */
  function readPriorities(): WorkPriorityLevel[] | undefined {
    if (settings.get(PRIORITIES_CUSTOMIZED_KEY) !== true && priorityLevels.size === 0) {
      return undefined;
    }
    const ranked: { level: WorkPriorityLevel; rank: number }[] = [];
    for (const [id, m] of priorityLevels.entries()) {
      const label = m.get('label');
      if (typeof label !== 'string' || cleanWorkPriorityLabel(label) === '') continue;
      const color = m.get('color');
      const rank = m.get('rank');
      ranked.push({
        level: {
          id,
          label: cleanWorkPriorityLabel(label),
          color: typeof color === 'string' && color !== '' ? color : '#8b90a0',
        },
        rank: typeof rank === 'number' && Number.isFinite(rank) ? rank : Number.MAX_SAFE_INTEGER,
      });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.level.id.localeCompare(b.level.id));
    return ranked.map((entry) => entry.level);
  }

  function writeLevel(level: WorkPriorityLevel, rank: number): void {
    let m = priorityLevels.get(level.id);
    if (!m) {
      m = new Y.Map<unknown>();
      priorityLevels.set(level.id, m);
    }
    if (m.get('label') !== level.label) m.set('label', level.label);
    if (m.get('color') !== level.color) m.set('color', level.color);
    if (m.get('rank') !== rank) m.set('rank', rank);
  }

  /** Inside a transaction: makes the levels the team's own, writing out the
   * defaults if it had none, and returns them. */
  function ownPriorities(): WorkPriorityLevel[] {
    const existing = readPriorities();
    if (existing) return existing;
    settings.set(PRIORITIES_CUSTOMIZED_KEY, true);
    DEFAULT_WORK_PRIORITIES.forEach((level, index) => writeLevel(level, index));
    return [...DEFAULT_WORK_PRIORITIES];
  }

  const workflowStatuses = doc.getMap<Y.Map<unknown>>(WORKFLOW_STATUSES_MAP);

  /** The team's own statuses in rank order, or undefined when it has never
   * changed them. */
  function readStatuses(): WorkflowStatus[] | undefined {
    if (settings.get(STATUSES_CUSTOMIZED_KEY) !== true && workflowStatuses.size === 0) {
      return undefined;
    }
    const ranked: { status: WorkflowStatus; rank: number }[] = [];
    for (const [id, m] of workflowStatuses.entries()) {
      const label = m.get('label');
      const category = m.get('category');
      if (typeof label !== 'string' || cleanStatusLabel(label) === '') continue;
      if (!isStatusCategory(category)) continue;
      const color = m.get('color');
      const rank = m.get('rank');
      ranked.push({
        status: {
          id,
          label: cleanStatusLabel(label),
          color:
            typeof color === 'string' && color !== '' ? color : STATUS_CATEGORY_COLORS[category],
          category,
        },
        rank: typeof rank === 'number' && Number.isFinite(rank) ? rank : Number.MAX_SAFE_INTEGER,
      });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.status.id.localeCompare(b.status.id));
    return ranked.map((entry) => entry.status);
  }

  function writeStatus(status: WorkflowStatus, rank: number): void {
    let m = workflowStatuses.get(status.id);
    if (!m) {
      m = new Y.Map<unknown>();
      workflowStatuses.set(status.id, m);
    }
    if (m.get('label') !== status.label) m.set('label', status.label);
    if (m.get('color') !== status.color) m.set('color', status.color);
    if (m.get('category') !== status.category) m.set('category', status.category);
    if (m.get('rank') !== rank) m.set('rank', rank);
  }

  /** Inside a transaction: makes the statuses the team's own, writing out
   * the defaults if it had none, and returns them. */
  function ownStatuses(): WorkflowStatus[] {
    const existing = readStatuses();
    if (existing && isUsableWorkflow(existing)) return existing;
    settings.set(STATUSES_CUSTOMIZED_KEY, true);
    for (const id of [...workflowStatuses.keys()]) workflowStatuses.delete(id);
    DEFAULT_WORKFLOW.forEach((status, index) => writeStatus(status, index));
    return [...DEFAULT_WORKFLOW];
  }

  /** Inside a transaction: makes the stored statuses exactly `next`. */
  function writeStatuses(next: readonly WorkflowStatus[]): void {
    const keep = new Set(next.map((status) => status.id));
    for (const id of [...workflowStatuses.keys()]) {
      if (!keep.has(id)) workflowStatuses.delete(id);
    }
    next.forEach((status, index) => writeStatus(status, index));
  }

  const itemTemplates = doc.getMap<Y.Map<unknown>>(ITEM_TEMPLATES_MAP);

  function readTemplates(): ItemTemplate[] {
    const rankOf = (id: string) => (itemTemplates.get(id)?.get('rank') as number | undefined) ?? 0;
    return [...itemTemplates.entries()]
      .map(([id, m]) => parseItemTemplate({ ...m.toJSON(), id }))
      .filter((template): template is ItemTemplate => template !== null)
      .sort((a, b) => rankOf(a.id) - rankOf(b.id) || a.id.localeCompare(b.id));
  }

  /** Inside a transaction: writes what differs, field by field. */
  function writeTemplate(template: ItemTemplate): void {
    let m = itemTemplates.get(template.id);
    if (!m) {
      const ranks = [...itemTemplates.values()].map((other) => (other.get('rank') as number) ?? 0);
      m = new Y.Map<unknown>([['rank', Math.max(-1, ...ranks) + 1]]);
      itemTemplates.set(template.id, m);
    }
    const { id: _id, ...fields } = template;
    void _id;
    for (const [key, value] of Object.entries(fields)) {
      if (m.get(key) !== value) m.set(key, value);
    }
  }

  // One-time defaults, matching DEFAULT_TEAM_SETTINGS, if this is a
  // brand-new doc with nothing in it yet. Guarded by a key check so
  // joining an ALREADY-populated doc (the normal case - syncing to an
  // existing session) never stomps on real data with defaults.
  if (options.writeDefaults !== false && !settings.has('defaultPointsPerDay')) {
    doc.transact(() => {
      settings.set('defaultPointsPerDay', DEFAULT_TEAM_SETTINGS.defaultPointsPerDay);
      settings.set('excludeUsHolidays', DEFAULT_TEAM_SETTINGS.excludeUsHolidays);
    });
  }

  function memberMapToPlain(id: string, m: Y.Map<unknown>): TeamMember {
    return {
      id,
      name: m.get('name') as string,
      role: m.get('role') as string | undefined,
      avatarColor: m.get('avatarColor') as string | undefined,
      defaultPointsPerDay: m.get('defaultPointsPerDay') as number | undefined,
      ptoSpans: (m.get('ptoSpans') as Y.Array<PtoSpan>).toArray(),
    };
  }

  function buildSnapshot(): TeamDocument {
    // An id can be in the order twice: two browsers adding the same member
    // at the same moment (each moving a document's roster into its
    // workspace, say) both push it. The member itself is one map entry, so
    // it is listed once, where it first appears.
    const listed = new Set<string>();
    const priorities = readPriorities();
    const statuses = readStatuses();
    const templates = readTemplates();
    // Only when the team has set it, so a team that has not keeps exactly
    // the keys it always had.
    const maxChampions = settings.get('maxChampions');
    return {
      members: memberOrder
        .toArray()
        .map((id) => {
          if (listed.has(id)) return null;
          listed.add(id);
          const m = members.get(id);
          return m ? memberMapToPlain(id, m) : null;
        })
        .filter((m): m is TeamMember => m !== null),
      settings: {
        defaultPointsPerDay:
          (settings.get('defaultPointsPerDay') as number | undefined) ??
          DEFAULT_TEAM_SETTINGS.defaultPointsPerDay,
        excludeUsHolidays:
          (settings.get('excludeUsHolidays') as boolean | undefined) ??
          DEFAULT_TEAM_SETTINGS.excludeUsHolidays,
        extraDaysOff: Array.from(extraDaysOff.values()),
        ...(priorities ? { priorities } : {}),
        ...(statuses ? { statuses } : {}),
        ...(typeof maxChampions === 'number' ? { maxChampions } : {}),
        ...(templates.length > 0 ? { itemTemplates: templates } : {}),
      },
    };
  }

  // Cached so getSnapshot() returns a stable reference between actual
  // changes - required for React's useSyncExternalStore (which this
  // interface is shaped to support) to avoid re-rendering, or looping,
  // when nothing has actually changed.
  let cached = buildSnapshot();
  const listeners = new Set<() => void>();

  const recomputeAndNotify = () => {
    cached = buildSnapshot();
    for (const listener of listeners) listener();
  };

  // observeDeep fires on any change anywhere within the nested structure
  // (a field on a member, a ptoSpans array insert, a settings key, an
  // order change) - covers every mutation path below, and just as
  // importantly, changes that arrive from syncing with a remote peer,
  // not only ones made through this store's own methods.
  /** Kept so destroy() can detach exactly what was attached - listing them
   * again by hand would drift the moment a collection is added. */
  const observed = [
    memberOrder,
    members,
    extraDaysOff,
    settings,
    priorityLevels,
    workflowStatuses,
    itemTemplates,
  ];
  for (const target of observed) target.observeDeep(recomputeAndNotify);
  let destroyed = false;

  return {
    getSnapshot: () => cached,

    /** Detaches the observers registered above. Idempotent: a second call is a
     * no-op rather than an error, so teardown paths can be defensive. */
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const target of observed) target.unobserveDeep(recomputeAndNotify);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    addMember: (member) => {
      doc.transact(() => {
        const m = new Y.Map<unknown>();
        m.set('name', member.name);
        m.set('role', member.role);
        m.set('avatarColor', member.avatarColor);
        m.set('defaultPointsPerDay', member.defaultPointsPerDay);
        const ptoArr = new Y.Array<PtoSpan>();
        ptoArr.push(member.ptoSpans);
        m.set('ptoSpans', ptoArr);
        members.set(member.id, m);
        memberOrder.push([member.id]);
      });
    },

    updateMember: (memberId, patch) => {
      const m = members.get(memberId);
      if (!m) return;
      doc.transact(() => {
        for (const [key, value] of Object.entries(patch)) {
          m.set(key, value);
        }
      });
    },

    deleteMember: (memberId) => {
      doc.transact(() => {
        members.delete(memberId);
        // Every occurrence, last first so the earlier indexes stay valid:
        // see buildSnapshot for how an id comes to be listed twice.
        const order = memberOrder.toArray();
        for (let idx = order.length - 1; idx >= 0; idx--) {
          if (order[idx] === memberId) memberOrder.delete(idx, 1);
        }
      });
    },

    addPtoSpan: (memberId, span) => {
      const m = members.get(memberId);
      if (!m) return;
      (m.get('ptoSpans') as Y.Array<PtoSpan>).push([span]);
    },

    deletePtoSpan: (memberId, ptoId) => {
      const m = members.get(memberId);
      if (!m) return;
      const ptoArr = m.get('ptoSpans') as Y.Array<PtoSpan>;
      const idx = ptoArr.toArray().findIndex((p) => p.id === ptoId);
      if (idx !== -1) ptoArr.delete(idx, 1);
    },

    addExtraDayOff: (extra) => {
      extraDaysOff.set(extra.id, extra);
    },

    deleteExtraDayOff: (extraId) => {
      extraDaysOff.delete(extraId);
    },

    updateSettings: (patch) => {
      doc.transact(() => {
        for (const [key, value] of Object.entries(patch)) {
          settings.set(key, value);
        }
      });
    },

    savePriority: (level) => {
      doc.transact(() => {
        const levels = ownPriorities();
        const index = levels.findIndex((l) => l.id === level.id);
        writeLevel(level, index === -1 ? levels.length : index);
      });
    },

    deletePriority: (levelId) => {
      doc.transact(() => {
        ownPriorities();
        priorityLevels.delete(levelId);
      });
    },

    reorderPriorities: (orderedIds) => {
      doc.transact(() => {
        withWorkPrioritiesReordered(ownPriorities(), orderedIds).forEach((level, index) =>
          writeLevel(level, index),
        );
      });
    },

    setPriorities: (levels) => {
      doc.transact(() => {
        settings.set(PRIORITIES_CUSTOMIZED_KEY, true);
        const keep = new Set(levels.map((l) => l.id));
        for (const id of [...priorityLevels.keys()]) {
          if (!keep.has(id)) priorityLevels.delete(id);
        }
        levels.forEach((level, index) => writeLevel(level, index));
      });
    },

    saveStatus: (status) => {
      doc.transact(() => writeStatuses(withStatusSaved(ownStatuses(), status)));
    },

    deleteStatus: (statusId) => {
      doc.transact(() => writeStatuses(withStatusRemoved(ownStatuses(), statusId)));
    },

    reorderStatuses: (orderedIds) => {
      doc.transact(() => writeStatuses(withStatusesReordered(ownStatuses(), orderedIds)));
    },

    setStatuses: (statuses) => {
      doc.transact(() => {
        settings.set(STATUSES_CUSTOMIZED_KEY, true);
        writeStatuses(statuses);
      });
    },

    saveItemTemplate: (template) => {
      doc.transact(() => withTemplateSaved(readTemplates(), template).forEach(writeTemplate));
    },

    deleteItemTemplate: (templateId) => {
      itemTemplates.delete(templateId);
    },
  };
}
