import { type ItemTemplate, withTemplateSaved } from '../../domain/requirements/itemTemplates';
import type {
  TeamDocument,
  TeamMember,
  PtoSpan,
  ExtraDayOff,
  TeamSettings,
} from '../../domain/timeline/teamTypes';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import {
  sameWorkPriorities,
  type WorkPriorityLevel,
  withWorkPrioritiesReordered,
  withWorkPriorityRemoved,
  withWorkPrioritySaved,
  workPrioritiesOf,
} from '../../domain/requirements/workPriority';
import {
  sameWorkflow,
  type Workflow,
  type WorkflowStatus,
  withStatusesReordered,
  withStatusRemoved,
  withStatusSaved,
  workflowOf,
} from '../../domain/requirements/workflow';

/**
 * TeamStore is the seam between "how the team document is stored" and
 * everything in the app that reads or mutates it. There are two
 * implementations: createLocalTeamStore (this file - plain in-memory
 * state, functionally identical to the useState-based approach the app
 * uses today) and createYjsTeamStore (yjsTeamStore.ts - Yjs-backed, for
 * collaborative sessions). Every component and domain function should be
 * able to work against this interface without knowing or caring which
 * implementation is behind it.
 *
 * The operations here are deliberately narrow and named, mirroring every
 * mutation TeamView.tsx currently performs via its single generic
 * onUpdateTeam((prev) => newDoc) callback - add/update/delete member,
 * add/delete PTO span, add/delete extra day off, update the two scalar
 * settings fields. This is not an arbitrary API design choice: a
 * "replace the whole document" callback is exactly the pattern a CRDT
 * cannot merge correctly under. If two people concurrently called
 * onUpdateTeam with two different whole-document replacements, one would
 * silently overwrite the other - indistinguishable from naive
 * last-write-wins, which defeats the reason for using a CRDT at all.
 * Named, narrow operations are what let the Yjs implementation translate
 * each one into a targeted change to a specific shared-type key, which
 * Yjs can then merge correctly against a concurrent, different targeted
 * change from another peer.
 *
 * getSnapshot/subscribe deliberately match the shape React's
 * useSyncExternalStore expects, so either implementation can be wired
 * into a component with that hook directly - the right, built-in way to
 * bridge a mutable external store (this one, or a Yjs doc) into React
 * without stale-closure bugs.
 */
export interface TeamStore {
  /**
   * Detaches every observer this store attached to the document (WS1 Step 1).
   *
   * The Yjs implementations register observeDeep handlers at construction and
   * previously had no way to remove them. That was survivable while a store
   * was built once per session, but the unified document model builds one per
   * DOCUMENT - so opening and closing documents would accumulate live
   * observers on documents still in memory, each rebuilding a snapshot on
   * every change.
   *
   * Safe to call more than once. Implementations that hold no document
   * resources may no-op.
   */
  destroy(): void;

  getSnapshot(): TeamDocument;
  subscribe(listener: () => void): () => void;

  addMember(member: TeamMember): void;
  updateMember(memberId: string, patch: Partial<Omit<TeamMember, 'id' | 'ptoSpans'>>): void;
  deleteMember(memberId: string): void;

  addPtoSpan(memberId: string, span: PtoSpan): void;
  deletePtoSpan(memberId: string, ptoId: string): void;

  addExtraDayOff(extra: ExtraDayOff): void;
  deleteExtraDayOff(extraId: string): void;

  /** extraDaysOff is intentionally excluded here - it has its own
   * add/delete operations above precisely because two different paths
   * that could both touch the same array is a footgun, especially once
   * a Yjs-backed implementation is involved. */
  updateSettings(
    patch: Partial<
      Pick<TeamSettings, 'defaultPointsPerDay' | 'excludeUsHolidays' | 'maxChampions'>
    >,
  ): void;

  /*
   * The team's priority levels for work (workPriority.ts). Named operations
   * for the same reason as everything above: renaming one level while
   * someone else reorders the list should keep both changes. A team that has
   * never changed its levels has the defaults, and the first change here
   * starts from them.
   */
  /** Adds `level` at the end, or changes its label and color where it is. */
  savePriority(level: WorkPriorityLevel): void;
  /** Removes a level. Items at it read as having no priority. */
  deletePriority(levelId: string): void;
  /** Puts the levels in this order, most urgent first. */
  reorderPriorities(orderedIds: readonly string[]): void;
  /** Replaces every level at once - for bringing a whole list across
   * (opening a file, a document joining a workspace), not for editing. */
  setPriorities(levels: readonly WorkPriorityLevel[]): void;

