/**
 * Scrum mode: going through the team one person at a time, with their
 * tickets of the sprint that is running.
 *
 * The rules of it: whose turn is next, who is skipped, in what order, what
 * a ticket needs before it can move, and what changed on it since the last
 * scrum. What is saved - who has gone, the order, the team's notes - is in
 * the workspace (scrumStore.ts), so a refresh or another presenter picks up
 * where it was.
 *
 * Nothing here counts anything about a person beyond what their tickets
 * are waiting for right now: no timers, no totals over time.
 *
 * Pure: no React, no store.
 */
import {
  answersFor,
  mergeRequestIssues,
  type MergeRequestAnswers,
  NO_ANSWERS,
  type TicketIssue,
} from '../requirements/mergeRequests.ts';
import { getBlockingEdges, isItemWorkable } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { computeDeprioritized } from '../requirements/scope.ts';
import {
  isClosed,
  isOpen,
  resolveStatus,
  type Workflow,
  type WorkflowStatus,
  workflowOf,
} from '../requirements/workflow.ts';
import { type ProgramIncrement, sprintInfoById } from './programIncrements.ts';
import { startOfDay, workDaysBetween } from './retrospective.ts';
import { type PlanningSprint, planningSprints } from './sprintCandidates.ts';
import {
  formatISODate,
  getHolidaysInRange,
  getMemberPtoDeductionForDay,
  isWeekend,
  parseISODate,
} from './teamCapacity.ts';
import type { TeamDocument, TeamMember } from './teamTypes.ts';

export type ScrumMode = 'status' | 'stuck';

/** The stop after the last person. */
export const WRAP_UP = 'wrap-up';

/** One day's scrum, as it is saved. */
export interface ScrumRound {
  /** YYYY-MM-DD: there is one a day. */
  date: string;
  /** When someone first moved on from a person, as an ISO instant. */
  startedAt: string;
  /** Member ids, in the order they go. */
  order: string[];
  /** The members who have gone. */
  gone: string[];
  /** Whose turn it is: a member's id, or WRAP_UP. */
  current: string | null;
}

/** Something the team needs to do that belongs to no one ticket. */
export interface ScrumNote {
  id: string;
  text: string;
  createdAt: string;
  /** When it was checked off. */
  doneAt?: string;
}

// --- The order -----------------------------------------------------------------

