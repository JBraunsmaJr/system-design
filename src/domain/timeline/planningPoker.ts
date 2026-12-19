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
import { isItemWorkable } from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';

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
}

export const NO_SESSION: PokerState = {
  live: false,
  itemId: null,
  round: 0,
  revealed: false,
  decided: null,
  people: [],
  joined: false,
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

/**
 * The items a team could estimate, the ones with no points yet first: they
 * are why the session was called. Done items are left out. Otherwise in the
 * document's order.
 */
export function itemsToEstimate(doc: RequirementsDocument): RequirementItem[] {
  const workable = doc.items.filter((item) => isItemWorkable(doc, item) && item.status !== 'done');
  const hasPoints = (item: RequirementItem) => item.points !== undefined && !isNaN(item.points);
  return [...workable.filter((item) => !hasPoints(item)), ...workable.filter(hasPoints)];
}
