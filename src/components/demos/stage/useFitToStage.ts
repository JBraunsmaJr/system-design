import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** Sizes tried in turn, as shares of the full one. Smaller than the last
 * cannot be read across a room: what still does not fit is cut off. */
const SCALES = [1, 0.94, 0.88, 0.82, 0.76, 0.7];

/** Set on content that is cut off at the smallest size, for an export to see. */
export const CUT_OFF_ATTRIBUTE = 'data-cut-off';

/** Whether anything marked `data-fit` reaches past the content box. */
function isCutOff(root: HTMLElement): boolean {
  const style = getComputedStyle(root);
  const box = root.getBoundingClientRect();
  const top = box.top + parseFloat(style.paddingTop) - 1;
  const bottom = box.bottom - parseFloat(style.paddingBottom) + 1;
  return [...root.querySelectorAll<HTMLElement>('[data-fit]')].some((part) => {
    const at = part.getBoundingClientRect();
    return at.top < top || at.bottom > bottom || part.scrollWidth > part.clientWidth + 1;
  });
}

/**
 * Makes text a little smaller when there is more than fits on the slide:
 * `--fit` on the element is what its font sizes are multiplied by. Says
 * through `onFit` whether that was enough.
 */
export function useFitToStage(
  ref: RefObject<HTMLElement | null>,
  /** What is shown: measured again when it changes. */
  content: unknown,
  onFit?: (fits: boolean) => void,
): void {
  const report = useRef(onFit);
  useEffect(() => {
    report.current = onFit;
  });

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let said: boolean | null = null;
    let gone = false;
    const fit = () => {
      if (gone) return;
      let cutOff = true;
      for (const scale of SCALES) {
        root.style.setProperty('--fit', String(scale));
        cutOff = isCutOff(root);
        if (!cutOff) break;
      }
      root.toggleAttribute(CUT_OFF_ATTRIBUTE, cutOff);
      if (said === !cutOff) return;
      said = !cutOff;
      // After this render: whoever is told keeps it in its state.
      queueMicrotask(() => {
        if (!gone) report.current?.(!cutOff);
      });
    };
    fit();
    // The stage was resized, an image in the text arrived, or its font did.
    const sizes = new ResizeObserver(fit);
    sizes.observe(root);
    root.addEventListener('load', fit, true);
    void document.fonts?.ready.then(fit);
    return () => {
      gone = true;
      sizes.disconnect();
      root.removeEventListener('load', fit, true);
    };
  }, [ref, content]);
}