const shuffled = <T>(list: readonly T[], random: () => number): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** Random numbers that are the same for the same seed. */
function seeded(seed: string): () => number {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The order of a scrum nobody has started: the team's, or a shuffle that is
 * the same for everyone who looks that day, so that looking saves nothing.
 */
export function startingOrder(
  members: readonly Pick<TeamMember, 'id'>[],
  shuffle: boolean,
  today: string,
): string[] {
  const ids = members.map((member) => member.id);
  return shuffle ? shuffled(ids, seeded(today)) : ids;
}

/** A saved order for the team as it is now: people who left it are gone from
 * it, and people who joined come last. */
export function orderForTeam(
  saved: readonly string[],
  members: readonly Pick<TeamMember, 'id'>[],
): string[] {
  const ids = members.map((member) => member.id);
  const kept = [...new Set(saved)].filter((id) => ids.includes(id));
  return [...kept, ...ids.filter((id) => !kept.includes(id))];
}

/**
 * The order once shuffling is turned on or off partway: the people who have
 * gone, then whose turn it is, stay where they are and only the rest move.
 */
export function reorderRemaining(
  order: readonly string[],
  settled: ReadonlySet<string>,
  members: readonly Pick<TeamMember, 'id'>[],
  shuffle: boolean,
  random: () => number = Math.random,
): string[] {
  const first = order.filter((id) => settled.has(id));
  const rest = members.map((member) => member.id).filter((id) => !settled.has(id));
  if (!shuffle || rest.length < 2) return [...first, ...rest];
  let next = shuffled(rest, random);
  // A shuffle that changed nothing looks like a switch that does nothing.
  if (next.join() === rest.join()) next = [...next.slice(1), next[0]];
  return [...first, ...next];
}

/**
 * Who goes after `current`: the next person in the order who has not gone
 * and is not skipped, looking past the end to anyone passed over earlier.
 * Null when that is nobody.
 */
export function nextPerson(
  order: readonly string[],
  current: string | null,
  gone: ReadonlySet<string>,
  isSkipped: (memberId: string) => boolean,
): string | null {
  const at = current === null ? -1 : order.indexOf(current);
  for (let step = 1; step <= order.length; step++) {
    const id = order[(at + step) % order.length];
    if (id !== current && !gone.has(id) && !isSkipped(id)) return id;
  }
  return null;
}

/** Who is before `current`, whether or not they have gone, passing over
 * people who are skipped. Null when nobody is. */
export function previousPerson(
  order: readonly string[],
  current: string,
  isSkipped: (memberId: string) => boolean,
): string | null {
  const at = current === WRAP_UP ? order.length : order.indexOf(current);
  for (let i = at - 1; i >= 0; i--) if (!isSkipped(order[i])) return order[i];
  return null;
}

// --- Days ----------------------------------------------------------------------

/** How much of a day someone has off: 0, 0.5 or 1. */
export const timeOffOn = (member: TeamMember, today: string): number =>
  getMemberPtoDeductionForDay(member.ptoSpans, parseISODate(today));

/** The last day before `today` that the team works. */
export function previousWorkingDay(today: string, team: TeamDocument): string {
  const day = parseISODate(today);
  const holidays = team.settings.excludeUsHolidays
    ? getHolidaysInRange(day - 31, day)
    : new Map<string, string>();
  const daysOff = new Set(
    team.settings.extraDaysOff.filter((extra) => !extra.isHalfDay).map((extra) => extra.date),
  );
  for (let d = day - 1; d > day - 31; d--) {
    const iso = formatISODate(d);
    if (!isWeekend(d) && !holidays.has(iso) && !daysOff.has(iso)) return iso;
  }
  return formatISODate(day - 1);
}

/** What "since the last scrum" is counted from: when the one before today's
 * started or, before there was one, the last working day. */
export function lastScrumAt(
  rounds: readonly ScrumRound[],
  today: string,
  team: TeamDocument,
): number {
  const last = rounds
    .filter((round) => round.date < today)
    .reduce<ScrumRound | null>((a, b) => (a && a.date > b.date ? a : b), null);
  const at = last ? Date.parse(last.startedAt) : Number.NaN;
  return Number.isNaN(at) ? startOfDay(previousWorkingDay(today, team)) : at;
}

// --- Tickets -------------------------------------------------------------------

export interface ScrumTicket {
  item: RequirementItem;
  status: WorkflowStatus;
  /** What it needs before it can move, worst first. None once it is closed. */
  issues: TicketIssue[];
  /** What happened to it since the last scrum: "In Progress → In Review". */
  changes: string[];
  /** Working days it has been in its status. Null when that is not known. */
  daysInStatus: number | null;
  /** The name of the earlier sprint it was not finished in. */
  leftOverFrom?: string;
  deprioritized: boolean;
}

export interface ScrumBoard {
  /** The sprints running today: one, as a rule. */
  sprints: PlanningSprint[];
  /** The next sprint, when none is running. Its tickets are the ones shown. */
  upcoming: PlanningSprint | null;
  /** Each member's tickets, in the order the workspace has them. */
  byMember: ReadonlyMap<string, ScrumTicket[]>;
  /** Unfinished tickets assigned to nobody on the team. */
  unassigned: ScrumTicket[];
}

const EMPTY: ScrumTicket[] = [];
export const ticketsOf = (board: ScrumBoard, memberId: string): ScrumTicket[] =>
  board.byMember.get(memberId) ?? EMPTY;

export const stuckTickets = (tickets: readonly ScrumTicket[]): ScrumTicket[] => {
  const isStopped = (ticket: ScrumTicket) => ticket.issues.some((issue) => issue.tone === 'stop');
  const stuck = tickets.filter((ticket) => ticket.issues.length > 0);
  return [...stuck.filter(isStopped), ...stuck.filter((ticket) => !isStopped(ticket))];
};

/** What changed on an item after `since`, as short tags. Several moves are
 * one, from where it was to where it is. */
export function changesSince(
  item: RequirementItem,
  since: number,
  workflow: Workflow,
  sprintIds: ReadonlySet<string>,
): string[] {
  const recent = (item.history ?? []).filter((entry) => Date.parse(entry.at) > since);
  if (recent.length === 0) return [];
  const changes: string[] = [];
  const inSprint = item.sprintId !== undefined && sprintIds.has(item.sprintId);
  const sprintMoves = recent.filter((entry) => entry.field === 'sprint');
  const created = recent.some((entry) => entry.field === 'created');
  const cameFrom = sprintMoves[0]?.from;
  const wasInSprint =
    !created &&
    (sprintMoves.length === 0 || (typeof cameFrom === 'string' && sprintIds.has(cameFrom)));
  if (inSprint && !wasInSprint) changes.push('Added to the sprint');
  const moves = recent.filter((entry) => entry.field === 'status');
  if (moves.length > 0 && moves[0].from !== undefined) {
    const from = resolveStatus(workflow, String(moves[0].from));
    const to = resolveStatus(workflow, item.status);
    if (from.id !== to.id) changes.push(`${from.label} → ${to.label}`);
  }
  return changes;
}

/** Working days an item has been in the status it is in. */
export function daysInStatus(
  item: RequirementItem,
  team: TeamDocument,
  now: number,
): number | null {
  const history = item.history ?? [];
  const moves = history.filter((entry) => entry.field === 'status');
  const entry = moves[moves.length - 1] ?? history.find((e) => e.field === 'created');
  return entry ? workDaysBetween(Date.parse(entry.at), now, team) : null;
}

/** "In Review for 4 days". */
export function timeInStatus(ticket: Pick<ScrumTicket, 'status' | 'daysInStatus'>): string {
  const { status, daysInStatus: days } = ticket;
  if (days === null) return status.label;
  const whole = Math.round(days);
  if (whole < 1) return `${status.label} for less than a day`;
  return `${status.label} for ${whole} ${whole === 1 ? 'day' : 'days'}`;
}

export interface ScrumSources {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team: TeamDocument;
  today: string;
  /** Now, and when the last scrum was, as times. */
  now: number;
  since: number;
  mergeRequests?: MergeRequestAnswers;
}

export function computeScrumBoard(sources: ScrumSources): ScrumBoard {
  const { requirements, programIncrements, team, today, now, since } = sources;
  const answers = sources.mergeRequests ?? NO_ANSWERS;
  const workflow = workflowOf(team.settings);
  const planned = planningSprints(programIncrements, today);
  const running = planned.filter((sprint) => sprint.startDate <= today);
  const upcoming = running.length === 0 ? (planned[0] ?? null) : null;
  const sprintIds = new Set((upcoming ? [upcoming] : running).map((sprint) => sprint.id));
  const sprintInfo = sprintInfoById(programIncrements);
  const setAside = computeDeprioritized(requirements, workflow);

  const itemById = new Map(requirements.items.map((item) => [item.id, item]));
  const blockersOf = new Map<string, string[]>();
  for (const edge of getBlockingEdges(requirements.relationships, requirements.relationshipTypes)) {
    const blocker = itemById.get(edge.blockerId);
    if (!blocker || !isItemWorkable(requirements, blocker) || isClosed(workflow, blocker)) continue;
    blockersOf.set(edge.blockedId, [...(blockersOf.get(edge.blockedId) ?? []), blocker.id]);
  }

  const issuesOf = (item: RequirementItem, leftOverFrom: string | undefined): TicketIssue[] => {
    const blockers = [...new Set(blockersOf.get(item.id) ?? [])];
    const found: TicketIssue[] = [];
    if (blockers.length > 0) {
      const label = `Blocked by ${blockers.slice(0, 3).join(', ')}${blockers.length > 3 ? ` and ${blockers.length - 3} more` : ''}`;
      found.push({ kind: 'blocked', tone: 'stop', label, count: 1 });
    }
    const statuses = answersFor(item.links, answers).flatMap(({ answer }) => answer.status ?? []);
    for (const status of statuses) found.push(...mergeRequestIssues(status));
    // While another one is open the work is still going on.
    if (
      statuses.some((status) => status.state === 'merged') &&
      statuses.every((status) => status.state !== 'opened')
    ) {
      found.push({
        kind: 'merged',
        tone: 'wait',
        label: 'Merged, but the ticket is still open',
        count: 1,
      });
    }
    if (leftOverFrom !== undefined) {
      const label = `Left over from ${leftOverFrom}`;
      found.push({ kind: 'left-over', tone: 'wait', label, count: 1 });
    }
    return [
      ...found.filter((issue) => issue.tone === 'stop'),
      ...found.filter((issue) => issue.tone === 'wait'),
    ];
  };

  const memberIds = new Set(team.members.map((member) => member.id));
  const byMember = new Map<string, ScrumTicket[]>();
  const unassigned: ScrumTicket[] = [];
  for (const item of requirements.items) {
    if (!item.sprintId || !isItemWorkable(requirements, item)) continue;
    const open = isOpen(workflow, item);
    const deprioritized = setAside.has(item.id);
    let leftOverFrom: string | undefined;
    if (!sprintIds.has(item.sprintId)) {
      const sprint = sprintInfo.get(item.sprintId);
      if (!sprint || sprint.endDate >= today || !open || deprioritized) continue;
      leftOverFrom = sprint.sprint.name || 'an earlier sprint';
    }
    const ticket: ScrumTicket = {
      item,
      status: resolveStatus(workflow, item.status),
      issues: open && !deprioritized ? issuesOf(item, leftOverFrom) : [],
      changes: changesSince(item, since, workflow, sprintIds),
      daysInStatus: daysInStatus(item, team, now),
      ...(leftOverFrom !== undefined ? { leftOverFrom } : {}),
      deprioritized,
    };
    if (item.assigneeId && memberIds.has(item.assigneeId)) {
      const list = byMember.get(item.assigneeId);
      if (list) list.push(ticket);
      else byMember.set(item.assigneeId, [ticket]);
    } else if (open && !deprioritized) {
      unassigned.push(ticket);
    }
  }
  return { sprints: running, upcoming, byMember, unassigned };
}

/** What someone's tickets are waiting for, added up: "Unresolved threads: 5". */
export function issueTotals(
  tickets: readonly ScrumTicket[],
): { kind: TicketIssue['kind']; tone: TicketIssue['tone']; label: string; count: number }[] {
  const counts = new Map<TicketIssue['kind'], number>();
  for (const { issues } of tickets) {
    for (const { kind, count } of issues) counts.set(kind, (counts.get(kind) ?? 0) + count);
  }
  return ISSUE_TOTALS.flatMap((total) => {
    const count = counts.get(total.kind);
    return count ? [{ ...total, count }] : [];
  });
}

const ISSUE_TOTALS: readonly Omit<TicketIssue, 'count'>[] = [
  { kind: 'blocked', tone: 'stop', label: 'Blocked' },
  { kind: 'pipeline', tone: 'stop', label: 'Pipelines failed' },
  { kind: 'conflicts', tone: 'stop', label: 'Merge conflicts' },
  { kind: 'changes', tone: 'wait', label: 'Changes requested' },
  { kind: 'threads', tone: 'wait', label: 'Unresolved threads' },
  { kind: 'approvals', tone: 'wait', label: 'Approval needed' },
  { kind: 'merged', tone: 'wait', label: 'Merged but still open' },
  { kind: 'left-over', tone: 'wait', label: 'Left over' },
];

// --- Notes ---------------------------------------------------------------------

/** The notes nobody has checked off, newest first. They carry over from one
 * scrum to the next until someone does. */
export const openNotes = (notes: readonly ScrumNote[]): ScrumNote[] =>
  notes.filter((note) => !note.doneAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** The checked-off notes by the day they were written, the latest day first. */
export function earlierNotes(
  notes: readonly ScrumNote[],
  dayOf: (iso: string) => string,
): { day: string; notes: ScrumNote[] }[] {
  const days = new Map<string, ScrumNote[]>();
  for (const note of [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (!note.doneAt) continue;
    const day = dayOf(note.createdAt);
    days.set(day, [...(days.get(day) ?? []), note]);
  }
  return [...days].map(([day, list]) => ({ day, notes: list }));
}

/** Notes as a Markdown checklist, for a chat or a page. */
export const notesAsMarkdown = (notes: readonly ScrumNote[]): string =>
  notes
    .map((note) => `- [${note.doneAt ? 'x' : ' '}] ${note.text.trim().replace(/\s*\n\s*/g, ' ')}`)
    .join('\n');
