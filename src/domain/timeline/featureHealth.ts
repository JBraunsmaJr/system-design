/**
 * Where each feature stands (pure).
 *
 * A feature is an epic with everything beneath it. Its health is worked out
 * from the plan as it is now - nothing is recorded - and every verdict comes
 * with the reasons for it, so a champion can say why at a stand-up or a
 * stakeholder meeting:
 *
 *  - Off track: work left unfinished in a sprint that has ended, or a
 *    marker (a release, say) whose date has passed with work unfinished.
 *  - At risk: work that has not started and no longer fits in the days its
 *    sprint has left, work blocked by something that will not be finished
 *    first, or work scheduled to finish after a marker it is due for.
 *  - On track: none of the above.
 *
 * A champion who knows better can state the status, with a note saying why.
 * The stated status is the one shown and counted; the worked-out one and its
 * reasons stay beside it, so the two can be told apart.
 *
 * Features are listed whether or not they have a champion. Having none is
 * never a reason for anything: champions are optional.
 */
import {
  descendantIdsOf,
  type ItemChampions,
  resolveChampions,
  statedFeatureStatus,
} from '../requirements/champions.ts';
import { buildHierarchyIndex, isEpicItem } from '../requirements/requirementsHierarchy.ts';
import { isItemWorkable } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { getMilestoneColor, getMilestoneRelatedItemIds, type Milestone } from './milestones.ts';
import {
  computeSprintDateRanges,
  getSprintActiveReservations,
  type ProgramIncrement,
  type Sprint,
} from './programIncrements.ts';
import { findScheduleConflicts } from './scheduleConflicts.ts';
import {
  computeSprintCapacity,
  formatISODate,
  getHolidaysInRange,
  getMemberPtoDeductionForDay,
  isWeekend,
  parseISODate,
} from './teamCapacity.ts';
import type { TeamDocument, TeamMember } from './teamTypes.ts';

export type FeatureStatus = 'off-track' | 'at-risk' | 'on-track' | 'done' | 'no-work';

export const FEATURE_STATUS_LABELS: Record<FeatureStatus, string> = {
  'off-track': 'Off track',
  'at-risk': 'At risk',
  'on-track': 'On track',
  done: 'Done',
  'no-work': 'No work yet',
};

/** Worst first: the order features are listed in. */
const STATUS_ORDER: FeatureStatus[] = ['off-track', 'at-risk', 'on-track', 'no-work', 'done'];

export type FeatureReasonKind =
  /** Not done, in a sprint that has ended. */
  | 'overdue'
  /** A marker's date has passed with work it covers unfinished. */
  | 'marker-missed'
  /** Not started, and more than its assignee has days left for. */
  | 'cannot-finish'
  /** Blocked by something not scheduled to finish first. */
  | 'blocked'
  /** Scheduled to finish after a marker it is due for, or not scheduled. */
  | 'after-marker';

export interface FeatureReason {
  kind: FeatureReasonKind;
  severity: 'off-track' | 'at-risk';
  /** One sentence, ready to show. */
  text: string;
  /** The same in a few words, to say beside one of the items it is about:
   * "Left over from Sprint 1". */
  label: string;
  /** The work it is about. A blocked item first, then what blocks it. */
  itemIds: string[];
}

export interface FeatureMarker {
  id: string;
  name: string;
  date: string;
  color: string;
}

/** A status somebody stated, in place of the worked-out one. */
export interface StatedFeatureStatus {
  status: 'on-track' | 'at-risk' | 'off-track';
  note: string;
  /** ISO date it was stated on, when known. */
  setAt: string | null;
}

