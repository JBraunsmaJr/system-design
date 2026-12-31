/**
 * The retrospective: what happened to a sprint's, or a program increment's,
 * work between its start and its end, read from each item's history
 * (itemHistory.ts).
 *
 *  - Scope. What was in it when it started, what was added after and why,
 *    what was taken out, and the points at the start against the points at
 *    the end.
 *  - Outcome. What was finished, what was dropped, and what was still open
 *    at the end - carried over.
 *  - Where time went. Working days in each status while the item was in
 *    scope, and how often it went backward.
 *  - What was deprioritized (scope.ts): set aside while it was in scope,
 *    whether it was then moved out or left where it was.
 *  - Good signs, said as such: work added and finished within it, and work
 *    started before it began.
 *
 * "When it started" is the end of its first day, not the first moment of
 * it: a sprint is filled in during planning, and planning is usually that
 * morning. Whatever is in it by that evening was committed to.
 *
 * Nothing is known before recording began. An item with no record of
 * entering has been in for as long as anyone can say, so it counts as
 * committed; and time is only counted from a recorded change, so an item
 * that was already under way when recording began shows no time until it
 * next moves. The figures get truer sprint by sprint, and never claim more
 * than was seen.
 *
 * Reported per sprint, per stage, per item. Never per person.
 *
 * Pure: no React, no store.
 */
import type { ItemHistoryEntry, LateReason } from '../requirements/itemHistory.ts';
import { isItemWorkable } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { computeDeprioritized, deprioritizedLabel } from '../requirements/scope.ts';
import {
  isBackwardMove,
  resolveStatus,
  type StatusCategory,
  type Workflow,
  type WorkflowStatus,
  workflowOf,
} from '../requirements/workflow.ts';
import { computeSprintDateRanges, type ProgramIncrement } from './programIncrements.ts';
import {
  formatISODate,
  getHolidaysInRange,
  getMemberPtoDeductionForDay,
  isWeekend,
  parseISODate,
} from './teamCapacity.ts';
import type { TeamDocument, TeamMember } from './teamTypes.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Local midnight at the start of an ISO date. */
export function startOfDay(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).getTime();
}

