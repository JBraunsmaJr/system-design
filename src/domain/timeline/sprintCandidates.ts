/**
 * What to pull into a sprint next: the backlog, read for sprint planning.
 *
 * A backlog is a list; planning asks a question of it - of all this, what
 * should go into this sprint? This answers with the work that could start
 * in the sprint, best first, and says why each is where it is:
 *
 *  - its priority - its own, or its epic's when it has none;
 *  - what it unblocks - work waiting on it, most of all work already
 *    planned into a sprint;
 *  - whether it carries on an epic that is already under way or in this
 *    sprint, rather than opening another front;
 *  - whether what it was waiting on is now finished.
 *
 * Security work comes before all other work of its priority.
 *
 * Work that cannot start in the sprint is listed apart with what it waits
 * on: something not finished that is not planned to be before the sprint
 * begins. (A blocker planned into the same sprint is an ordering to
 * respect, not a reason to wait - the same rule scheduleConflicts.ts
 * uses.) Work that is deprioritized (scope.ts) is not offered at all.
 *
 * The score orders candidates and is never shown: the reasons are.
 *
 * Pure: no React, no store.
 */
import { buildHierarchyIndex, isEpicItem } from '../requirements/requirementsHierarchy.ts';
import {
  getBlockingEdges,
  isItemWorkable,
  isSecurityItem,
} from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { computeDeprioritized } from '../requirements/scope.ts';
import { isDone, isOpen, isUnderWay, workflowOf } from '../requirements/workflow.ts';
import { resolveWorkPriority, workPrioritiesOf } from '../requirements/workPriority.ts';
import {
  computeSprintDateRanges,
  getSprintActiveReservations,
  type ProgramIncrement,
} from './programIncrements.ts';
import { computeSprintCapacity } from './teamCapacity.ts';
import type { SprintCapacitySummary, TeamDocument } from './teamTypes.ts';

export interface PlanningSprint {
  id: string;
  name: string;
  piName: string;
  startDate: string;
  endDate: string;
}

export interface CandidateReason {
  kind: 'priority' | 'unblocks' | 'epic' | 'unblocked' | 'after';
  /** Short enough for a chip: "High", "Unblocks 2". */
  label: string;
  /** The whole of it: "Unblocks TICKET-7 (planned for Sprint 3) and TICKET-9". */
  detail: string;
  /** The priority's color, for a priority. */
  color?: string;
}

export interface SprintCandidate {
  item: RequirementItem;
  score: number;
  /** Where its priority is among the levels: 0 is the most urgent, and one
   * with none comes after them all. */
  level: number;
  isSecurity: boolean;
  /** Security work that is critical, or at a level above it. */
  isCriticalSecurity: boolean;
  reasons: CandidateReason[];
  /** Unfinished work that has to come first and is not planned to before
   * the sprint begins. Empty for work that could start. */
  waitingOn: RequirementItem[];
  /** Everything unfinished that has to come first, wherever it is planned. */
  openBlockers: RequirementItem[];
  /** Its points are more than the sprint has room left for. */
  overRoom: boolean;
}

/** A sprint read for planning: how to judge any item against it. */
export interface PlanningContext {
  sprint: PlanningSprint;
  room: number | null;
  capacity: SprintCapacitySummary;
  /** Ids of what is deprioritized (scope.ts). */
  deprioritized: ReadonlySet<string>;
  /** Whether the item is in a sprint that still exists. */
  inSprint: (item: RequirementItem) => boolean;
  /** How good a candidate the item is for the sprint, and why. */
  evaluate: (item: RequirementItem) => SprintCandidate;
}

export interface SprintCandidates {
  sprint: PlanningSprint;
  /** Could start in the sprint, best first. */
  ready: SprintCandidate[];
  /** Waits on something, best first. */
  waiting: SprintCandidate[];
  /** How much of the backlog is deprioritized, and so not offered. */
  deprioritized: number;
  /** Points the sprint has room left for. Null when the team's capacity is
   * not worked out (no members, or no dates). */
  room: number | null;
}

/** Sprints that can still be planned: the one in progress and those to
 * come, in date order. */