export interface FeatureHealth {
  epic: RequirementItem;
  /** Null when nobody champions it. */
  champions: ItemChampions | null;
  /** Where it stands: the stated status when there is one, else the
   * worked-out one. */
  status: FeatureStatus;
  /** What the plan works out to, whatever anyone stated. */
  calculated: FeatureStatus;
  /** Null when the worked-out status stands. Finished work is done
   * whatever was stated before it finished. */
  stated: StatedFeatureStatus | null;
  /** Why the plan works out as it does, worst first. Empty when on track. */
  reasons: FeatureReason[];
  /** Work items beneath it, at any depth. */
  total: number;
  done: number;
  inProgress: number;
  todo: number;
  /** Their points. */
  points: number;
  donePoints: number;
  /** Unfinished work that is in no sprint. Not a risk by itself. */
  unscheduled: number;
  /** In a document whose plan was promoted: how much of the unfinished
   * work is drafts, not yet official in the workspace. 0 anywhere else. */
  drafts: number;
  /** The next marker it is due for, today or later. */
  nextMarker: FeatureMarker | null;
}

export interface FeatureHealthSources {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  milestones: readonly Milestone[];
  team: TeamDocument;
  /** ISO date: the day it is being asked on. */
  today: string;
}

interface SprintInfo {
  sprint: Sprint;
  pi: ProgramIncrement;
  startDate: string;
  endDate: string;
}

const pointsOf = (item: RequirementItem) =>
  typeof item.points === 'number' && !isNaN(item.points) ? item.points : 0;
const statusOf = (item: RequirementItem) => item.status ?? 'todo';
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
/** "1.5", "2": working days and points, without a trailing ".0". */
const amount = (value: number) => String(Math.round(value * 10) / 10);

function listIds(items: readonly RequirementItem[]): string {
  const ids = items.map((i) => i.id);
  return ids.length <= 3
    ? ids.join(', ')
    : `${ids.slice(0, 3).join(', ')} and ${ids.length - 3} more`;
}

/**
 * The working days someone has from `fromDate` to the end of a sprint, both
 * included: weekdays that are not holidays or team days off, less their own
 * time off. Without a member it is the team's calendar alone.
 */
export function workingDaysLeft(
  fromDate: string,
  endDate: string,
  team: TeamDocument,
  member?: TeamMember,
): number {
  const start = parseISODate(fromDate);
  const end = parseISODate(endDate);
  if (end < start) return 0;
  const holidays = team.settings.excludeUsHolidays
    ? getHolidaysInRange(start, end)
    : new Map<string, string>();
  const extras = new Map(team.settings.extraDaysOff.map((e) => [e.date, e]));
  let days = 0;
  for (let d = start; d <= end; d++) {
    if (isWeekend(d)) continue;
    const iso = formatISODate(d);
    if (holidays.has(iso)) continue;
    const extra = extras.get(iso);
    const available = extra ? (extra.isHalfDay ? 0.5 : 0) : 1;
    if (available <= 0) continue;
    const off = member ? Math.min(available, getMemberPtoDeductionForDay(member.ptoSpans, d)) : 0;
    days += available - off;
  }
  return days;
}

/**
 * Work that has not started and no longer fits in what is left of its
 * sprint, by item id, each with the sentence that says so.
 *
 * Someone's unstarted work in the sprint under way is added up - all of it,
 * whichever feature it belongs to, because it all competes for the same
 * days - and compared with the points their remaining working days allow.
 * When it does not fit, every unstarted item of theirs in that sprint is at
 * risk. Work nobody is assigned is judged an item at a time, at the team's
 * default pace. Work in progress is left out: how much of it remains is not
 * known.
 *
 * Capacity the sprint reserves (for bugs, meetings, a risk buffer) is not
 * room for planned work, so it is taken off: the share of someone's sprint
 * capacity that is reserved - exactly as the capacity matrix works it out -
 * is the share of their remaining days that is.
 */
