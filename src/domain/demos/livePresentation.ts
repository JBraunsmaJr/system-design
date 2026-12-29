/**
 * Where a presenter is in a demo, as it is sent to the people following
 * (pure).
 *
 * A position names a demo and a beat. It carries none of the demo's
 * content: a follower shows the beat from their own copy of the document.
 * It arrives from outside - the store, or another browser in a session - so
 * it is checked before it is used.
 */
import type { DemoBeat } from './demoBeats.ts';

export interface LivePosition {
  demoId: string;
  /** The beat's key, which survives the demo being edited around it. */
  beatKey: string;
  /** The beat's place in the demo, for when the key is not found: the
   * follower's copy may be a moment behind the presenter's. */
  beatIndex: number;
}

/** A presentation in progress, as a follower sees it: a demo's, or with a
 * position of another kind a scrum's (scrumLive.ts). */
export interface LiveState<P = LivePosition> {
  position: P;
  presenterName: string;
  /** This browser's own presentation. */
  mine: boolean;
}

/** The store's limits (store/src/v2/presentationRoutes.ts). */
const MAX_ID_LENGTH = 200;
const MAX_BEAT_INDEX = 100_000;

const boundedId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

/** A position, or null when `value` is not one. */
export function parseLivePosition(value: unknown): LivePosition | null {
  if (!value || typeof value !== 'object') return null;
  const { demoId, beatKey, beatIndex } = value as Record<string, unknown>;
  if (!boundedId(demoId) || !boundedId(beatKey)) return null;
  if (
    typeof beatIndex !== 'number' ||
    !Number.isInteger(beatIndex) ||
    beatIndex < 0 ||
    beatIndex > MAX_BEAT_INDEX
  ) {
    return null;
  }
  return { demoId, beatKey, beatIndex };
}

/** A name safe to show: someone else chose it. */
export function presenterNameOf(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().slice(0, 80) : '';
  return name || 'Someone';
}

export function positionOfBeat(demoId: string, beat: DemoBeat): LivePosition {
  return { demoId, beatKey: beat.key, beatIndex: beat.index };
}

/**
 * The beat a position points at in this copy of the demo: the one with its
 * key, else the one at its place, else the last. -1 when there are none.
 */
export function beatIndexOf(beats: readonly DemoBeat[], position: LivePosition): number {
  if (beats.length === 0) return -1;
  const found = beats.findIndex((beat) => beat.key === position.beatKey);
  return found !== -1 ? found : Math.min(position.beatIndex, beats.length - 1);
}

export const samePosition = (a: LivePosition | null, b: LivePosition | null): boolean =>
  a === b ||
  (!!a && !!b && a.demoId === b.demoId && a.beatKey === b.beatKey && a.beatIndex === b.beatIndex);

/**
 * What a browser in a session says about its own presentation, in its
 * presence. `since` is when it started, by its own clock: when two people
 * present at once the later one is followed, and the earlier one stops.
 */
export interface PresenceBroadcast extends LivePosition {
  since: number;
}

export function parsePresenceBroadcast(value: unknown): PresenceBroadcast | null {
  const position = parseLivePosition(value);
  const since = (value as { since?: unknown } | null)?.since;
  if (!position || typeof since !== 'number' || !Number.isFinite(since)) return null;
  return { ...position, since };
}

/**
 * Whom to follow among the people in a session who say they are presenting:
 * the one who started last, and of two who started together the one with
 * the higher connection id, so everyone picks the same person.
 */
export function latestBroadcast<T extends { clientId: number; presenting: PresenceBroadcast }>(
  candidates: readonly T[],
): T | null {
  let best: T | null = null;
  for (const candidate of candidates) {
    if (
      !best ||
      candidate.presenting.since > best.presenting.since ||
      (candidate.presenting.since === best.presenting.since && candidate.clientId > best.clientId)
    ) {
      best = candidate;
    }
  }
  return best;
}
