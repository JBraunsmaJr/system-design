/**
 * A document and its workspace's cadence: taking it up, keeping a copy,
 * and reading the two together (docs/workspace-plan.md).
 *
 * A document in a workspace plans against the workspace's cadence
 * (workspaceCadence.ts) once it has adopted it. Three things here:
 *
 *  - **Adopting.** Recorded in the document itself, per workspace, so that
 *    it is the same answer for everyone who opens it. A document with a
 *    cadence of its own is moved onto the workspace's first
 *    (cadenceAdoption.ts says how; `applyCadenceAdoption` does it).
 *  - **The document's copy.** An adopted document carries a copy of the
 *    workspace's cadence in its own collections, under the same ids, kept
 *    in step by whoever has it open and may change it. The views do not
 *    read it. It is what the document plans against where there is no
 *    workspace to ask - opened from a file, or moved to another workspace,
 *    where it is what the sprints are matched from - and its milestones are
 *    where the document keeps which of its items each milestone is for.
 *  - **Milestones, put together.** The workspace says what a milestone is;
 *    the document says which of its items it is for.
 */
import type * as Y from 'yjs';
import type { DemosStore } from '../stores/yjsDemosStore.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import { seedYjsMilestonesDoc } from '../stores/yjsMilestonesStore.ts';
import {
  WORKSPACE_CADENCE_ADOPTED_MAP,
  type ProgramIncrementsStore,
} from '../stores/programIncrementsStore.ts';
import { seedYjsProgramIncrementsDoc } from '../stores/yjsProgramIncrementsStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import {
  itemPatchesForAdoption,
  sameCadence,
  type CadenceAdoptionPlan,
  type CadenceParts,
} from '../../domain/timeline/cadenceAdoption.ts';
import {
  getMilestoneRelatedItemIds,
  sanitizeRelatedItemIds,
  type Milestone,
} from '../../domain/timeline/milestones.ts';

/** What the document records for a workspace it has adopted: `true`, or
 * the plan sequence its copy of the cadence was last brought up to. */
type AdoptionRecord = boolean | number;

export function hasAdoptedCadence(doc: Y.Doc, workspaceId: string): boolean {
  const record = doc.getMap<AdoptionRecord>(WORKSPACE_CADENCE_ADOPTED_MAP).get(workspaceId);
  return record === true || typeof record === 'number';
}

export function markCadenceAdopted(doc: Y.Doc, workspaceId: string): void {
  if (hasAdoptedCadence(doc, workspaceId)) return;
  doc.getMap<AdoptionRecord>(WORKSPACE_CADENCE_ADOPTED_MAP).set(workspaceId, true);
}

/**
 * The plan sequence the document's copy was last brought up to, or -1.
 *
 * Two people with one document open do not hear of a change to the cadence
 * at the same instant. Without this, the one who has not heard yet would
 * put the copy back to what they have, and the other would undo that.
 * Recorded with the copy, it lets the one who is behind leave it alone.
 */
export function copiedCadenceSeq(doc: Y.Doc, workspaceId: string): number {
  const record = doc.getMap<AdoptionRecord>(WORKSPACE_CADENCE_ADOPTED_MAP).get(workspaceId);
  return typeof record === 'number' ? record : -1;
}

/** Records it, if it is past what is recorded. Only for a document that
 * has adopted the workspace's cadence. */
export function recordCopiedCadenceSeq(doc: Y.Doc, workspaceId: string, seq: number): void {
  if (!hasAdoptedCadence(doc, workspaceId) || seq <= copiedCadenceSeq(doc, workspaceId)) return;
  doc.getMap<AdoptionRecord>(WORKSPACE_CADENCE_ADOPTED_MAP).set(workspaceId, seq);
}

/** Told when the document's record of what it has adopted changes: here,
 * or by someone else who has the document open. */
export function onCadenceAdoptionChange(doc: Y.Doc, listener: () => void): () => void {
  const map = doc.getMap<AdoptionRecord>(WORKSPACE_CADENCE_ADOPTED_MAP);
  map.observe(listener);
  return () => map.unobserve(listener);
}

/**
 * `store`, readable but not changeable: every operation that would change
 * it calls `onRefused` and does nothing. For a cadence that is shown from
 * the document's copy because the workspace's has not arrived.
 */
export function readOnlyCadenceStore<S extends object>(store: S, onRefused: () => void): S {
  const wrapped = {} as Record<string, unknown>;
  for (const [key, value] of Object.entries(store)) {
    wrapped[key] =
      typeof value !== 'function' || key === 'getSnapshot' || key === 'subscribe'
        ? value
        : key === 'destroy'
          ? () => {}
          : () => {
              onRefused();
              return '';
            };
  }
  return wrapped as S;
}