export function unstartedWorkAtRisk(
  sources: FeatureHealthSources,
  sprints: ReadonlyMap<string, SprintInfo> = sprintInfoById(sources.programIncrements),
): Map<string, string> {
  const { requirements, team, today } = sources;
  const memberById = new Map(team.members.map((m) => [m.id, m]));
  const atRisk = new Map<string, string>();
  // sprintId -> assigneeId ('' for nobody) -> unstarted items with points.
  const groups = new Map<string, Map<string, RequirementItem[]>>();
  for (const item of requirements.items) {
    if (!item.sprintId || !isItemWorkable(requirements, item)) continue;
    if (statusOf(item) !== 'todo' || pointsOf(item) <= 0) continue;
    const sprint = sprints.get(item.sprintId);
    if (!sprint || sprint.startDate > today || sprint.endDate < today) continue;
    const member = item.assigneeId ? memberById.get(item.assigneeId) : undefined;
    const byAssignee = groups.get(item.sprintId) ?? new Map<string, RequirementItem[]>();
    groups.set(item.sprintId, byAssignee);
    const key = member ? member.id : '';
    byAssignee.set(key, [...(byAssignee.get(key) ?? []), item]);
  }

  for (const [sprintId, byAssignee] of groups) {
    const sprint = sprints.get(sprintId)!;
    const capacity = computeSprintCapacity(
      sprint.sprint,
      sprint,
      team,
      [],
      getSprintActiveReservations(sprint.pi.reservations, sprintId),
    );
    const share = (reserved: number, gross: number) =>
      gross > 0 ? Math.min(1, Math.max(0, reserved / gross)) : 0;
    for (const [memberId, items] of byAssignee) {
      const member = memberById.get(memberId);
      const days = workingDaysLeft(today, sprint.endDate, team, member);
      const pace =
        typeof member?.defaultPointsPerDay === 'number'
          ? member.defaultPointsPerDay
          : team.settings.defaultPointsPerDay;
      const own = member && capacity.memberBreakdown.find((m) => m.memberId === member.id);
      const reserved = own
        ? share(own.reservedPoints, own.grossCapacityPoints)
        : share(capacity.totalReservedPoints, capacity.grossCapacityPoints);
      const room = days * pace * (1 - reserved);
      const left =
        `${plural(Number(amount(days)), 'working day')} left in ${sprint.sprint.name}` +
        (reserved > 0 ? ` (room for ${amount(room)} pts after reserved capacity)` : '');
      if (!member) {
        for (const item of items) {
          if (pointsOf(item) <= room) continue;
          atRisk.set(
            item.id,
            `${item.id} (${plural(pointsOf(item), 'pt')}) has not started and is not assigned, with ${left}`,
          );
        }
        continue;
      }
      const needed = items.reduce((sum, item) => sum + pointsOf(item), 0);
      if (needed <= room) continue;
      for (const item of items) {
        atRisk.set(
          item.id,
          items.length === 1
            ? `${item.id} (${plural(pointsOf(item), 'pt')}) has not started, and ${member.name} has ${left}`
            : `${item.id} has not started: ${member.name} has ${amount(needed)} pts of unstarted work and ${left}`,
        );
      }
    }
  }
  return atRisk;
}

function sprintInfoById(pis: readonly ProgramIncrement[]): Map<string, SprintInfo> {
  const result = new Map<string, SprintInfo>();
  for (const pi of pis) {
    const ranges = computeSprintDateRanges(pi);
    pi.sprints.forEach((sprint, i) => {
      result.set(sprint.id, {
        sprint,
        pi,
        startDate: ranges[i].startDate,
        endDate: ranges[i].endDate,
      });
    });
  }
  return result;
}

const SHORT_DATE = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const shortDate = (iso: string) => SHORT_DATE.format(new Date(`${iso}T00:00:00Z`));

/**
 * The health of every feature: each epic that has champions of its own, and
 * each top-level epic whether it has champions or not. An epic beneath
 * another, without champions of its own, is part of the feature above it
 * rather than one itself. Worst first, then in document order.
 */
