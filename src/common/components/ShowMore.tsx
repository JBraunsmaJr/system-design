import { useEffect, useEffectEvent, useRef } from 'react';

/** How far ahead of the end the next batch is added, so that scrolling does
 * not run into it. */
const AHEAD = '600px';

/**
 * The end of a list that is drawn in batches (useBatches). Asks for the next
 * one when scrolled near, and is a button for when that does not happen. Has
 * to be directly in the element that scrolls.
 */
export function ShowMore({ left, onMore }: { left: number; onMore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const more = useEffectEvent(onMore);
  // Observed anew after every batch: one that does not fill the space leaves
  // this in view, which an observer says only once.
  useEffect(() => {
    const button = ref.current;
    if (!button || left <= 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more();
      },
      { root: button.parentElement, rootMargin: AHEAD },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [left]);
  if (left <= 0) return null;
  return (
    <button ref={ref} type="button" className="show-more" onClick={onMore}>
      Show more ({left.toLocaleString('en-US')} left)
    </button>
  );
}