/** The document's own collections, unwrapped: what is written here is not
 * a step in the document's undo history. */
export interface DocumentCadenceStores {
  programIncrements: ProgramIncrementsStore;
  milestones: MilestonesStore;
}

/**
 * Makes the document's copy say what the workspace's cadence says. Returns
 * whether anything was written.
 *
 * Increments are replaced together when any differs, so their order is the
 * workspace's. A milestone keeps what the document says it is for; one the
 * workspace no longer has is removed from the copy with that.
 *
 * The caller must know both sides are current: the document's own content
 * has loaded, and the cadence has arrived from the store. Run against a
 * cadence that has not arrived, this would empty the document's copy.
 */
export function mirrorCadence(
  doc: Y.Doc,
  own: DocumentCadenceStores,
  cadence: CadenceParts,
): boolean {
  const mine: CadenceParts = {
    increments: own.programIncrements.getSnapshot(),
    milestones: own.milestones.getSnapshot(),
  };
  if (sameCadence(mine, cadence)) return false;
  doc.transact(() => {
    if (
      !sameCadence(
        { increments: mine.increments, milestones: [] },
        { increments: cadence.increments, milestones: [] },
      )
    ) {
      for (const increment of mine.increments) own.programIncrements.deletePI(increment.id);
      seedYjsProgramIncrementsDoc(doc, [...cadence.increments]);
    }
    const theirs = new Map(cadence.milestones.map((milestone) => [milestone.id, milestone]));
    const kept = new Map<string, string[]>();
    for (const milestone of mine.milestones) {
      const now = theirs.get(milestone.id);
      const same =
        now &&
        sameCadence(
          { increments: [], milestones: [milestone] },
          { increments: [], milestones: [now] },
        );
      if (same) {
        theirs.delete(milestone.id);
        continue;
      }
      if (now) kept.set(milestone.id, getMilestoneRelatedItemIds(milestone));
      own.milestones.deleteMilestone(milestone.id);
    }
    seedYjsMilestonesDoc(
      doc,
      [...theirs.values()].map((milestone) => ({
        ...milestone,
        relatedItemIds: kept.get(milestone.id) ?? [],
      })),
    );
  });
  return true;
}

export interface ApplyCadenceAdoptionOptions {
  doc: Y.Doc;
  plan: CadenceAdoptionPlan;
  /** The workspace's milestones as they will be: the plan's additions
   * included. */
  workspaceMilestones: readonly Milestone[];
  /** Unwrapped: adopting is not a step in the document's undo history. */
  requirements: RequirementsStore;
  milestones: MilestonesStore;
  demos: DemosStore;
}

/**
 * Moves a document onto its workspace's cadence, as `plan` says: its items
 * to the workspace's sprints, increments and milestones (or the backlog);
 * what its own milestones were for, to the workspace milestones they
 * became; and the parts of its demos that show one sprint or increment.
 *
 * It does not touch the document's own increments: `mirrorCadence` replaces
 * those with the workspace's once the document is marked as adopted.
 */
export function applyCadenceAdoption(options: ApplyCadenceAdoptionOptions): void {
  const { doc, plan, requirements, milestones, demos } = options;
  doc.transact(() => {
    const patches = itemPatchesForAdoption(requirements.getSnapshot().items, plan);
    if (patches.length > 0) requirements.updateItems(patches);

    // A milestone that became another: what it was for goes with it.
    const theirs = new Map(options.workspaceMilestones.map((m) => [m.id, m]));
    const mine = new Map(milestones.getSnapshot().map((m) => [m.id, m]));
    for (const [from, to] of plan.milestoneIds) {
      if (from === to) continue;
      const source = mine.get(from);
      if (!source) continue;
      const carried = getMilestoneRelatedItemIds(source);
      const target = mine.get(to);
      if (target) {
        milestones.setRelatedItems(
          to,
          sanitizeRelatedItemIds([...getMilestoneRelatedItemIds(target), ...carried]),
        );
      } else {
        const workspace = theirs.get(to);
        if (workspace) seedYjsMilestonesDoc(doc, [{ ...workspace, relatedItemIds: carried }]);
      }
      milestones.deleteMilestone(from);
    }

    for (const demo of demos.getSnapshot().demos) {
      let changed = false;
      const segments = demo.segments.map((segment) => {
        if (segment.kind !== 'plan') return segment;
        const next = { ...segment };
        if (segment.piId && plan.incrementIds.has(segment.piId)) {
          const to = plan.incrementIds.get(segment.piId);
          if (to !== segment.piId) {
            if (to) next.piId = to;
            else delete next.piId;
            changed = true;
          }
        }
        if (segment.sprintId && plan.sprintIds.has(segment.sprintId)) {
          const to = plan.sprintIds.get(segment.sprintId);
          if (to !== segment.sprintId) {
            if (to) next.sprintId = to;
            else delete next.sprintId;
            changed = true;
          }
        }
        return next;
      });
      if (changed) demos.setDemo({ ...demo, segments });
    }
  });
}

