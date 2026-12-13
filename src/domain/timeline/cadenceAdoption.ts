/**
 * What changes in a document when it takes up its workspace's cadence
 * (docs/workspace-plan.md). Pure: it reads both and says what to do.
 *
 * A document that plans on its own has its own program increments, sprints
 * and milestones, and its items name them by id. In a workspace those are
 * the workspace's, shared by every document in it, so a document that
 * arrives with its own has to be moved onto the workspace's:
 *
 *  - A sprint is matched by date: to the workspace sprint it shares the
 *    most days with. A sprint that shares no day with any has no match, and
 *    the items in it go to the backlog.
 *  - A program increment goes where most of its sprints went.
 *  - A milestone the workspace already has - the same name on the same day
 *    - is that one. Any other is added to the workspace: milestones do not
 *    collide the way sprints do.
 *
 * Anything with the id the workspace already uses is taken to be the same
 * thing: that is a document that was here before, or a copy of one that is.
 */
import type { Milestone } from './milestones.ts';
import {
  computeSprintDateRanges,
  parseISODate,
  type ProgramIncrement,
  type SprintDateRange,
} from './programIncrements.ts';

/** The cadence's parts, whoever holds them. */
export interface CadenceParts {
  increments: readonly ProgramIncrement[];
  milestones: readonly Milestone[];
}

/** What of an item the cadence is named in. */
export interface CadenceItemRefs {
  id: string;
  sprintId?: string;
  targetMilestoneId?: string;
  objectivePiId?: string;
}

export interface SprintAdoption {
  sprintId: string;
  /** "PI 1 · Sprint 2", as the document names it. */
  label: string;
  startDate: string;
  endDate: string;
  /** How many of the document's items are in it. */
  items: number;
  /** The workspace sprint it becomes; null when there is none on its days. */
  to: { sprintId: string; label: string; startDate: string; endDate: string } | null;
}

export interface MilestoneAdoption {
  milestoneId: string;
  name: string;
  scheduledAt: string;
  /** The workspace milestone it becomes. Its own id when it is added. */
  toMilestoneId: string;
  /** The workspace has none like it, so it is added there. */
  added: boolean;
}

export interface CadenceAdoptionPlan {
  /**
   * Nothing the document names would change: it has no cadence of its own,
   * or everything in it is already the workspace's. Adopting it needs
   * nobody's say-so.
   */
  trivial: boolean;
  /** Every sprint of the document's, in its own order. */
  sprints: SprintAdoption[];
  /** Every milestone of the document's, in its own order. */
  milestones: MilestoneAdoption[];
  /** Document id -> workspace id; null where there is no match. */
  sprintIds: Map<string, string | null>;
  incrementIds: Map<string, string | null>;
  milestoneIds: Map<string, string>;
  /** The document's milestones the workspace is to be given. */
  milestonesToAdd: Milestone[];
  /** Items in a sprint with no match, which go to the backlog. */
  itemsToBacklog: number;
}

interface PlacedSprint extends SprintDateRange {
  incrementId: string;
  label: string;
}

function placedSprints(increments: readonly ProgramIncrement[]): PlacedSprint[] {
  const placed: PlacedSprint[] = [];
  for (const increment of increments) {
    const names = new Map(increment.sprints.map((sprint) => [sprint.id, sprint.name]));
    for (const range of computeSprintDateRanges(increment)) {
      placed.push({
        ...range,
        incrementId: increment.id,
        label: `${increment.name} · ${names.get(range.sprintId) ?? ''}`,
      });
    }
  }
  return placed;
}

