import { useCallback, useMemo, useState } from 'react';
import { codeStateBefore, type DemoBeat } from '../../domain/demos/demoBeats';
import { useTransitionProgress } from './stage/useTransitionProgress';

interface Position {
  /** The beat on screen, by key, so it stays put while the demo is edited
   * around it. */
  key: string | null;
  /** Where that beat was, for when it is deleted: its neighbor is shown. */
  index: number;
  /** The beat before this move, for transitions that depend on it. */
  fromKey: string | null;
}

/**
 * Which beat of a demo is showing, and how far through its transition.
 * Shared by the editor's preview and the presenter.
 */
export function useDemoPlayback(beats: readonly DemoBeat[], startIndex = 0) {
  const [position, setPosition] = useState<Position>(() => ({
    key: beats[startIndex]?.key ?? null,
    index: startIndex,
    fromKey: null,
  }));

  const index = useMemo(() => {
    if (beats.length === 0) return -1;
    const found = position.key === null ? -1 : beats.findIndex((b) => b.key === position.key);
    return found !== -1 ? found : Math.min(Math.max(position.index, 0), beats.length - 1);
  }, [beats, position]);
  const beat = index === -1 ? null : beats[index];

  const fromIndex = useMemo(
    () => (position.fromKey === null ? -1 : beats.findIndex((b) => b.key === position.fromKey)),
    [beats, position.fromKey],
  );
  const codeBefore =
    index === -1 ? null : codeStateBefore(beats, fromIndex === -1 ? null : fromIndex, index);
  // Keyed on both ends of the move: going forward and coming back to the
  // same state are different transitions.
  const progress = useTransitionProgress(
    `${position.fromKey ?? ''}>${beat?.key ?? ''}`,
    codeBefore !== null,
  );

  const goTo = useCallback(
    (target: number) => {
      if (beats.length === 0) return;
      const next = Math.min(Math.max(target, 0), beats.length - 1);
      setPosition((current) => {
        const key = beats[next].key;
        if (current.key === key) return current;
        return { key, index: next, fromKey: current.key };
      });
    },
    [beats],
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  return { index, beat, codeBefore, progress, goTo, next, prev };
}
