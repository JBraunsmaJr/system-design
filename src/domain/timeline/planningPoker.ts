/**
 * Planning poker: a team estimating work items together (pure).
 *
 * Everyone picks a number of points for the item on the table without
 * seeing anyone else's; the votes are shown together; the team talks about
 * the spread and settles on a number, which becomes the item's points.
 *
 * The session itself is kept by the store, which is what keeps the votes
 * hidden until the reveal (store/src/v2/pokerRoutes.ts). This module is
 * what the editor makes of the store's replies.
 */
import { isOpen, type Workflow } from '../requirements/workflow';
import { getBlockingEdges, isItemWorkable } from '../requirements/requirementsRegistry';
import { buildEpicTree, flattenEpicTreeMatches } from '../requirements/requirementsHierarchy';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import type { ProgramIncrement } from './programIncrements';

/** A number of points, or "?" for "I can't say". */
export type PokerVote = number | '?';

/** The cards. The same numbers the points picker offers everywhere else. */
export const POKER_POINTS: readonly number[] = [0.5, 1, 2, 3, 5, 8, 13, 21];
export const POKER_DECK: readonly PokerVote[] = [...POKER_POINTS, '?'];

export interface PokerPerson {
  userId: string;
  name: string;
  /** The person using this browser. */
  me: boolean;
  /** Hosts the session: the one who may reveal and call another round. */
  host: boolean;
  voted: boolean;
  /** Null until the round is revealed, except for one's own vote. */
  value: PokerVote | null;
}

export interface PokerState {
  /** Whether there is a session at all. */
  live: boolean;
  /** The item on the table, or null between items. */
  itemId: string | null;
  round: number;
  revealed: boolean;
  /** The number the team settled on for this item. */
  decided: number | null;
  people: PokerPerson[];
  /** Whether this person is in the session. */
  joined: boolean;
  /** Whether this person hosts it. */
  hosting: boolean;
  /** The queue the team is going through (see estimationScopes), if any. */
  scopeId: string | null;
}

export const NO_SESSION: PokerState = {
  live: false,
  itemId: null,
  round: 0,
  revealed: false,
  decided: null,
  people: [],
  joined: false,
  hosting: false,
  scopeId: null,
};

const isVote = (value: unknown): value is PokerVote =>
  value === '?' || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

/** What the store sent, or null when it is not a session this code
 * understands: an older or newer store is not trusted to mean the same. */
export function parsePoker(value: unknown): PokerState | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.live !== 'boolean' || !Array.isArray(raw.people)) return null;
  if (!raw.live) return NO_SESSION;
  const people: PokerPerson[] = [];
  for (const entry of raw.people as Record<string, unknown>[]) {
    if (!entry || typeof entry.userId !== 'string') return null;
    people.push({
      userId: entry.userId,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name : 'Someone',
      me: entry.me === true,
      host: entry.host === true,
      voted: entry.voted === true,
      value: isVote(entry.value) ? entry.value : null,
    });
  }
  return {
    live: true,
    itemId: typeof raw.itemId === 'string' && raw.itemId ? raw.itemId : null,
    round: typeof raw.round === 'number' ? raw.round : 0,
    revealed: raw.revealed === true,
    decided: typeof raw.decided === 'number' ? raw.decided : null,
    people,
    joined: raw.joined === true,
    hosting: raw.hosting === true,
    scopeId: typeof raw.scopeId === 'string' && raw.scopeId ? raw.scopeId : null,
  };
}

export const samePoker = (a: PokerState | null, b: PokerState | null): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** This person's own vote in the current round. */
export const myVote = (state: PokerState): PokerVote | null =>
  state.people.find((person) => person.me)?.value ?? null;

export interface VoteSummary {
  /** How many voted at all, "?" included. */
  voted: number;
  /** How many of those said "?". */
  unsure: number;
  /** The numbers voted, lowest first. */
  numbers: number[];
  low: number | null;
  high: number | null;
  /** To one decimal place. */
  average: number | null;
  /** Everyone who gave a number gave the same one, and at least two did. */
  isConsensus: boolean;
  /**
   * The number to offer first. The one everyone chose; else the one most
   * people chose; else the card nearest the average, the higher one on a
   * tie - an estimate that is too low costs more than one that is too high.
   */
  suggestion: number | null;
}

export function summarizeVotes(people: readonly PokerPerson[]): VoteSummary {
  const votes = people.filter((person) => person.voted && person.value !== null);
  const numbers = votes
    .map((person) => person.value)
    .filter((value): value is number => typeof value === 'number')
    .sort((a, b) => a - b);
  const unsure = votes.length - numbers.length;
  if (numbers.length === 0) {
    return {
      voted: votes.length,
      unsure,
      numbers,
      low: null,
      high: null,
      average: null,
      isConsensus: false,
      suggestion: null,
    };
  }
  const low = numbers[0];
  const high = numbers[numbers.length - 1];
  const mean = numbers.reduce((sum, n) => sum + n, 0) / numbers.length;

  const counts = new Map<number, number>();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  const most = Math.max(...counts.values());
  const leaders = [...counts].filter(([, count]) => count === most).map(([n]) => n);

  let suggestion: number;
  if (leaders.length === 1 && most > 1) {
    suggestion = leaders[0];
  } else {
    suggestion = POKER_POINTS[0];
    for (const card of POKER_POINTS) {
      if (Math.abs(card - mean) <= Math.abs(suggestion - mean)) suggestion = card;
    }
  }
  return {
    voted: votes.length,
    unsure,
    numbers,
    low,
    high,
    average: Math.round(mean * 10) / 10,
    isConsensus: low === high && numbers.length > 1 && unsure === 0,
    suggestion,
  };
}