  /*
   * The statuses the team's work moves through (workflow.ts). Named
   * operations for the same reason as the priorities. A change that would
   * leave work with nowhere to start or to finish is not made.
   */
  /** Adds `status` at the end, or changes it where it is. */
  saveStatus(status: WorkflowStatus): void;
  /** Removes a status. Items in it read as not started. */
  deleteStatus(statusId: string): void;
  /** Puts the statuses in this order. */
  reorderStatuses(orderedIds: readonly string[]): void;
  /** Replaces every status at once - for bringing a whole list across, not
   * for editing. */
  setStatuses(statuses: Workflow): void;

  /*
   * The text new items start with (itemTemplates.ts).
   */
  /** Adds `template` at the end, or changes it where it is. As the default
   * of its type it takes over from the one that was. */
  saveItemTemplate(template: ItemTemplate): void;
  /** Items made from it keep their text. */
  deleteItemTemplate(templateId: string): void;
}

/** `settings` with other templates, and without the key when none are left. */
function withTemplates(
  settings: TeamSettings,
  change: (templates: readonly ItemTemplate[]) => ItemTemplate[],
): TeamSettings {
  const { itemTemplates, ...rest } = settings;
  const next = change(itemTemplates ?? []);
  return next.length > 0 ? { ...rest, itemTemplates: next } : rest;
}
const templateRemoved = (templateId: string) => (templates: readonly ItemTemplate[]) =>
  templates.filter((template) => template.id !== templateId);

/** `settings` after one of the status operations. */
function withStatuses(
  settings: TeamSettings,
  change: (workflow: Workflow) => WorkflowStatus[],
): TeamSettings {
  return { ...settings, statuses: change(workflowOf(settings)) };
}

/** `settings` after one of the priority operations, for the stores that
 * keep the list as one value. */
function withPriorities(
  settings: TeamSettings,
  change: (levels: readonly WorkPriorityLevel[]) => WorkPriorityLevel[],
): TeamSettings {
  return { ...settings, priorities: change(workPrioritiesOf(settings)) };
}

export function createLocalTeamStore(initial: TeamDocument = EMPTY_TEAM_DOCUMENT): TeamStore {
  let doc: TeamDocument = initial;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => doc,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    addMember: (member) => {
      doc = { ...doc, members: [...doc.members, member] };
      notify();
    },

    updateMember: (memberId, patch) => {
      doc = {
        ...doc,
        members: doc.members.map((m) => (m.id === memberId ? { ...m, ...patch } : m)),
      };
      notify();
    },

    deleteMember: (memberId) => {
      doc = { ...doc, members: doc.members.filter((m) => m.id !== memberId) };
      notify();
    },

    addPtoSpan: (memberId, span) => {
      doc = {
        ...doc,
        members: doc.members.map((m) =>
          m.id === memberId ? { ...m, ptoSpans: [...m.ptoSpans, span] } : m,
        ),
      };
      notify();
    },

    deletePtoSpan: (memberId, ptoId) => {
      doc = {
        ...doc,
        members: doc.members.map((m) =>
          m.id === memberId ? { ...m, ptoSpans: m.ptoSpans.filter((p) => p.id !== ptoId) } : m,
        ),
      };
      notify();
    },

    addExtraDayOff: (extra) => {
      doc = {
        ...doc,
        settings: { ...doc.settings, extraDaysOff: [...doc.settings.extraDaysOff, extra] },
      };
      notify();
    },

    deleteExtraDayOff: (extraId) => {
      doc = {
        ...doc,
        settings: {
          ...doc.settings,
          extraDaysOff: doc.settings.extraDaysOff.filter((e) => e.id !== extraId),
        },
      };
      notify();
    },

    updateSettings: (patch) => {
      doc = { ...doc, settings: { ...doc.settings, ...patch } };
      notify();
    },

    savePriority: (level) => {
      doc = {
        ...doc,
        settings: withPriorities(doc.settings, (l) => withWorkPrioritySaved(l, level)),
      };
      notify();
    },

    deletePriority: (levelId) => {
      doc = {
        ...doc,
        settings: withPriorities(doc.settings, (l) => withWorkPriorityRemoved(l, levelId)),
      };
      notify();
    },

    reorderPriorities: (orderedIds) => {
      doc = {
        ...doc,
        settings: withPriorities(doc.settings, (l) => withWorkPrioritiesReordered(l, orderedIds)),
      };
      notify();
    },

    setPriorities: (levels) => {
      doc = { ...doc, settings: { ...doc.settings, priorities: [...levels] } };
      notify();
    },

    saveStatus: (status) => {
      doc = { ...doc, settings: withStatuses(doc.settings, (w) => withStatusSaved(w, status)) };
      notify();
    },

    deleteStatus: (statusId) => {
      doc = { ...doc, settings: withStatuses(doc.settings, (w) => withStatusRemoved(w, statusId)) };
      notify();
    },

    reorderStatuses: (orderedIds) => {
      doc = {
        ...doc,
        settings: withStatuses(doc.settings, (w) => withStatusesReordered(w, orderedIds)),
      };
      notify();
    },

    setStatuses: (statuses) => {
      doc = { ...doc, settings: { ...doc.settings, statuses: [...statuses] } };
      notify();
    },

    saveItemTemplate: (template) => {
      doc = {
        ...doc,
        settings: withTemplates(doc.settings, (t) => withTemplateSaved(t, template)),
      };
      notify();
    },

    deleteItemTemplate: (templateId) => {
      doc = { ...doc, settings: withTemplates(doc.settings, templateRemoved(templateId)) };
      notify();
    },
  };
}

