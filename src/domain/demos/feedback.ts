/**
 * Feedback left on a demo (pure).
 *
 * Anyone watching a demo can say something about the beat on screen. An
 * item records who said it and when, what they said, and where: the demo
 * and beat, by id, and what they were called at the time - so the item
 * still reads sensibly after the demo has been edited or the beat removed.
 *
 * Items arrive from outside (the store, a file, another browser), so they
 * are checked before they are used. The limits here are the store's
 * (store/src/v2/feedbackRoutes.ts).
 */
import type { DemoBeat } from './demoBeats.ts';

export const MAX_FEEDBACK_TEXT = 2000;
export const MAX_FEEDBACK_QUOTE = 500;
const MAX_ID = 200;
const MAX_LABEL = 200;
const MAX_NODES = 50;
const MAX_BEAT_INDEX = 100_000;

export type FeedbackStatus = 'open' | 'resolved';

/** What the beat was showing, for going back to it. */
export type FeedbackSubject =
  | { kind: 'scenario'; scenarioId: string; stepId: string; nodeIds: string[] }
  | { kind: 'code'; segmentId: string; stateId: string }
  | { kind: 'slide' | 'image'; segmentId: string };

/** Where feedback was raised. */
export interface FeedbackPlace {
  demoId: string;
  beatKey: string;
  beatIndex: number;
  /** What things were called when it was raised. */
  demoTitle: string;
  segmentTitle: string;
  beatTitle: string;
  subject: FeedbackSubject | null;
  /** The text on the beat that the feedback is about, when its author
   * selected some: a typo, a line of code. */
  quote?: string;
}

export interface FeedbackItem {
  id: string;
  text: string;
  /** `id` is the store's id for a signed-in person; absent in a session,
   * where a name is all anyone has. */
  author: { id?: string; name: string };
  /** ISO time. */
  createdAt: string;
  place: FeedbackPlace;
  status: FeedbackStatus;
  /** The requirement made from this item, if one was. */
  requirementId?: string;
}

/** What someone writes; the rest of an item is filled in where it is kept. */
export interface FeedbackDraft {
  text: string;
  place: FeedbackPlace;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
const label = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_LABEL) : '');

function parseSubject(raw: unknown): FeedbackSubject | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'scenario' && id(raw.scenarioId) && id(raw.stepId)) {
    const nodeIds = Array.isArray(raw.nodeIds) ? raw.nodeIds.filter(id).slice(0, MAX_NODES) : [];
    return { kind: 'scenario', scenarioId: raw.scenarioId, stepId: raw.stepId, nodeIds };
  }
  if (raw.kind === 'code' && id(raw.segmentId) && id(raw.stateId)) {
    return { kind: 'code', segmentId: raw.segmentId, stateId: raw.stateId };
  }
  if ((raw.kind === 'slide' || raw.kind === 'image') && id(raw.segmentId)) {
    return { kind: raw.kind, segmentId: raw.segmentId };
  }
  return null;
}

export function parseFeedbackPlace(raw: unknown): FeedbackPlace | null {
  if (!isRecord(raw) || !id(raw.demoId) || !id(raw.beatKey)) return null;
  const { beatIndex } = raw;
  if (
    typeof beatIndex !== 'number' ||
    !Number.isInteger(beatIndex) ||
    beatIndex < 0 ||
    beatIndex > MAX_BEAT_INDEX
  ) {
    return null;
  }
  const quote = cleanFeedbackQuote(raw.quote);
  return {
    demoId: raw.demoId,
    beatKey: raw.beatKey,
    beatIndex,
    demoTitle: label(raw.demoTitle),
    segmentTitle: label(raw.segmentTitle),
    beatTitle: label(raw.beatTitle),
    subject: parseSubject(raw.subject),
    ...(quote ? { quote } : {}),
  };
}

/** Selected text as it is kept with feedback: trimmed and cut to size. */
export function cleanFeedbackQuote(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, MAX_FEEDBACK_QUOTE).trimEnd() : '';
}

/** The text someone typed, as it is kept; null when there is nothing in it. */
export function cleanFeedbackText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().slice(0, MAX_FEEDBACK_TEXT);
  return text === '' ? null : text;
}

