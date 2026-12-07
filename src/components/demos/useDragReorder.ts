import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

/** How far the pointer travels before a press becomes a drag, in pixels. */
const DRAG_THRESHOLD = 5;
/** Within this of the list's scrolling edge, a drag scrolls it. */
const SCROLL_EDGE = 28;
const SCROLL_STEP = 12;

export interface DragReorderOptions {
  count: number;
  disabled?: boolean;
  /** Moves the item at `from` so that it ends up at index `to`. */
  onMove: (from: number, to: number) => void;
}

/** Where the dragged item will land if it is let go now. */
export interface DropTarget {
  /** The item being dragged. */
  from: number;
  /** The gap it is over: 0 is before the first item, `count` after the last. */
  slot: number;
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let el = element.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return el;
  }
  return null;
}

/**
 * Reordering a vertical list by dragging its items.
 *
 * Built on pointer events rather than the browser's drag and drop, so it
 * works the same with a mouse, a pen and a finger, the item stays a plain
 * button (a press that does not travel is still a click), and the list can
 * show exactly where the item will land.
 *
 * With the keyboard, Alt+Up and Alt+Down move the focused item.
 *
 * Spread `itemProps(index)` on each item and put `listRef` on the element
 * whose children are the items' rows, in order.
 */
export function useDragReorder({ count, disabled = false, onMove }: DragReorderOptions) {
  const listRef = useRef<HTMLOListElement>(null);
  const press = useRef<{ index: number; y: number; pointerId: number } | null>(null);
  // A drag ends with a click on the item it started on: that click is not a
  // request to open the item.
  const swallowClick = useRef(false);
  const [target, setTarget] = useState<DropTarget | null>(null);

  const cancel = () => {
    press.current = null;
    setTarget(null);
  };

  // Escape abandons a drag, wherever the focus is.
  const dragging = target !== null;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      press.current = null;
      // The button is still down: letting go must not open the item.
      swallowClick.current = true;
      setTarget(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dragging]);

  /** The gap the pointer is over: how many rows have their middle above it. */
  const slotAt = (clientY: number): number => {
    const rows = listRef.current ? [...listRef.current.children] : [];
    let slot = 0;
    for (const row of rows) {
      const box = row.getBoundingClientRect();
      if (clientY > box.top + box.height / 2) slot++;
    }
    return Math.min(count, slot);
  };

  const itemProps = (index: number) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0 || count < 2) return;
      press.current = { index, y: event.clientY, pointerId: event.pointerId };
      swallowClick.current = false;
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = press.current;
      if (!start || start.pointerId !== event.pointerId) return;
      if (!target) {
        if (Math.abs(event.clientY - start.y) < DRAG_THRESHOLD) return;
        // From here on the moves come to this item wherever the pointer is.
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      const scroller = listRef.current && scrollParent(listRef.current);
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        if (event.clientY < box.top + SCROLL_EDGE) scroller.scrollTop -= SCROLL_STEP;
        else if (event.clientY > box.bottom - SCROLL_EDGE) scroller.scrollTop += SCROLL_STEP;
      }
      const slot = slotAt(event.clientY);
      if (!target || target.slot !== slot) setTarget({ from: start.index, slot });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const start = press.current;
      if (!start || start.pointerId !== event.pointerId) return;
      press.current = null;
      if (!target) return;
      swallowClick.current = true;
      setTarget(null);
      // Dropping into the gap on either side of itself leaves it in place.
      const to = target.slot > target.from ? target.slot - 1 : target.slot;
      if (to !== target.from) onMove(target.from, to);
    },
    onPointerCancel: cancel,
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (disabled || !event.altKey || event.ctrlKey || event.metaKey) return;
      const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : -1;
      if (to < 0 || to >= count) return;
      event.preventDefault();
      onMove(index, to);
    },
  });

  /** Classes for the row at `index`, to show the drag and where it lands. */
  const rowState = (index: number): string => {
    if (!target) return '';
    const moves = target.slot !== target.from && target.slot !== target.from + 1;
    return [
      index === target.from ? ' is-dragging' : '',
      moves && target.slot === index ? ' is-drop-before' : '',
      moves && target.slot === count && index === count - 1 ? ' is-drop-after' : '',
    ].join('');
  };

  return { listRef, itemProps, rowState, dragging };
}