/** Whether everyone in the session has voted (and somebody is in it). */
export const everyoneVoted = (people: readonly PokerPerson[]): boolean =>
  people.length > 0 && people.every((person) => person.voted);

const hasPoints = (item: RequirementItem) => item.points !== undefined && !isNaN(item.points);

/** Whether an item still needs an estimate: open work with no points. */
export const needsEstimate = (item: RequirementItem, workflow: Workflow): boolean =>
  isOpen(workflow, item) && !hasPoints(item);

/**
 * A set of work to go through in one sitting: one program increment, what
 * is not scheduled yet, or all of it. The id is what the session carries,
 * so that everyone in it arrives at the same queue from their own copy of
 * the document.
 */
export interface EstimationScope {
  id: string;
  label: string;
}

export const ALL_WORK_SCOPE = 'all';
export const BACKLOG_SCOPE = 'backlog';
const PI_SCOPE_PREFIX = 'pi:';
export const programIncrementScope = (piId: string) => `${PI_SCOPE_PREFIX}${piId}`;

export function estimationScopes(
  programIncrements: readonly ProgramIncrement[],
): EstimationScope[] {
  return [
    ...programIncrements.map((pi) => ({
      id: programIncrementScope(pi.id),
      label: pi.name || 'Untitled PI',
    })),
    { id: BACKLOG_SCOPE, label: 'Backlog (not in a sprint)' },
    { id: ALL_WORK_SCOPE, label: 'All open work' },
  ];
}

/**
 * The order to estimate in: each epic's work together, epics in the
 * document's order and work under no epic last - so the team stays in one
 * subject at a time - and, as far as that allows, an item after whatever
 * blocks it, since what something depends on is easier to size first.
 *
 * `items` is any subset of the document's; the result is the same items.
 */
export function estimationOrder(
  doc: RequirementsDocument,
  items: readonly RequirementItem[],
): RequirementItem[] {
  const wanted = new Set(items.map((item) => item.id));
  // Depth-first through the epics, then everything outside them: the order
  // the Requirements view draws them in.
  const byEpic = flattenEpicTreeMatches(buildEpicTree(doc)).filter((item) => wanted.has(item.id));

  const blockers = new Map<string, Set<string>>();
  for (const edge of getBlockingEdges(doc.relationships, doc.relationshipTypes)) {
    if (!wanted.has(edge.blockerId) || !wanted.has(edge.blockedId)) continue;
    if (edge.blockerId === edge.blockedId) continue;
    const of = blockers.get(edge.blockedId) ?? new Set<string>();
    of.add(edge.blockerId);
    blockers.set(edge.blockedId, of);
  }

  // In that order, but with whatever blocks an item pulled in ahead of it
  // (and what blocks that, first). Blockers that go round in a circle are
  // cut where the circle closes: a bad link must not hide work.
  const byId = new Map(byEpic.map((item) => [item.id, item]));
  const placed = new Set<string>();
  const ordered: RequirementItem[] = [];
  const place = (item: RequirementItem, above: ReadonlySet<string>) => {
    if (placed.has(item.id) || above.has(item.id)) return;
    const path = new Set(above).add(item.id);
    for (const blocker of byEpic) {
      if (blockers.get(item.id)?.has(blocker.id)) place(byId.get(blocker.id)!, path);
    }
    placed.add(item.id);
    ordered.push(item);
  };
  for (const item of byEpic) place(item, new Set());
  return ordered;
}

/**
 * The open work in a scope, in the order to estimate it. An unknown scope
 * (a program increment since deleted) is all open work.
 */
export function itemsInScope(
  doc: RequirementsDocument,
  programIncrements: readonly ProgramIncrement[],
  scopeId: string,
  workflow: Workflow,
): RequirementItem[] {
  let open = doc.items.filter((item) => isItemWorkable(doc, item) && isOpen(workflow, item));
  if (scopeId === BACKLOG_SCOPE) {
    open = open.filter((item) => !item.sprintId);
  } else if (scopeId.startsWith(PI_SCOPE_PREFIX)) {
    const pi = programIncrements.find(
      (candidate) => programIncrementScope(candidate.id) === scopeId,
    );
    if (pi) {
      const sprintIds = new Set(pi.sprints.map((sprint) => sprint.id));
      open = open.filter((item) => item.sprintId !== undefined && sprintIds.has(item.sprintId));
    }
  }
  return estimationOrder(doc, open);
}

export interface EstimationQueue {
  /** The item before the one on the table, estimated or not: stepping back
   * is how a number just agreed gets a second look. */
  previous: RequirementItem | null;
  /** The next item after it that still needs an estimate. */
  next: RequirementItem | null;
  /** How many still need an estimate, the one on the table included. */
  remaining: number;
}

/** Stepping through a scope's work one item at a time. */
export function estimationQueue(
  ordered: readonly RequirementItem[],
  currentId: string | null,
  workflow: Workflow,
): EstimationQueue {
  const waiting = (item: RequirementItem) => needsEstimate(item, workflow);
  // With nothing on the table, or something from outside this scope,
  // "next" is where the queue starts.
  const index = currentId === null ? -1 : ordered.findIndex((item) => item.id === currentId);
  return {
    previous: index > 0 ? ordered[index - 1] : null,
    next: ordered.slice(index + 1).find(waiting) ?? null,
    remaining: ordered.filter(waiting).length,
  };
}
