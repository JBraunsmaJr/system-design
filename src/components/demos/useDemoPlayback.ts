import { useCallback, useMemo, useState } from 'react';
import { codeStateBefore, type DemoBeat, planBeatBefore } from '../../domain/demos/demoBeats';
import { useTransitionProgress } from './stage/useTransitionProgress';

interface Position {
  /** The beat on screen, by key, so it stays put while the demo is edited
   * around it. */
  key: string | null;
  /** Where that beat was, for when it is deleted: its neighbor is shown,
   * one of the same segment while that has any. */
  index: number;
  segmentId: string | null;
  /** The beat before this move, for transitions that depend on it. */
  fromKey: string | null;
}

/** The position after moving to the beat at `target`, clamped to the demo. */
function movedTo(current: Position, beats: readonly DemoBeat[], target: number): Position {
  if (beats.length === 0) return current;
  const next = Math.min(Math.max(target, 0), beats.length - 1);
  const { key, segmentId } = beats[next];
  if (current.key === key) return current;
  return { key, index: next, segmentId, fromKey: current.key };
}

/**
 * Which beat of a demo is showing, and how far through its transition.
 * Shared by the editor's preview and the presenter.
 *
 * `followIndex` is the beat someone else is on, when following them: the
 * demo moves there whenever it changes, and when following starts. Null
 * leaves the demo where it is.
 */
export function useDemoPlayback(
  beats: readonly DemoBeat[],
  startIndex = 0,
  followIndex: number | null = null,
) {
  const [position, setPosition] = useState<Position>(() => ({
    key: beats[startIndex]?.key ?? null,
    index: startIndex,
    segmentId: beats[startIndex]?.segmentId ?? null,
    fromKey: null,
  }));
  const [followed, setFollowed] = useState<number | null>(null);
  if (followed !== followIndex) {
    setFollowed(followIndex);
    if (followIndex !== null) setPosition((current) => movedTo(current, beats, followIndex));
  }

  const index = useMemo(() => {
    if (beats.length === 0) return -1;
    const found = position.key === null ? -1 : beats.findIndex((b) => b.key === position.key);
    if (found !== -1) return found;
    // A timeline with fewer pages, or a snippet with fewer states: still in
    // the segment that is being worked on.
    const first = beats.findIndex((b) => b.segmentId === position.segmentId);
    const last = beats.findLastIndex((b) => b.segmentId === position.segmentId);
    return Math.min(Math.max(position.index, first, 0), last === -1 ? beats.length - 1 : last);
  }, [beats, position]);
  const beat = index === -1 ? null : beats[index];

  const fromIndex = useMemo(
    () => (position.fromKey === null ? -1 : beats.findIndex((b) => b.key === position.fromKey)),
    [beats, position.fromKey],
  );
  const codeBefore =
    index === -1 ? null : codeStateBefore(beats, fromIndex === -1 ? null : fromIndex, index);
  const planBefore =
    index === -1 ? null : planBeatBefore(beats, fromIndex === -1 ? null : fromIndex, index);
  // Keyed on both ends of the move: going forward and coming back to the
  // same state are different transitions.
  const progress = useTransitionProgress(
    `${position.fromKey ?? ''}>${beat?.key ?? ''}`,
    codeBefore !== null || planBefore !== null,
  );

  const goTo = useCallback(
    (target: number) => setPosition((current) => movedTo(current, beats, target)),
    [beats],
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  return { index, beat, codeBefore, planBefore, progress, goTo, next, prev };
}