/** The local day an instant is on. */
export const isoDateOf = (ms: number): string => {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * Working days between two instants: for each calendar day touched, the
 * share of the day covered times how much of that day is worked - nothing
 * on a weekend, a holiday or a team day off, half on a half day, and less
 * a member's own time off when one is given.
 *
 * A share of a day, not hours worked: a ticket moved to review on a Friday
 * evening and picked up on Monday morning spent a few hours there, not
 * three days.
 */
export function workDaysBetween(
  fromMs: number,
  toMs: number,
  team: TeamDocument,
  member?: TeamMember,
): number {
  if (!(toMs > fromMs)) return 0;
  const firstDay = isoDateOf(fromMs);
  const lastDay = isoDateOf(toMs);
  const first = parseISODate(firstDay);
  const last = parseISODate(lastDay);
  const holidays = team.settings.excludeUsHolidays
    ? getHolidaysInRange(first, last)
    : new Map<string, string>();
  const extras = new Map(team.settings.extraDaysOff.map((e) => [e.date, e]));
  let days = 0;
  for (let d = first; d <= last; d++) {
    if (isWeekend(d)) continue;
    const iso = formatISODate(d);
    if (holidays.has(iso)) continue;
    const extra = extras.get(iso);
    const available = extra ? (extra.isHalfDay ? 0.5 : 0) : 1;
    if (available <= 0) continue;
    const off = member ? Math.min(available, getMemberPtoDeductionForDay(member.ptoSpans, d)) : 0;
    const dayStart = startOfDay(iso);
    const covered = Math.min(toMs, dayStart + DAY_MS) - Math.max(fromMs, dayStart);
    if (covered <= 0) continue;
    days += (available - off) * Math.min(1, covered / DAY_MS);
  }
  return days;
}

/** What a retrospective is of: a sprint, or a whole program increment. */
export interface RetroScope {
  kind: 'sprint' | 'pi';
  id: string;
  name: string;
  /** The program increment a sprint is in. */
  piName?: string;
  startDate: string;
  endDate: string;
  /** The sprints whose work is in scope: the one, or all of the PI's. */
  sprintIds: readonly string[];
}

/** Every sprint and program increment that has dates, in date order. */
export function retroScopes(programIncrements: readonly ProgramIncrement[]): RetroScope[] {
  const scopes: RetroScope[] = [];
  for (const pi of programIncrements) {
    const ranges = computeSprintDateRanges(pi);
    if (ranges.length === 0) continue;
    const dated = pi.sprints
      .map((sprint) => ({ sprint, range: ranges.find((r) => r.sprintId === sprint.id) }))
      .filter((entry) => entry.range !== undefined);
    if (dated.length === 0) continue;
    scopes.push({
      kind: 'pi',
      id: pi.id,
      name: pi.name || 'Untitled PI',
      startDate: dated[0].range!.startDate,
      endDate: dated[dated.length - 1].range!.endDate,
      sprintIds: dated.map((entry) => entry.sprint.id),
    });
    for (const { sprint, range } of dated) {
      scopes.push({
        kind: 'sprint',
        id: sprint.id,
        name: sprint.name || 'Untitled sprint',
        piName: pi.name || 'Untitled PI',
        startDate: range!.startDate,
        endDate: range!.endDate,
        sprintIds: [sprint.id],
      });
    }
  }
  return scopes;
}

/**
 * The scope to show when none was chosen: the sprint in progress, else the
 * one most recently finished, else the first to come.
 */
export function defaultRetroScope(scopes: readonly RetroScope[], today: string): RetroScope | null {
  const sprints = scopes.filter((scope) => scope.kind === 'sprint');
  const running = sprints.find((s) => s.startDate <= today && today <= s.endDate);
  if (running) return running;
  const finished = sprints.filter((s) => s.endDate < today);
  if (finished.length > 0) {
    return finished.reduce((latest, s) => (s.endDate > latest.endDate ? s : latest));
  }
  return sprints[0] ?? scopes[0] ?? null;
}

/**
 * The sprint a review is about when none was chosen: the one in progress
 * once it is past its middle, and until then the one before it. A review is
 * held at the end of a sprint or in the first days of the next, and is of
 * the same sprint either way.
 */
export function defaultReviewScope(
  scopes: readonly RetroScope[],
  today: string,
): RetroScope | null {
  const latest = defaultRetroScope(scopes, today);
  if (!latest || latest.kind !== 'sprint' || today > latest.endDate) return latest;
  const [start, end, day] = [latest.startDate, latest.endDate, today].map(parseISODate);
  if (day - start >= (end - start + 1) / 2) return latest;
  return (
    defaultRetroScope(
      scopes.filter((scope) => scope.endDate < latest.startDate),
      today,
    ) ?? latest
  );
}

export type RetroState = 'upcoming' | 'running' | 'finished';

export interface RetroStatusTime {
  status: WorkflowStatus;
  /** Working days in this status while in scope. */
  days: number;
}

/** How an item ended up, at the end of the scope or as things stand. */
export type RetroOutcome = 'done' | 'dropped' | 'open';

export interface RetroTicket {
  item: RequirementItem;
  /** In scope by the end of its first day, or with no record of entering. */
  committed: boolean;
  /** Added after the first day: when, and the entry that says so - which
   * is what a reason is attached to. */
  addedAt?: string;
  addedEntryId?: string;
  reason?: LateReason;
  /** Taken out before the end: when. */
  removedAt?: string;
  outcome: RetroOutcome;
  /** Still open, and still in scope, when it ended. */
  carriedOver: boolean;
  /** Under way before the scope began. */
  startedEarly: boolean;
  pointsAtStart?: number;
  pointsAtEnd?: number;
  /** Working days per status, for the statuses in which work is under way. */
  time: RetroStatusTime[];
  /** How many times it went backward through the workflow. */
  returns: number;
  /** Where it was when the scope ended. */
  statusAtEnd: WorkflowStatus;
  /** Set aside, itself or with something it hangs off: what says so
   * ("Deprioritized with EPIC-3"), and when, where that was recorded. */
  deprioritized?: { label: string; at?: string };
}

export interface RetroCount {
  count: number;
  points: number;
}

export interface Retrospective {
  scope: RetroScope;
  state: RetroState;
  /** Whether anything in scope has a history at all. Without one there is
   * only how things stand. */
  hasHistory: boolean;
  tickets: RetroTicket[];
  committed: RetroCount;
  added: RetroCount;
  removed: RetroCount;
  done: RetroCount;
  dropped: RetroCount;
  carriedOver: RetroCount;
  /** Deprioritized by the end, moved out since or not. */
  deprioritized: RetroCount;
  /** Added after the start and finished before the end. */
  addedAndDone: RetroCount;
  startedEarly: RetroCount;
  /** Points in scope at the end of the first day, and at the end. */
  pointsAtStart: number;
  pointsAtEnd: number;
  /** Items whose estimate changed after the start. */
  reestimated: number;
  /** Why work was added late, most common first. `undefined` is "no reason
   * given", always listed when there is any. */
  reasons: { reason: LateReason | undefined; count: number }[];
  /** Working days per status across every item, in workflow order. */
  timeByStatus: RetroStatusTime[];
  /** Times anything went backward. */
  returns: number;
}

const pointsOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** One field's value over time, from the entries that changed it. */
interface Timeline<T> {
  /** The value at an instant. */
  at(ms: number): T | undefined;
  /** Whether anything was recorded at or before an instant. */
  knownAt(ms: number): boolean;
  /** The changes, oldest first. */
  changes: { at: number; from: T | undefined; to: T | undefined; entry: ItemHistoryEntry }[];
}

function timelineOf<T extends string | number>(
  history: readonly ItemHistoryEntry[],
  field: 'status' | 'sprint' | 'points',
  current: T | undefined,
  createdAt: number | null,
): Timeline<T> {
  const changes = history
    .filter((entry) => entry.field === field)
    .map((entry) => ({
      at: Date.parse(entry.at),
      from: entry.from as T | undefined,
      to: entry.to as T | undefined,
      entry,
    }))
    .sort((a, b) => a.at - b.at);
  return {
    changes,
    at(ms) {
      let value: T | undefined = changes.length > 0 ? changes[0].from : current;
      for (const change of changes) {
        if (change.at > ms) break;
        value = change.to;
      }
      return value;
    },
    knownAt(ms) {
      if (createdAt !== null && createdAt <= ms) return true;
      return changes.length > 0 && changes[0].at <= ms;
    },
  };
}

const UNDER_WAY: readonly StatusCategory[] = ['in-progress', 'in-verification'];

export interface RetroSources {
  requirements: RequirementsDocument;
  team: TeamDocument;
  /** The instant "now": a running scope is measured up to it. */
  now: number;
}

export function computeRetrospective(scope: RetroScope, sources: RetroSources): Retrospective {
  const { requirements, team, now } = sources;
  const workflow: Workflow = workflowOf(team.settings);
  const inScope = new Set(scope.sprintIds);
  const startMs = startOfDay(scope.startDate);
  // Committed: in by the end of the first day.
  const cutoffMs = startMs + DAY_MS;
  const closeMs = startOfDay(scope.endDate) + DAY_MS;
  const state: RetroState = now < startMs ? 'upcoming' : now < closeMs ? 'running' : 'finished';
  // A running scope is measured as far as now.
  const endMs = Math.min(closeMs, Math.max(now, startMs));
  const memberById = new Map(team.members.map((member) => [member.id, member]));
  // What is set aside as things stand, and when each mark was made.
  const setAside = computeDeprioritized(requirements, workflow);
  const itemById = new Map(requirements.items.map((item) => [item.id, item]));
  const markedAt = (id: string): string | undefined =>
    [...(itemById.get(id)?.history ?? [])]
      .reverse()
      .find((entry) => entry.field === 'scope' && entry.to === 'deprioritized')?.at;

  const tickets: RetroTicket[] = [];
  let hasHistory = false;

  for (const item of requirements.items) {
    if (!isItemWorkable(requirements, item)) continue;
    const history = item.history ?? [];
    const created = history.find((entry) => entry.field === 'created');
    const createdAt = created ? Date.parse(created.at) : null;
    const sprint = timelineOf<string>(history, 'sprint', item.sprintId, createdAt);
    const status = timelineOf<string>(history, 'status', item.status, createdAt);
    const points = timelineOf<number>(history, 'points', item.points, createdAt);
    const within = (id: string | undefined) => id !== undefined && inScope.has(id);

    // Created after the cutoff straight into scope is a late addition too.
    const existedAtCutoff = createdAt === null || createdAt <= cutoffMs;
    const committed = existedAtCutoff && within(sprint.at(cutoffMs));
    // The first time it came in from outside after the cutoff, and the last
    // time it went out before the end.
    const entered = sprint.changes.find(
      (change) =>
        change.at > cutoffMs && change.at <= endMs && within(change.to) && !within(change.from),
    );
    const createdLate = !existedAtCutoff && createdAt! <= endMs && within(sprint.at(createdAt!));
    const inAtEnd = within(sprint.at(endMs)) && (createdAt === null || createdAt <= endMs);
    if (!committed && !entered && !createdLate && !inAtEnd) continue;
    if (state === 'upcoming' && !within(item.sprintId)) continue;

    if (history.length > 0) hasHistory = true;
    const left = [...sprint.changes]
      .reverse()
      .find(
        (change) =>
          change.at > cutoffMs && change.at <= endMs && within(change.from) && !within(change.to),
      );
    const removed = !inAtEnd && left !== undefined;
    const statusAtEnd = resolveStatus(workflow, status.at(endMs));
    const outcome: RetroOutcome =
      statusAtEnd.category === 'done'
        ? 'done'
        : statusAtEnd.category === 'dropped'
          ? 'dropped'
          : 'open';

    // Time in each status while it was in scope, from recorded changes only.
    const marks = new Set<number>([startMs, endMs]);
    for (const change of [...status.changes, ...sprint.changes]) {
      if (change.at > startMs && change.at < endMs) marks.add(change.at);
    }
    if (createdAt !== null && createdAt > startMs && createdAt < endMs) marks.add(createdAt);
    const ordered = [...marks].sort((a, b) => a - b);
    const daysByStatus = new Map<string, number>();
    const member = item.assigneeId ? memberById.get(item.assigneeId) : undefined;
    for (let i = 0; i < ordered.length - 1; i++) {
      const from = ordered[i];
      const to = ordered[i + 1];
      if (!within(sprint.at(from)) || !status.knownAt(from)) continue;
      if (createdAt !== null && createdAt > from) continue;
      const here = resolveStatus(workflow, status.at(from));
      if (!UNDER_WAY.includes(here.category)) continue;
      // Building waits on whoever is doing it, so their time off is not
      // counted. Checking waits on whoever picks it up: the team's days.
      const days = workDaysBetween(
        from,
        to,
        team,
        here.category === 'in-progress' ? member : undefined,
      );
      if (days > 0) daysByStatus.set(here.id, (daysByStatus.get(here.id) ?? 0) + days);
    }
    const time = workflow
      .filter((s) => daysByStatus.has(s.id))
      .map((s) => ({ status: s, days: daysByStatus.get(s.id)! }));

    const returns = status.changes.filter(
      (change) =>
        change.at > startMs &&
        change.at <= endMs &&
        within(sprint.at(change.at)) &&
        isBackwardMove(workflow, change.from, change.to),
    ).length;

    const startedEarly =
      committed &&
      status.changes.some(
        (change) =>
          change.at < startMs &&
          UNDER_WAY.includes(resolveStatus(workflow, change.to).category) &&
          within(sprint.at(change.at)),
      ) &&
      resolveStatus(workflow, status.at(startMs)).category !== 'not-started';

    // Deprioritized within the scope - or, where nobody recorded when, as
    // things stand while it is still running. A mark made after it ended
    // is not part of what happened in it.
    const aside = setAside.get(item.id);
    const asideAt = aside ? markedAt(aside.sourceIds[0]) : undefined;
    const wasSetAside =
      aside !== undefined &&
      (asideAt !== undefined ? Date.parse(asideAt) <= endMs : state !== 'finished');

    const late = !committed && (entered !== undefined || createdLate);
    tickets.push({
      item,
      committed,
      ...(late
        ? {
            addedAt: entered ? entered.entry.at : created!.at,
            ...(entered
              ? {
                  addedEntryId: entered.entry.id,
                  ...(entered.entry.reason ? { reason: entered.entry.reason } : {}),
                }
              : {}),
          }
        : {}),
      ...(removed ? { removedAt: left!.entry.at } : {}),
      outcome,
      carriedOver: state === 'finished' && inAtEnd && outcome === 'open',
      startedEarly,
      ...(committed ? { pointsAtStart: pointsOf(points.at(cutoffMs)) } : {}),
      ...(inAtEnd ? { pointsAtEnd: pointsOf(points.at(endMs)) } : {}),
      time,
      returns,
      statusAtEnd,
      ...(wasSetAside
        ? {
            deprioritized: {
              label: deprioritizedLabel(aside),
              ...(asideAt ? { at: asideAt } : {}),
            },
          }
        : {}),
    });
  }

  const tally = (list: RetroTicket[], pointsOfTicket: (t: RetroTicket) => number): RetroCount => ({
    count: list.length,
    points: list.reduce((sum, ticket) => sum + pointsOfTicket(ticket), 0),
  });
  const endPoints = (t: RetroTicket) => t.pointsAtEnd ?? pointsOf(t.item.points);
  const committed = tickets.filter((t) => t.committed);
  const added = tickets.filter((t) => t.addedAt !== undefined);
  const removed = tickets.filter((t) => t.removedAt !== undefined);
  const stayed = tickets.filter((t) => t.removedAt === undefined);

  const reasonCounts = new Map<LateReason | undefined, number>();
  for (const ticket of added) {
    reasonCounts.set(ticket.reason, (reasonCounts.get(ticket.reason) ?? 0) + 1);
  }
  const reasons = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    // Most common first; "no reason given" last among equals.
    .sort(
      (a, b) =>
        b.count - a.count || Number(a.reason === undefined) - Number(b.reason === undefined),
    );

  const totals = new Map<string, number>();
  for (const ticket of tickets) {
    for (const entry of ticket.time) {
      totals.set(entry.status.id, (totals.get(entry.status.id) ?? 0) + entry.days);
    }
  }

  return {
    scope,
    state,
    hasHistory,
    tickets,
    committed: tally(committed, (t) => t.pointsAtStart ?? 0),
    added: tally(added, endPoints),
    removed: tally(removed, (t) => pointsOf(t.item.points)),
    done: tally(
      stayed.filter((t) => t.outcome === 'done'),
      endPoints,
    ),
    dropped: tally(
      stayed.filter((t) => t.outcome === 'dropped'),
      endPoints,
    ),
    carriedOver: tally(
      tickets.filter((t) => t.carriedOver),
      endPoints,
    ),
    deprioritized: tally(
      tickets.filter((t) => t.deprioritized !== undefined),
      (t) => t.pointsAtEnd ?? pointsOf(t.item.points),
    ),
    addedAndDone: tally(
      added.filter((t) => t.outcome === 'done' && t.removedAt === undefined),
      endPoints,
    ),
    startedEarly: tally(
      tickets.filter((t) => t.startedEarly),
      endPoints,
    ),
    pointsAtStart: committed.reduce((sum, t) => sum + (t.pointsAtStart ?? 0), 0),
    pointsAtEnd: stayed
      .filter((t) => t.outcome !== 'dropped')
      .reduce((sum, t) => sum + endPoints(t), 0),
    reestimated: committed.filter(
      (t) => t.pointsAtEnd !== undefined && t.pointsAtEnd !== t.pointsAtStart,
    ).length,
    reasons,
    timeByStatus: workflow
      .filter((s) => totals.has(s.id))
      .map((s) => ({ status: s, days: totals.get(s.id)! })),
    returns: tickets.reduce((sum, t) => sum + t.returns, 0),
  };
}

/** Days as they are shown: to the half day, since the cards are not moved
 * to the minute. "< 0.5" for anything shorter that still happened. */
export function formatRetroDays(days: number): string {
  if (days <= 0) return '0';
  if (days < 0.25) return '< 0.5';
  const rounded = Math.round(days * 2) / 2;
  return String(rounded);
}

/**
 * The sprint an addition made now would be late for: one that is running
 * and past its first day. Null for a sprint not yet begun, in its first
 * day, or over - adding to those is planning, or tidying up.
 */
export function lateAdditionSprint(
  programIncrements: readonly ProgramIncrement[],
  sprintId: string | undefined,
  now: number,
): RetroScope | null {
  if (!sprintId) return null;
  const scope = retroScopes(programIncrements).find(
    (candidate) => candidate.kind === 'sprint' && candidate.id === sprintId,
  );
  if (!scope) return null;
  const cutoff = startOfDay(scope.startDate) + DAY_MS;
  const close = startOfDay(scope.endDate) + DAY_MS;
  return now >= cutoff && now < close ? scope : null;
}

/** The entry that records an item's latest move into a sprint. */
export function latestSprintEntry(
  item: Pick<RequirementItem, 'history' | 'sprintId'>,
): ItemHistoryEntry | undefined {
  const entries = (item.history ?? []).filter((entry) => entry.field === 'sprint');
  const last = entries[entries.length - 1];
  return last && last.to === item.sprintId ? last : undefined;
}

export interface ItemStatusTime {
  /** Working days in each status in which work is under way, over the
   * item's whole recorded life, in workflow order. */
  time: RetroStatusTime[];
  /** Times it went backward through the workflow. */
  returns: number;
  /** When recording began for this item: its first entry. */
  since?: string;
}

/**
 * Where one item's time went, from its first recorded change to now (or to
 * when it was closed). Building time leaves out the assignee's time off.
 */
export function itemStatusTime(
  item: RequirementItem,
  team: TeamDocument,
  now: number,
): ItemStatusTime {
  const workflow = workflowOf(team.settings);
  const history = item.history ?? [];
  const changes = history
    .filter((entry) => entry.field === 'status')
    .map((entry) => ({ at: Date.parse(entry.at), entry }))
    .sort((a, b) => a.at - b.at);
  const member = item.assigneeId
    ? team.members.find((candidate) => candidate.id === item.assigneeId)
    : undefined;
  const days = new Map<string, number>();
  let returns = 0;
  changes.forEach((change, index) => {
    if (isBackwardMove(workflow, change.entry.from as string, change.entry.to as string)) returns++;
    const here = resolveStatus(workflow, change.entry.to as string | undefined);
    if (!UNDER_WAY.includes(here.category)) return;
    const until = index + 1 < changes.length ? changes[index + 1].at : now;
    const spent = workDaysBetween(
      change.at,
      until,
      team,
      here.category === 'in-progress' ? member : undefined,
    );
    if (spent > 0) days.set(here.id, (days.get(here.id) ?? 0) + spent);
  });
  return {
    time: workflow.filter((s) => days.has(s.id)).map((s) => ({ status: s, days: days.get(s.id)! })),
    returns,
    ...(history.length > 0 ? { since: history[0].at } : {}),
  };
}