export function computeFeatureHealth(sources: FeatureHealthSources): FeatureHealth[] {
  // Drafts exist only where something has been promoted.
  const promoted = sources.requirements.items.some((item) => item.officialNumber !== undefined);
  const { requirements, milestones, today } = sources;
  const index = buildHierarchyIndex(requirements);
  const champions = resolveChampions(requirements, index);
  const itemById = new Map(requirements.items.map((i) => [i.id, i]));
  const sprints = sprintInfoById(sources.programIncrements);
  const cannotFinish = unstartedWorkAtRisk(sources, sprints);

  const ranges = new Map<string, { startDate: string; endDate: string }>();
  for (const item of requirements.items) {
    const sprint = item.sprintId ? sprints.get(item.sprintId) : undefined;
    if (sprint) ranges.set(item.id, { startDate: sprint.startDate, endDate: sprint.endDate });
  }
  const conflicts = findScheduleConflicts(
    requirements.items,
    requirements.relationships,
    requirements.relationshipTypes,
    requirements.itemTypes,
    ranges,
  ).filter(
    (c) =>
      c.severity === 'blocked' &&
      statusOf(c.blocker) !== 'done' &&
      statusOf(c.blocker) !== 'canceled',
  );

  const isEpic = (item: RequirementItem) => isEpicItem(requirements, item);
  const features = requirements.items.filter((item) => {
    if (!isEpic(item)) return false;
    if (champions.get(item.id)?.inherited === false) return true;
    // Top-level: no epic anywhere above it.
    const seen = new Set<string>([item.id]);
    const stack = [...(index.parentsByChildId.get(item.id) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const parent = itemById.get(id);
      if (parent && isEpic(parent)) return false;
      stack.push(...(index.parentsByChildId.get(id) ?? []));
    }
    return true;
  });

  const result = features.map((epic): FeatureHealth => {
    const scopeIds = new Set([epic.id, ...descendantIdsOf(epic.id, index)]);
    const work = [...scopeIds]
      .map((id) => itemById.get(id))
      // Canceled work is out of the plan: no part of the feature's size,
      // its progress, or what it still has to get through.
      .filter(
        (i): i is RequirementItem =>
          !!i && !isEpic(i) && isItemWorkable(requirements, i) && i.status !== 'canceled',
      );
    const open = work.filter((i) => statusOf(i) !== 'done');
    const reasons: FeatureReason[] = [];

    // Unfinished in a sprint that has ended, a sprint at a time.
    const overdue = new Map<string, RequirementItem[]>();
    for (const item of open) {
      const sprint = item.sprintId ? sprints.get(item.sprintId) : undefined;
      if (!sprint || sprint.endDate >= today) continue;
      overdue.set(sprint.sprint.id, [...(overdue.get(sprint.sprint.id) ?? []), item]);
    }
    for (const [sprintId, items] of overdue) {
      const sprint = sprints.get(sprintId)!;
      reasons.push({
        kind: 'overdue',
        severity: 'off-track',
        text: `${listIds(items)} ${items.length === 1 ? 'was' : 'were'} not finished in ${sprint.sprint.name}, which ended ${shortDate(sprint.endDate)}`,
        label: `Left over from ${sprint.sprint.name}`,
        itemIds: items.map((i) => i.id),
      });
    }

    // Markers the feature, or something in it, is due for.
    let nextMarker: FeatureMarker | null = null;
    for (const marker of milestones) {
      const linked = getMilestoneRelatedItemIds(marker).filter((id) => scopeIds.has(id));
      if (linked.length === 0) continue;
      // What the marker covers: each thing it is linked to, and all beneath.
      const covered = new Set<string>();
      for (const id of linked) {
        covered.add(id);
        for (const below of descendantIdsOf(id, index)) covered.add(below);
      }
      const due = open.filter((i) => covered.has(i.id));
      if (marker.scheduledAt >= today && (!nextMarker || marker.scheduledAt < nextMarker.date)) {
        nextMarker = {
          id: marker.id,
          name: marker.name,
          date: marker.scheduledAt,
          color: getMilestoneColor(marker),
        };
      }
      if (due.length === 0) continue;
      if (marker.scheduledAt < today) {
        reasons.push({
          kind: 'marker-missed',
          severity: 'off-track',
          text: `${marker.name} was due ${shortDate(marker.scheduledAt)} with ${plural(due.length, 'item')} unfinished`,
          label: `Missed ${marker.name}`,
          itemIds: due.map((i) => i.id),
        });
        continue;
      }
      const late = due.filter((i) => {
        const sprint = i.sprintId ? sprints.get(i.sprintId) : undefined;
        return !!sprint && sprint.endDate > marker.scheduledAt;
      });
      if (late.length > 0) {
        reasons.push({
          kind: 'after-marker',
          severity: 'at-risk',
          text: `${listIds(late)} ${late.length === 1 ? 'is' : 'are'} scheduled to finish after ${marker.name} (${shortDate(marker.scheduledAt)})`,
          label: `Finishes after ${marker.name}`,
          itemIds: late.map((i) => i.id),
        });
      }
      const unplanned = due.filter((i) => !i.sprintId || !sprints.has(i.sprintId));
      if (unplanned.length > 0) {
        reasons.push({
          kind: 'after-marker',
          severity: 'at-risk',
          text: `${listIds(unplanned)} ${unplanned.length === 1 ? 'is' : 'are'} due for ${marker.name} (${shortDate(marker.scheduledAt)}) and not in a sprint`,
          label: `Due for ${marker.name}, not in a sprint`,
          itemIds: unplanned.map((i) => i.id),
        });
      }
    }

    for (const item of open) {
      const text = cannotFinish.get(item.id);
      if (text) {
        const sprint = item.sprintId ? sprints.get(item.sprintId) : undefined;
        reasons.push({
          kind: 'cannot-finish',
          severity: 'at-risk',
          text,
          label: sprint ? `Not started, no longer fits in ${sprint.sprint.name}` : 'Not started',
          itemIds: [item.id],
        });
      }
    }

    for (const conflict of conflicts) {
      if (!scopeIds.has(conflict.item.id) || statusOf(conflict.item) === 'done') continue;
      reasons.push({
        kind: 'blocked',
        severity: 'at-risk',
        text: conflict.blockerRange
          ? `${conflict.item.id} is blocked by ${conflict.blocker.id}, which is not scheduled to finish first`
          : `${conflict.item.id} is blocked by ${conflict.blocker.id}, which is not in a sprint`,
        label: `Blocked by ${conflict.blocker.id}`,
        itemIds: [conflict.item.id, conflict.blocker.id],
      });
    }

    reasons.sort((a, b) => Number(b.severity === 'off-track') - Number(a.severity === 'off-track'));
    const done = work.length - open.length;
    const calculated: FeatureStatus =
      work.length === 0
        ? 'no-work'
        : open.length === 0
          ? 'done'
          : reasons.some((r) => r.severity === 'off-track')
            ? 'off-track'
            : reasons.length > 0
              ? 'at-risk'
              : 'on-track';

    const statedStatus = statedFeatureStatus(epic.featureStatus);
    const stated: StatedFeatureStatus | null =
      statedStatus && calculated !== 'done'
        ? {
            status: statedStatus,
            note: epic.featureStatusNote?.trim() ?? '',
            setAt: epic.featureStatusSetAt || null,
          }
        : null;

    return {
      epic,
      champions: champions.get(epic.id) ?? null,
      status: stated?.status ?? calculated,
      calculated,
      stated,
      reasons,
      total: work.length,
      done,
      inProgress: open.filter((i) => statusOf(i) === 'in-progress').length,
      todo: open.filter((i) => statusOf(i) === 'todo').length,
      points: work.reduce((sum, i) => sum + pointsOf(i), 0),
      donePoints: work.filter((i) => statusOf(i) === 'done').reduce((s, i) => s + pointsOf(i), 0),
      unscheduled: open.filter((i) => !i.sprintId || !sprints.has(i.sprintId)).length,
      drafts: promoted ? open.filter((i) => i.officialNumber === undefined).length : 0,
      nextMarker,
    };
  });

  // Stable: features of the same status stay in document order.
  return result.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
}

/** How many features are at each status, for a summary line. */
export function countFeatureStatuses(
  features: readonly FeatureHealth[],
): Record<FeatureStatus, number> {
  const counts: Record<FeatureStatus, number> = {
    'off-track': 0,
    'at-risk': 0,
    'on-track': 0,
    done: 0,
    'no-work': 0,
  };
  for (const feature of features) counts[feature.status]++;
  return counts;
}