/**
 * A TeamStore that owns no state of its own - every operation is
 * translated into the exact same setSnapshot(prev => ({...})) transform
 * TeamView.tsx used to write inline at each call site, applied to
 * whatever state the caller is already managing (in practice: the
 * `team` field of App.tsx's single undoable DiagramSnapshot).
 *
 * This exists specifically so wiring TeamView over to the TeamStore
 * interface doesn't change local-mode behavior AT ALL, including undo -
 * `team` stays exactly where it already lives, in the same combined
 * undo history as everything else, updated through the same setTeam
 * function as before. Only the shape of the call sites changes (named
 * operations instead of inline transforms); nothing about how or where
 * the data is stored does. Swapping in the real Yjs-backed store later,
 * once a collaborative session starts, is a separate, later decision -
 * this adapter is not that; it's what keeps local mode's existing
 * behavior completely intact while TeamView is migrated onto the seam.
 *
 * subscribe() is a deliberate no-op, not an oversight: this store's
 * "state" is really just a view onto React state the caller (App.tsx)
 * already owns and re-renders on every change to. Any consumer using
 * useSyncExternalStore(store.subscribe, store.getSnapshot) still gets
 * fresh data every render regardless, because useSyncExternalStore
 * re-invokes getSnapshot on every render pass of its own accord, not
 * only in response to a subscribe notification - and this store's
 * consumer WILL re-render whenever `team` changes, since a fresh
 * getSnapshot closure (over the new value) gets created and passed down
 * as a new prop each time. The subscribe mechanism only earns its keep
 * for a store that can change independently of the consuming
 * component's own render cycle - a remote peer's edit arriving with no
 * other React state changing locally - which is exactly the case
 * createYjsTeamStore needs it for, and this adapter never will.
 */
export function createAdapterTeamStore(
  getSnapshot: () => TeamDocument,
  setSnapshot: (updater: (prev: TeamDocument) => TeamDocument) => void,
): TeamStore {
  return {
    getSnapshot,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: () => () => {},

    addMember: (member) => {
      setSnapshot((prev) => ({ ...prev, members: [...prev.members, member] }));
    },

    updateMember: (memberId, patch) => {
      setSnapshot((prev) => ({
        ...prev,
        members: prev.members.map((m) => (m.id === memberId ? { ...m, ...patch } : m)),
      }));
    },

    deleteMember: (memberId) => {
      setSnapshot((prev) => ({ ...prev, members: prev.members.filter((m) => m.id !== memberId) }));
    },

    addPtoSpan: (memberId, span) => {
      setSnapshot((prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.id === memberId ? { ...m, ptoSpans: [...m.ptoSpans, span] } : m,
        ),
      }));
    },

    deletePtoSpan: (memberId, ptoId) => {
      setSnapshot((prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.id === memberId ? { ...m, ptoSpans: m.ptoSpans.filter((p) => p.id !== ptoId) } : m,
        ),
      }));
    },

    addExtraDayOff: (extra) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, extraDaysOff: [...prev.settings.extraDaysOff, extra] },
      }));
    },

    deleteExtraDayOff: (extraId) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          extraDaysOff: prev.settings.extraDaysOff.filter((e) => e.id !== extraId),
        },
      }));
    },

    updateSettings: (patch) => {
      setSnapshot((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
    },

    savePriority: (level) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withPriorities(prev.settings, (l) => withWorkPrioritySaved(l, level)),
      }));
    },

    deletePriority: (levelId) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withPriorities(prev.settings, (l) => withWorkPriorityRemoved(l, levelId)),
      }));
    },

    reorderPriorities: (orderedIds) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withPriorities(prev.settings, (l) => withWorkPrioritiesReordered(l, orderedIds)),
      }));
    },

    setPriorities: (levels) => {
      setSnapshot((prev) => ({ ...prev, settings: { ...prev.settings, priorities: [...levels] } }));
    },

    saveStatus: (status) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withStatuses(prev.settings, (w) => withStatusSaved(w, status)),
      }));
    },

    deleteStatus: (statusId) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withStatuses(prev.settings, (w) => withStatusRemoved(w, statusId)),
      }));
    },

    reorderStatuses: (orderedIds) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withStatuses(prev.settings, (w) => withStatusesReordered(w, orderedIds)),
      }));
    },

    setStatuses: (statuses) => {
      setSnapshot((prev) => ({ ...prev, settings: { ...prev.settings, statuses: [...statuses] } }));
    },

    saveItemTemplate: (template) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withTemplates(prev.settings, (t) => withTemplateSaved(t, template)),
      }));
    },

    deleteItemTemplate: (templateId) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: withTemplates(prev.settings, templateRemoved(templateId)),
      }));
    },
  };
}