/** The days two inclusive ranges share. */
function sharedDays(a: SprintDateRange, b: SprintDateRange): number {
  const start = Math.max(parseISODate(a.startDate), parseISODate(b.startDate));
  const end = Math.min(parseISODate(a.endDate), parseISODate(b.endDate));
  return Math.max(0, end - start + 1);
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function planCadenceAdoption(
  document: CadenceParts & { items: readonly CadenceItemRefs[] },
  workspace: CadenceParts,
): CadenceAdoptionPlan {
  const theirs = placedSprints(workspace.increments);
  const theirsById = new Map(theirs.map((sprint) => [sprint.sprintId, sprint]));
  const theirIncrements = new Set(workspace.increments.map((increment) => increment.id));

  const itemsIn = new Map<string, number>();
  for (const item of document.items) {
    if (item.sprintId) itemsIn.set(item.sprintId, (itemsIn.get(item.sprintId) ?? 0) + 1);
  }

  const sprintIds = new Map<string, string | null>();
  const sprints: SprintAdoption[] = [];
  let itemsToBacklog = 0;
  for (const mine of placedSprints(document.increments)) {
    let match = theirsById.get(mine.sprintId) ?? null;
    if (!match) {
      let most = 0;
      // In the workspace's order, so of two that share as many days the
      // earlier is taken.
      for (const candidate of theirs) {
        const shared = sharedDays(mine, candidate);
        if (shared > most) {
          most = shared;
          match = candidate;
        }
      }
    }
    const items = itemsIn.get(mine.sprintId) ?? 0;
    if (!match) itemsToBacklog += items;
    sprintIds.set(mine.sprintId, match?.sprintId ?? null);
    sprints.push({
      sprintId: mine.sprintId,
      label: mine.label,
      startDate: mine.startDate,
      endDate: mine.endDate,
      items,
      to: match
        ? {
            sprintId: match.sprintId,
            label: match.label,
            startDate: match.startDate,
            endDate: match.endDate,
          }
        : null,
    });
  }

  const incrementIds = new Map<string, string | null>();
  for (const increment of document.increments) {
    if (theirIncrements.has(increment.id)) {
      incrementIds.set(increment.id, increment.id);
      continue;
    }
    // Where most of its sprints went; the first such, in their order.
    const went = new Map<string, number>();
    for (const sprint of increment.sprints) {
      const to = sprintIds.get(sprint.id);
      const target = to ? theirsById.get(to)?.incrementId : undefined;
      if (target) went.set(target, (went.get(target) ?? 0) + 1);
    }
    let best: string | null = null;
    for (const candidate of workspace.increments) {
      const count = went.get(candidate.id) ?? 0;
      if (count > 0 && (best === null || count > (went.get(best) ?? 0))) best = candidate.id;
    }
    incrementIds.set(increment.id, best);
  }

  const theirMilestones = new Map(workspace.milestones.map((m) => [m.id, m]));
  const milestoneIds = new Map<string, string>();
  const milestones: MilestoneAdoption[] = [];
  const milestonesToAdd: Milestone[] = [];
  for (const mine of document.milestones) {
    const same =
      theirMilestones.get(mine.id) ??
      workspace.milestones.find(
        (theirs) => theirs.scheduledAt === mine.scheduledAt && sameName(theirs.name, mine.name),
      );
    if (!same) milestonesToAdd.push(mine);
    milestoneIds.set(mine.id, same?.id ?? mine.id);
    milestones.push({
      milestoneId: mine.id,
      name: mine.name,
      scheduledAt: mine.scheduledAt,
      toMilestoneId: same?.id ?? mine.id,
      added: !same,
    });
  }

  const trivial =
    [...sprintIds].every(([from, to]) => from === to) &&
    [...incrementIds].every(([from, to]) => from === to) &&
    milestonesToAdd.length === 0 &&
    [...milestoneIds].every(([from, to]) => from === to);

  return {
    trivial,
    sprints,
    milestones,
    sprintIds,
    incrementIds,
    milestoneIds,
    milestonesToAdd,
    itemsToBacklog,
  };
}

/** One item's fields to change. `undefined` clears the field. */
export interface CadenceItemPatch {
  id: string;
  patch: { sprintId?: string; targetMilestoneId?: string; objectivePiId?: string };
}

/**
 * The changes to the document's items that move them onto the workspace's
 * cadence: only for the items, and the fields, that name something whose id
 * changes. An id the plan does not know is left alone.
 */
export function itemPatchesForAdoption(
  items: readonly CadenceItemRefs[],
  plan: Pick<CadenceAdoptionPlan, 'sprintIds' | 'incrementIds' | 'milestoneIds'>,
): CadenceItemPatch[] {
  const patches: CadenceItemPatch[] = [];
  for (const item of items) {
    const patch: CadenceItemPatch['patch'] = {};
    let changed = false;
    if (item.sprintId && plan.sprintIds.has(item.sprintId)) {
      const to = plan.sprintIds.get(item.sprintId) ?? undefined;
      if (to !== item.sprintId) {
        patch.sprintId = to;
        changed = true;
      }
    }
    if (item.objectivePiId && plan.incrementIds.has(item.objectivePiId)) {
      const to = plan.incrementIds.get(item.objectivePiId) ?? undefined;
      if (to !== item.objectivePiId) {
        patch.objectivePiId = to;
        changed = true;
      }
    }
    if (item.targetMilestoneId && plan.milestoneIds.has(item.targetMilestoneId)) {
      const to = plan.milestoneIds.get(item.targetMilestoneId);
      if (to !== item.targetMilestoneId) {
        patch.targetMilestoneId = to;
        changed = true;
      }
    }
    if (changed) patches.push({ id: item.id, patch });
  }
  return patches;
}

/** Whether two cadences say the same thing, whatever order their keys are
 * in. What a milestone is for (its related items) is not part of it. */
export function sameCadence(a: CadenceParts, b: CadenceParts): boolean {
  return canonical(a) === canonical(b);
}

function canonical(parts: CadenceParts): string {
  const text = (value: string | undefined) => (value && value.trim() !== '' ? value : undefined);
  return JSON.stringify({
    increments: parts.increments.map((increment) => [
      increment.id,
      increment.name,
      increment.startDate,
      text(increment.goal),
      text(increment.notes),
      increment.sprints.map((sprint) => [
        sprint.id,
        sprint.name,
        sprint.durationDays,
        text(sprint.goal),
        text(sprint.notes),
      ]),
      [...(increment.reservations ?? [])]
        .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
        .map((reservation) => [
          reservation.id,
          reservation.name,
          reservation.unit,
          reservation.value,
          text(reservation.sprintId),
          text(reservation.category),
          text(reservation.note),
        ]),
    ]),
    milestones: parts.milestones.map((milestone) => [
      milestone.id,
      milestone.type,
      milestone.name,
      milestone.scheduledAt,
      text(milestone.version),
      text(milestone.description),
      text(milestone.color),
      text(milestone.icon),
    ]),
  });
}
