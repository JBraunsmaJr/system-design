import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from 'react';

const KEY_PREFIX = 'system-design-editor:demos:';
const KEY_STEP = 24;
/** The stage is never dragged narrower than this. */
const MIN_STAGE_WIDTH = 360;

export interface ResizableSidebarOptions {
  /** Names the stored width: a person's choice, kept in this browser. */
  name: string;
  defaultWidth: number;
  min: number;
  max: number;
  /** Which side of the sidebar its handle is on. */
  handleOn: 'left' | 'right';
  /** The most of the view the sidebar may take, 0 to 1, so the stage is
   * never squeezed out. */
  maxShare: number;
  label: string;
}

function load(name: string, fallback: number, min: number, max: number): number {
  try {
    const stored = Number(localStorage.getItem(KEY_PREFIX + name));
    return Number.isFinite(stored) && stored > 0 ? Math.min(max, Math.max(min, stored)) : fallback;
  } catch {
    return fallback;
  }
}

function save(name: string, width: number): void {
  try {
    localStorage.setItem(KEY_PREFIX + name, String(Math.round(width)));
  } catch {
    // Storage is unavailable or full: the width lasts until reload.
  }
}

/**
 * A sidebar whose width is dragged by a handle on its edge. The handle is a
 * separator a keyboard can use too: arrow keys move it, Home and End go to
 * the limits, and a double-click (or Enter) puts it back.
 */
export function useResizableSidebar({
  name,
  defaultWidth,
  min,
  max,
  handleOn,
  maxShare,
  label,
}: ResizableSidebarOptions) {
  const [width, setWidth] = useState(() => load(name, defaultWidth, min, max));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; width: number; limit: number } | null>(null);
  const grows = handleOn === 'right' ? 1 : -1;

  /**
   * The widest the sidebar may be right now: its own limit, a share of the
   * view, and whatever leaves the stage MIN_STAGE_WIDTH beside the other
   * sidebar.
   */
  const limitIn = useCallback(
    (handle: HTMLElement) => {
      const view = handle.parentElement;
      if (!view) return max;
      const own = handleOn === 'right' ? handle.previousElementSibling : handle.nextElementSibling;
      let others = 0;
      for (const child of view.children) {
        if (child !== own && child.tagName !== 'MAIN') others += child.clientWidth;
      }
      const room = view.clientWidth - others - MIN_STAGE_WIDTH;
      return Math.max(min, Math.min(max, view.clientWidth * maxShare, room));
    },
    [min, max, maxShare, handleOn],
  );

  const set = useCallback(
    (next: number, limit: number) => {
      const clamped = Math.round(Math.min(limit, Math.max(min, next)));
      setWidth(clamped);
      return clamped;
    },
    [min],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    // From the width on screen: the stored one may be more than the view allows.
    const limit = limitIn(handle);
    drag.current = { x: event.clientX, width: Math.min(width, limit), limit };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    set(start.width + (event.clientX - start.x) * grows, start.limit);
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    setDragging(false);
    save(name, set(start.width + (event.clientX - start.x) * grows, start.limit));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const limit = limitIn(event.currentTarget);
    const current = Math.min(width, limit);
    let next: number;
    if (event.key === 'ArrowLeft') next = current - KEY_STEP * grows;
    else if (event.key === 'ArrowRight') next = current + KEY_STEP * grows;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = limit;
    else if (event.key === 'Enter') next = defaultWidth;
    else return;
    event.preventDefault();
    save(name, set(next, limit));
  };

  return {
    width,
    dragging,
    handleProps: {
      role: 'separator' as const,
      'aria-orientation': 'vertical' as const,
      'aria-label': label,
      'aria-valuenow': width,
      'aria-valuemin': min,
      'aria-valuemax': max,
      tabIndex: 0,
      title: 'Drag to resize. Double-click to reset.',
      className: `demos-resizer${dragging ? ' is-dragging' : ''}`,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onKeyDown,
      onDoubleClick: () => save(name, set(defaultWidth, max)),
    },
  };
}