/**
 * Populates any TeamStore (in practice, always a fresh
 * createYjsTeamStore) from an existing, already-populated TeamDocument -
 * used when starting a collaborative session, so existing team data
 * isn't lost. Unlike requirements' and program increments' equivalent
 * functions, this doesn't need to bypass the public interface at all:
 * addMember/addPtoSpan/addExtraDayOff never generate their own ids (they
 * always take a fully-formed object as input), so calling them directly
 * with the existing data's own ids already preserves everything
 * correctly - confirmed in teamStore.verify.ts before relying on it as
 * the seeding mechanism.
 */
export function seedTeamStore(store: TeamStore, initial: TeamDocument): void {
  // Skip anything already present so seeding is safe to attempt against a
  // store whose document persistence has already restored (WS1-R6). addMember
  // appends unconditionally, so without this a second seed pass produces a
  // duplicate of every member.
  const current = store.getSnapshot();
  const existingMembers = new Set(current.members.map((m) => m.id));
  const existingExtras = new Set(current.settings.extraDaysOff.map((e) => e.id));

  for (const member of initial.members) {
    if (existingMembers.has(member.id)) continue;
    store.addMember({ ...member, ptoSpans: [] });
    for (const pto of member.ptoSpans) store.addPtoSpan(member.id, pto);
    existingMembers.add(member.id);
  }
  for (const extra of initial.settings.extraDaysOff) {
    if (existingExtras.has(extra.id)) continue;
    store.addExtraDayOff(extra);
    existingExtras.add(extra.id);
  }
  store.updateSettings({
    defaultPointsPerDay: initial.settings.defaultPointsPerDay,
    excludeUsHolidays: initial.settings.excludeUsHolidays,
    // Only a limit the team actually set.
    ...(initial.settings.maxChampions !== undefined
      ? { maxChampions: initial.settings.maxChampions }
      : {}),
  });
  // Only a list the team actually changed, and only into a store that has
  // none of its own: a store restored from persistence keeps what it has.
  if (initial.settings.priorities && !current.settings.priorities) {
    store.setPriorities(initial.settings.priorities);
  }
  if (initial.settings.statuses && !current.settings.statuses) {
    store.setStatuses(initial.settings.statuses);
  }
  if (!current.settings.itemTemplates) {
    for (const template of initial.settings.itemTemplates ?? []) store.saveItemTemplate(template);
  }
}

/** What adoptTeam brought across. */
export interface AdoptedTeam {
  members: number;
  extraDaysOff: number;
  settings: boolean;
}

/**
 * Brings a document's own team into the team its workspace shares.
 *
 * A team used to be part of each document. When a document is in a
 * workspace the team is the workspace's instead, and whatever the document
 * was carrying is added to it here, once (see useWorkspaceTeam).
 *
 * Unlike seedTeamStore this never overwrites: the target is other people's
 * live roster, not a new document.
 *
 *  - A member the target lacks is added with their time off. One it
 *    already has - the same id, so the same person, brought in from another
 *    copy of this document - is left exactly as the workspace has them.
 *  - An extra day off it lacks is added.
 *  - The two scalar settings come across only when the target is untouched:
 *    nobody in it, no extra days off, and still on the defaults. That is a
 *    workspace getting its first team, and the document's settings are the
 *    only ones anyone has chosen. Otherwise the workspace's stand.
 *  - Priority levels come across on the same condition, and only when the
 *    document changed them and the workspace has not. Where the workspace's
 *    stand, an item at a level the workspace lacks reads as having no
 *    priority (see workPriority.ts).
 */