export function planningSprints(
  programIncrements: readonly ProgramIncrement[],
  today: string,
): PlanningSprint[] {
  const sprints: PlanningSprint[] = [];
  for (const pi of programIncrements) {
    const ranges = new Map(computeSprintDateRanges(pi).map((range) => [range.sprintId, range]));
    for (const sprint of pi.sprints) {
      const range = ranges.get(sprint.id);
      if (!range || range.endDate < today) continue;
      sprints.push({
        id: sprint.id,
        name: sprint.name || 'Untitled sprint',
        piName: pi.name || 'Untitled PI',
        startDate: range.startDate,
        endDate: range.endDate,
      });
    }
  }
  return sprints.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** The sprint planning starts on: the one in progress, else the next. */
export function defaultPlanningSprint(sprints: readonly PlanningSprint[], today: string) {
  return sprints.find((s) => s.startDate <= today && today <= s.endDate) ?? sprints[0] ?? null;
}

const pointsOf = (item: RequirementItem) =>
  typeof item.points === 'number' && Number.isFinite(item.points) ? item.points : 0;
const list = (ids: string[]) =>
  ids.length <= 2 ? ids.join(' and ') : `${ids.slice(0, 2).join(', ')} and ${ids.length - 2} more`;

export interface PlanningSources {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team: TeamDocument;
  sprintId: string;
}

export function planningContext(sources: PlanningSources): PlanningContext | null {
  const { requirements, programIncrements, team, sprintId } = sources;
  const workflow = workflowOf(team.settings);
  const levels = workPrioritiesOf(team.settings);
  // A team without a level of that name has its most urgent one.
  const criticalLevel = Math.max(
    0,
    levels.findIndex((level) => level.id === 'critical'),
  );

  // Every dated sprint, and the one being planned.
  const ranges = new Map<string, { startDate: string; endDate: string; name: string }>();
  let target: PlanningSprint | null = null;
  let room: number | null = null;
  let summary: SprintCapacitySummary | null = null;
  for (const pi of programIncrements) {
    const byId = new Map(computeSprintDateRanges(pi).map((range) => [range.sprintId, range]));
    for (const sprint of pi.sprints) {
      const range = byId.get(sprint.id);
      if (!range) continue;
      ranges.set(sprint.id, { ...range, name: sprint.name || 'Untitled sprint' });
      if (sprint.id !== sprintId) continue;
      target = {
        id: sprint.id,
        name: sprint.name || 'Untitled sprint',
        piName: pi.name || 'Untitled PI',
        startDate: range.startDate,
        endDate: range.endDate,
      };
      const capacity = computeSprintCapacity(
        sprint,
        range,
        team,
        requirements.items,
        getSprintActiveReservations(pi.reservations, sprint.id),
      );
      summary = capacity;
      room =
        capacity.totalCapacityPoints > 0
          ? capacity.totalCapacityPoints - capacity.totalAssignedPoints
          : null;
    }
  }
  if (!target || !summary) return null;
  const sprint = target;
  const capacity = summary;

  const byId = new Map(requirements.items.map((item) => [item.id, item]));
  const workable = (item: RequirementItem | undefined): item is RequirementItem =>
    item !== undefined && isItemWorkable(requirements, item);
  const sprintOf = (item: RequirementItem) =>
    item.sprintId ? ranges.get(item.sprintId) : undefined;
  const deprioritized = computeDeprioritized(requirements, workflow);

  const blockersOf = new Map<string, RequirementItem[]>();
  const blockedBy = new Map<string, RequirementItem[]>();
  for (const edge of getBlockingEdges(requirements.relationships, requirements.relationshipTypes)) {
    const blocker = byId.get(edge.blockerId);
    const blocked = byId.get(edge.blockedId);
    // Only work can be waited on: nothing else is ever finished.
    if (!workable(blocker) || !workable(blocked)) continue;
    blockersOf.set(blocked.id, [...(blockersOf.get(blocked.id) ?? []), blocker]);
    blockedBy.set(blocker.id, [...(blockedBy.get(blocker.id) ?? []), blocked]);
  }

  const hierarchy = buildHierarchyIndex(requirements);
  const epicOf = (item: RequirementItem) =>
    (hierarchy.parentsByChildId.get(item.id) ?? [])
      .map((id) => byId.get(id))
      .find((parent) => parent !== undefined && isEpicItem(requirements, parent));

  const evaluate = (item: RequirementItem): SprintCandidate => {
    const reasons: CandidateReason[] = [];
    let score = 0;
    const epic = epicOf(item);

    const own = resolveWorkPriority(item, levels);
    const priority = own ?? (epic ? resolveWorkPriority(epic, levels) : undefined);
    const level = priority ? levels.findIndex((one) => one.id === priority.id) : levels.length;
    if (priority) {
      score += (levels.length - level) * 10;
      reasons.push({
        kind: 'priority',
        label: priority.label,
        detail: own
          ? `Priority: ${priority.label}`
          : `Priority: ${priority.label}, from its epic ${epic!.id}`,
        color: priority.color,
      });
    }

    // What waits on it. Work already planned into a sprint counts for more:
    // someone has said when they want it.
    const unblocks = (blockedBy.get(item.id) ?? []).filter(
      (other) => isOpen(workflow, other) && !deprioritized.has(other.id),
    );
    if (unblocks.length > 0) {
      const planned = unblocks.filter((other) => sprintOf(other));
      score += planned.length * 15 + (unblocks.length - planned.length) * 6;
      const named = unblocks.map((other) => {
        const where = sprintOf(other);
        return where ? `${other.id} (planned for ${where.name})` : other.id;
      });
      reasons.push({
        kind: 'unblocks',
        label: `Unblocks ${unblocks.length}`,
        detail: `Unblocks ${list(named)}`,
      });
    }

    if (epic) {
      const siblings = (hierarchy.childrenByParentId.get(epic.id) ?? [])
        .map((id) => byId.get(id))
        .filter((other): other is RequirementItem => workable(other) && other.id !== item.id);
      const inSprint = siblings.some((other) => other.sprintId === sprint.id);
      const moving = siblings.some(
        (other) => isUnderWay(workflow, other) || isDone(workflow, other),
      );
      if (inSprint || moving) {
        score += 8;
        reasons.push({
          kind: 'epic',
          label: `Continues ${epic.id}`,
          detail: inSprint
            ? `${epic.id} ${epic.title || 'Untitled'} already has work in ${sprint.name}`
            : `${epic.id} ${epic.title || 'Untitled'} is already under way`,
        });
      }
    }

    const blockers = blockersOf.get(item.id) ?? [];
    const open = blockers.filter((blocker) => isOpen(workflow, blocker));
    // Planned to finish before the sprint begins: not in the way.
    const inTheWay = open.filter((blocker) => {
      const where = sprintOf(blocker);
      return !where || where.endDate >= sprint.startDate;
    });
    const alongside = inTheWay.filter((blocker) => blocker.sprintId === sprint.id);
    const waitingOn = inTheWay.filter((blocker) => blocker.sprintId !== sprint.id);
    if (blockers.length > 0 && open.length === 0) {
      score += 4;
      reasons.push({
        kind: 'unblocked',
        label: 'Unblocked',
        detail: `What it was waiting on is finished: ${list(blockers.map((b) => b.id))}`,
      });
    }
    if (alongside.length > 0) {
      reasons.push({
        kind: 'after',
        label: `After ${alongside[0].id}`,
        detail: `Comes after ${list(alongside.map((b) => b.id))}, planned into the same sprint`,
      });
    }

    const isSecurity = isSecurityItem(requirements, item);
    return {
      item,
      score,
      level,
      isSecurity,
      isCriticalSecurity: isSecurity && priority !== undefined && level <= criticalLevel,
      reasons,
      waitingOn,
      openBlockers: open,
      overRoom: room !== null && pointsOf(item) > Math.max(0, room),
    };
  };

  return {
    sprint,
    room,
    capacity,
    deprioritized: new Set(deprioritized.keys()),
    inSprint: (item) => sprintOf(item) !== undefined,
    evaluate,
  };
}

/** Best first; equals keep the backlog's own order (the sort is stable).
 * Security work is put ahead of the first other work that is no more urgent,
 * whatever that unblocks; the rest keep their order. */
export function bestFirst<T extends SprintCandidate>(candidates: readonly T[]): T[] {
  const byScore = [...candidates].sort((a, b) => b.score - a.score);
  const ordered = byScore.filter((one) => !one.isSecurity);
  const security = byScore.filter((one) => one.isSecurity).sort((a, b) => a.level - b.level);
  for (const one of security) {
    const at = ordered.findIndex((other) => !other.isSecurity && other.level >= one.level);
    ordered.splice(at === -1 ? ordered.length : at, 0, one);
  }
  return ordered;
}

export function computeSprintCandidates(sources: PlanningSources): SprintCandidates | null {
  const context = planningContext(sources);
  if (!context) return null;
  const { requirements, team } = sources;
  const workflow = workflowOf(team.settings);

  const ready: SprintCandidate[] = [];
  const waiting: SprintCandidate[] = [];
  let setAside = 0;
  for (const item of requirements.items) {
    if (!isItemWorkable(requirements, item) || !isOpen(workflow, item) || context.inSprint(item)) {
      continue;
    }
    if (context.deprioritized.has(item.id)) {
      setAside++;
      continue;
    }
    const candidate = context.evaluate(item);
    (candidate.waitingOn.length > 0 ? waiting : ready).push(candidate);
  }
  return {
    sprint: context.sprint,
    ready: bestFirst(ready),
    waiting: bestFirst(waiting),
    deprioritized: setAside,
    room: context.room,
  };
}
