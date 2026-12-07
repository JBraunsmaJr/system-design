import { useEffect, useState } from 'react';
import { easeInOut } from '../../../domain/demos/codeMorph';

export const BEAT_TRANSITION_MS = 700;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Eased progress from 0 to 1, restarted whenever `key` changes.
 *
 * The stage draws from this number alone, so the same drawing code serves
 * the live presentation (this clock) and a frame-by-frame export (a number
 * supplied by the exporter).
 *
 * `enabled` false - no transition to show - or a viewer who asked for
 * reduced motion reports 1 at once.
 */
export function useTransitionProgress(
  key: string,
  enabled: boolean,
  durationMs = BEAT_TRANSITION_MS,
): number {
  const animate = enabled && !prefersReducedMotion();
  // Written only by the clock below, and tagged with the run it belongs to.
  const [tick, setTick] = useState({ key, progress: 0 });

  useEffect(() => {
    if (!animate) return;
    let frame = 0;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / durationMs);
      setTick({ key, progress: easeInOut(t) });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [key, animate, durationMs]);

  if (!animate) return 1;
  // Until this run's clock has ticked, the stored progress is the previous
  // run's: report the start, so a new state is never drawn finished for a
  // frame before its transition begins.
  return tick.key === key ? tick.progress : 0;
}