/**
 * The workspace's milestones with what this document says each is for.
 *
 * What a milestone is - its name, day, kind - is read from, and written to,
 * the workspace. Which of the document's items it is for is read from, and
 * written to, the document's copy of it, which is made here if the copy has
 * not caught up yet.
 *
 * `own` is the document's milestones as the editor writes them (wrapped for
 * undo), so that linking an item is undone with the document; `doc` is for
 * the copy this makes, which is not a step.
 */
export function composeMilestones(
  workspace: MilestonesStore,
  own: MilestonesStore,
  doc: Y.Doc,
): MilestonesStore {
  let from: { theirs: Milestone[]; mine: Milestone[] } | null = null;
  let composed: Milestone[] = [];
  /** Each milestone as last put together, and from what: an unchanged one
   * is the same object as before, for views that compare. */
  let parts = new Map<string, { theirs: Milestone; related: string; whole: Milestone }>();
  const snapshot = () => {
    const theirs = workspace.getSnapshot();
    const mine = own.getSnapshot();
    if (from && from.theirs === theirs && from.mine === mine) return composed;
    const relatedTo = new Map(mine.map((m) => [m.id, getMilestoneRelatedItemIds(m)]));
    const nextParts: typeof parts = new Map();
    const next = theirs.map((milestone) => {
      const ids = relatedTo.get(milestone.id) ?? [];
      const related = ids.join(' ');
      const old = parts.get(milestone.id);
      const whole =
        old && old.theirs === milestone && old.related === related
          ? old.whole
          : { ...milestone, relatedItemIds: ids, relatedWorkableItemIds: ids };
      nextParts.set(milestone.id, { theirs: milestone, related, whole });
      return whole;
    });
    from = { theirs, mine };
    parts = nextParts;
    if (next.length !== composed.length || next.some((m, index) => m !== composed[index])) {
      composed = next;
    }
    return composed;
  };

  /** The document's copy of a workspace milestone, made if it is missing. */
  const ensureCopy = (milestoneId: string): boolean => {
    if (own.getSnapshot().some((m) => m.id === milestoneId)) return true;
    const milestone = workspace.getSnapshot().find((m) => m.id === milestoneId);
    if (!milestone) return false;
    seedYjsMilestonesDoc(doc, [{ ...milestone, relatedItemIds: [] }]);
    return true;
  };

  const store: MilestonesStore = {
    getSnapshot: snapshot,
    subscribe: (listener) => {
      const stopTheirs = workspace.subscribe(listener);
      const stopMine = own.subscribe(listener);
      return () => {
        stopTheirs();
        stopMine();
      };
    },
    destroy: () => {},
    addMilestone: (milestone) => {
      const id = workspace.addMilestone(milestone);
      const related = sanitizeRelatedItemIds(
        milestone.relatedItemIds ?? milestone.relatedWorkableItemIds,
      );
      if (id && related.length > 0 && ensureCopy(id)) own.setRelatedItems(id, related);
      return id;
    },
    updateMilestone: (id, patch) => {
      const { relatedItemIds, relatedWorkableItemIds, ...rest } = patch;
      if (Object.keys(rest).length > 0) workspace.updateMilestone(id, rest);
      const related = relatedItemIds ?? relatedWorkableItemIds;
      if (related !== undefined && ensureCopy(id)) own.setRelatedItems(id, related);
    },
    deleteMilestone: (id) => workspace.deleteMilestone(id),
    addRelatedItem: (milestoneId, itemId) => {
      if (ensureCopy(milestoneId)) own.addRelatedItem(milestoneId, itemId);
    },
    removeRelatedItem: (milestoneId, itemId) => own.removeRelatedItem(milestoneId, itemId),
    setRelatedItems: (milestoneId, itemIds) => {
      if (ensureCopy(milestoneId)) own.setRelatedItems(milestoneId, itemIds);
    },
    addRelatedWorkableItem: (milestoneId, itemId) => store.addRelatedItem(milestoneId, itemId),
    removeRelatedWorkableItem: (milestoneId, itemId) =>
      store.removeRelatedItem(milestoneId, itemId),
    setRelatedWorkableItems: (milestoneId, itemIds) => store.setRelatedItems(milestoneId, itemIds),
  };
  return store;
}