/** An item, or null when `raw` is not one. */
export function parseFeedbackItem(raw: unknown): FeedbackItem | null {
  if (!isRecord(raw) || !id(raw.id)) return null;
  const text = cleanFeedbackText(raw.text);
  const place = parseFeedbackPlace(raw.place);
  if (!text || !place || typeof raw.createdAt !== 'string' || !isRecord(raw.author)) return null;
  if (Number.isNaN(Date.parse(raw.createdAt))) return null;
  const name = label(raw.author.name).trim().slice(0, 80) || 'Someone';
  return {
    id: raw.id,
    text,
    author: id(raw.author.id) ? { id: raw.author.id, name } : { name },
    createdAt: raw.createdAt,
    place,
    status: raw.status === 'resolved' ? 'resolved' : 'open',
    ...(id(raw.requirementId) ? { requirementId: raw.requirementId } : {}),
  };
}

export function parseFeedbackItems(raw: unknown): FeedbackItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: FeedbackItem[] = [];
  for (const entry of raw) {
    const item = parseFeedbackItem(entry);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }
  return sortFeedback(items);
}

/** Oldest first, and the same order for everyone. */
export function sortFeedback(items: readonly FeedbackItem[]): FeedbackItem[] {
  return [...items].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/** Where a beat is, as feedback on it records; `quote` is the text on it
 * that the feedback is about, if some was selected. */
export function placeOfBeat(
  demo: { id: string; title: string },
  beat: DemoBeat,
  quote = '',
): FeedbackPlace {
  const quoted = cleanFeedbackQuote(quote);
  let subject: FeedbackSubject | null = null;
  if (beat.kind === 'scenario') {
    subject = {
      kind: 'scenario',
      scenarioId: beat.scenario.id,
      stepId: beat.step.id,
      nodeIds: beat.step.focusNodeIds.slice(0, MAX_NODES),
    };
  } else if (beat.kind === 'code') {
    subject = { kind: 'code', segmentId: beat.segment.id, stateId: beat.state.id };
  } else if (beat.kind === 'slide' || beat.kind === 'image') {
    subject = { kind: beat.kind, segmentId: beat.segment.id };
  }
  return {
    demoId: demo.id,
    beatKey: beat.key,
    beatIndex: beat.index,
    demoTitle: label(demo.title || 'Untitled demo'),
    segmentTitle: label(beat.segmentTitle),
    beatTitle: label(beat.title),
    subject,
    ...(quoted ? { quote: quoted } : {}),
  };
}

/** "Sign-in review › Login flow › Validate", without repeating a name. */
export function describePlace(place: FeedbackPlace): string {
  const parts = [place.demoTitle, place.segmentTitle, place.beatTitle].filter(Boolean);
  return parts.filter((part, i) => i === 0 || part !== parts[i - 1]).join(' › ');
}

/** The beat an item was raised on, in the demo as it is now: by key, and
 * -1 when that beat is gone (the place is not guessed at). */
export function beatOfFeedback(beats: readonly DemoBeat[], item: FeedbackItem): number {
  return beats.findIndex((beat) => beat.key === item.place.beatKey);
}

export const openCount = (items: readonly FeedbackItem[]): number =>
  items.filter((item) => item.status === 'open').length;

/**
 * The item type a requirement made from feedback gets: the built-in
 * Requirement type, else the document's own type with its prefix (a document
 * made elsewhere may name it differently), else the first there is.
 *
 * Never simply the first: the order of a document's types is the order they
 * were added in, and a Goal or a Risk can come before its requirement type.
 */
export function requirementTypeForFeedback<T extends { id: string; prefix: string }>(
  types: readonly T[],
): T | null {
  return (
    types.find((type) => type.id === 'requirement') ??
    types.find((type) => type.prefix.toUpperCase() === 'REQ') ??
    types[0] ??
    null
  );
}

/**
 * A requirement's title and body from an item: the first line as the title,
 * and the whole of what was said, with who said it and where.
 */
export function requirementFromFeedback(item: FeedbackItem): { title: string; body: string } {
  const firstLine = item.text.split('\n')[0].trim();
  const title = firstLine.length > 100 ? `${firstLine.slice(0, 99).trimEnd()}…` : firstLine;
  const about = item.place.quote ? `About “${item.place.quote}”:\n\n` : '';
  const body = `${about}${item.text}\n\nFrom feedback by ${item.author.name} on ${describePlace(item.place)}.`;
  return { title, body };
}