export function adoptTeam(target: TeamStore, source: TeamDocument): AdoptedTeam {
  const current = target.getSnapshot();
  const untouched =
    current.members.length === 0 &&
    current.settings.extraDaysOff.length === 0 &&
    current.settings.defaultPointsPerDay === EMPTY_TEAM_DOCUMENT.settings.defaultPointsPerDay &&
    current.settings.excludeUsHolidays === EMPTY_TEAM_DOCUMENT.settings.excludeUsHolidays &&
    current.settings.priorities === undefined &&
    current.settings.statuses === undefined &&
    current.settings.itemTemplates === undefined;
  const existingMembers = new Set(current.members.map((m) => m.id));
  const existingExtras = new Set(current.settings.extraDaysOff.map((e) => e.id));
  const adopted: AdoptedTeam = { members: 0, extraDaysOff: 0, settings: false };

  for (const member of source.members) {
    if (existingMembers.has(member.id)) continue;
    existingMembers.add(member.id);
    target.addMember({ ...member, ptoSpans: [...member.ptoSpans] });
    adopted.members++;
  }
  for (const extra of source.settings.extraDaysOff) {
    if (existingExtras.has(extra.id)) continue;
    existingExtras.add(extra.id);
    target.addExtraDayOff(extra);
    adopted.extraDaysOff++;
  }
  const differs =
    source.settings.defaultPointsPerDay !== current.settings.defaultPointsPerDay ||
    source.settings.excludeUsHolidays !== current.settings.excludeUsHolidays ||
    (source.settings.maxChampions !== undefined &&
      source.settings.maxChampions !== current.settings.maxChampions);
  if (untouched && differs) {
    target.updateSettings({
      defaultPointsPerDay: source.settings.defaultPointsPerDay,
      excludeUsHolidays: source.settings.excludeUsHolidays,
      ...(source.settings.maxChampions !== undefined
        ? { maxChampions: source.settings.maxChampions }
        : {}),
    });
    adopted.settings = true;
  }
  if (
    untouched &&
    source.settings.priorities &&
    !sameWorkPriorities(source.settings.priorities, workPrioritiesOf(current.settings))
  ) {
    target.setPriorities(source.settings.priorities);
    adopted.settings = true;
  }
  // The workflow, on the same condition. Where the workspace's stands, an
  // item in a status it lacks reads as not started (see workflow.ts).
  if (
    untouched &&
    source.settings.statuses &&
    !sameWorkflow(source.settings.statuses, workflowOf(current.settings))
  ) {
    target.setStatuses(source.settings.statuses);
    adopted.settings = true;
  }
  // Templates, on the same condition: the workspace's stand once it has any.
  if (untouched && source.settings.itemTemplates?.length) {
    for (const template of source.settings.itemTemplates) target.saveItemTemplate(template);
    adopted.settings = true;
  }
  return adopted;
}

/**
 * The map, in a document, of the workspaces its own team has been moved
 * into: workspace id -> true. Kept in the document so that everyone who
 * opens it agrees, and so that someone taken off a workspace's team is not
 * put back by the next document that still lists them.
 */
export const WORKSPACE_TEAM_ADOPTED_MAP = 'workspaceTeamAdopted';

/**
 * A TeamStore that can be read but not changed, for someone who may view a
 * workspace but not edit it. Every change calls `onRefused` and does
 * nothing else.
 */
export function readOnlyTeamStore(store: TeamStore, onRefused: () => void): TeamStore {
  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    destroy: () => store.destroy(),
    addMember: onRefused,
    updateMember: onRefused,
    deleteMember: onRefused,
    addPtoSpan: onRefused,
    deletePtoSpan: onRefused,
    addExtraDayOff: onRefused,
    deleteExtraDayOff: onRefused,
    updateSettings: onRefused,
    savePriority: onRefused,
    deletePriority: onRefused,
    reorderPriorities: onRefused,
    setPriorities: onRefused,
    saveStatus: onRefused,
    deleteStatus: onRefused,
    reorderStatuses: onRefused,
    setStatuses: onRefused,
    saveItemTemplate: onRefused,
    deleteItemTemplate: onRefused,
  };
}
