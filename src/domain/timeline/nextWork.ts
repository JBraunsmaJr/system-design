/**
 * What to work on next: the sprint, read by someone who has just finished
 * something.
 *
 * Planning (sprintCandidates.ts) asks what should go into a sprint. This
 * asks the question that comes up in the middle of one: of what is here,
 * what should be picked up now? It answers in the order a person should
 * look:
 *
 *  1. work in the sprint that has not been started and has nothing in its
 *     way - theirs first, then work nobody has taken;
 *  2. work from the backlog that could start and that the sprint, and the
 *     person, still have room for - offered because pulling work in is the
 *     right call only once the sprint's own work is in hand. Critical
 *     security work is offered whether there is room or not;
 *  3. work in the sprint that is waiting on something, with what it waits
 *     on, since finishing that is often the most useful thing to do.
 *
 * Work is judged as planning judges it - priority, what it unblocks, the
 * epic it carries on, security work first of its priority - so the two never disagree. Deprioritized work
 * (scope.ts) is never offered.
 *
 * Pure: no React, no store.
 */
import { isItemWorkable } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem } from '../requirements/requirementsTypes.ts';
import { isNotStarted, isOpen, isUnderWay, workflowOf } from '../requirements/workflow.ts';
import {
  bestFirst,
  defaultPlanningSprint,
  planningContext,
  planningSprints,
  type PlanningSources,
  type PlanningSprint,
  type SprintCandidate,
} from './sprintCandidates.ts';

export interface NextItem extends SprintCandidate {
  /** Already assigned to the person asking. */
  mine: boolean;
  /** Its points are more than the person has room left for in the sprint. */
  overMemberRoom: boolean;
  /** From the backlog, and offered although there is no room for it. */
  pastRoom: boolean;
}

export interface NextWork {
  sprint: PlanningSprint;
  /** Whether the sprint is running today, or is the next to come. */
  inProgress: boolean;
  /** In the sprint, not started, nothing in its way; the person's own first,
   * after critical security work. */
  ready: NextItem[];
  /** From the backlog: could start, and fits the room there is or is critical
   * security work. In the same order. */
  pullIn: NextItem[];
  /** In the sprint, not started, waiting on unfinished work. */
  blocked: NextItem[];
  /** Work the person (or, for everyone, the team) has under way in the sprint. */
  underWay: RequirementItem[];
  /** Points the sprint has room left for. Null when capacity is not worked out. */
  room: number | null;
  /** The person asked about, and the points they have room left for. */
  member: { id: string; name: string; room: number } | null;
}

const pointsOf = (item: RequirementItem) =>
  typeof item.points === 'number' && Number.isFinite(item.points) ? item.points : 0;

/**
 * What to pick up next in the sprint in progress (or, between sprints, the
 * next one). With `memberId`, for that person: their own work and work
 * nobody has taken. Null when there is no sprint to work in.
 */
export function computeNextWork(
  sources: Omit<PlanningSources, 'sprintId'> & { today: string; memberId?: string | null },
): NextWork | null {
  const { requirements, programIncrements, team, today, memberId } = sources;
  const sprints = planningSprints(programIncrements, today);
  const sprint = defaultPlanningSprint(sprints, today);
  if (!sprint) return null;
  const context = planningContext({ requirements, programIncrements, team, sprintId: sprint.id });
  if (!context) return null;
  const workflow = workflowOf(team.settings);

  const breakdown = memberId
    ? context.capacity.memberBreakdown.find((entry) => entry.memberId === memberId)
    : undefined;
  const person = memberId ? team.members.find((entry) => entry.id === memberId) : undefined;
  const member = person
    ? { id: person.id, name: person.name, room: breakdown?.remainingPoints ?? 0 }
    : null;
  // Someone's own work and work nobody has taken; for everyone, all of it.
  const forThem = (item: RequirementItem) =>
    !member || !item.assigneeId || item.assigneeId === member.id;
  const next = (item: RequirementItem): NextItem => ({
    ...context.evaluate(item),
    mine: member !== null && item.assigneeId === member.id,
    // Work that is already theirs is already counted against their room.
    overMemberRoom:
      member !== null &&
      breakdown !== undefined &&
      item.assigneeId !== member.id &&
      pointsOf(item) > Math.max(0, member.room),
    pastRoom: false,
  });
  // Critical security work, then their own, then the rest; each best first.
  const inOrder = (items: NextItem[]) => [
    ...bestFirst(items.filter((one) => one.isCriticalSecurity)),
    ...bestFirst(items.filter((one) => !one.isCriticalSecurity && one.mine)),
    ...bestFirst(items.filter((one) => !one.isCriticalSecurity && !one.mine)),
  ];

  const sprintFull = context.room !== null && context.room <= 0;
  const memberFull = member !== null && breakdown !== undefined && member.room <= 0;

  const ready: NextItem[] = [];
  const blocked: NextItem[] = [];
  const pullIn: NextItem[] = [];
  const underWay: RequirementItem[] = [];
  for (const item of requirements.items) {
    if (!isItemWorkable(requirements, item) || !isOpen(workflow, item)) continue;
    if (context.deprioritized.has(item.id)) continue;
    if (item.sprintId === sprint.id) {
      if (isUnderWay(workflow, item)) {
        if (!member || item.assigneeId === member.id) underWay.push(item);
        continue;
      }
      if (!isNotStarted(workflow, item) || !forThem(item)) continue;
      const candidate = next(item);
      (candidate.openBlockers.length > 0 ? blocked : ready).push(candidate);
      continue;
    }
    if (context.inSprint(item) || !forThem(item)) continue;
    const candidate = next(item);
    // Only what could start, and what there is room for. A full sprint, or
    // a person with no room, takes nothing more - unestimated work included.
    // Critical security work is worth making room for.
    if (candidate.waitingOn.length > 0) continue;
    const pastRoom =
      candidate.overRoom ||
      candidate.overMemberRoom ||
      sprintFull ||
      (memberFull && !candidate.mine);
    if (pastRoom && !candidate.isCriticalSecurity) continue;
    pullIn.push({ ...candidate, pastRoom });
  }

  return {
    sprint,
    inProgress: sprint.startDate <= today && today <= sprint.endDate,
    ready: inOrder(ready),
    pullIn: inOrder(pullIn),
    blocked: inOrder(blocked),
    underWay,
    room: context.room,
    member,
  };
}
