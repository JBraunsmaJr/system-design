import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

/**
 * Whether the Inspector is showing, including the "peek" that the canvas's
 * "Edit details" command gives someone who keeps it closed.
 *
 * People close the Inspector to see more of the diagram. "Edit details"
 * must not undo that choice: it opens the panel on what was right-clicked,
 * puts the caret in it, and closes it again as soon as they go back to
 * anything else - a press on the canvas or a toolbar, focus moving out, or
 * Escape. The panel's own toggle while peeking keeps it open instead.
 *
 * Someone who has the Inspector open already just gets the selection and
 * the caret; nothing closes afterwards.
 *
 * Performance contract (see src/app/README.md): runs inside App's render and
 * adds no component. Destructure the result; `onEditDetails` is stable.
 */
export function useInspectorPeek({
  setSelectedNodeIds,
  setSelectedEdgeIds,
}: {
  setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
  setSelectedEdgeIds: Dispatch<SetStateAction<string[]>>;
}) {
  const [isInspectorCollapsed, setIsInspectorCollapsed] = useState(false);
  const [isPeeking, setIsPeeking] = useState(false);
  /** Bumped by each "Edit details", so asking twice focuses twice. */
  const [focusRequest, setFocusRequest] = useState(0);
  /** The wrapper the Inspector is rendered in. */
  const inspectorPanelRef = useRef<HTMLDivElement>(null);

  const isInspectorPeeking = isInspectorCollapsed && isPeeking;
  const isInspectorShown = !isInspectorCollapsed || isPeeking;

  const onEditDetails = useCallback(
    (nodeIds: string[], edgeIds: string[]) => {
      setSelectedNodeIds(nodeIds);
      setSelectedEdgeIds(edgeIds);
      setIsPeeking(true);
      setFocusRequest((n) => n + 1);
    },
    [setSelectedNodeIds, setSelectedEdgeIds],
  );

  /** The panel's own toggle. While peeking it means "keep this open". */
  const onToggleInspector = useCallback(() => {
    if (isInspectorPeeking) setIsInspectorCollapsed(false);
    else setIsInspectorCollapsed((collapsed) => !collapsed);
    setIsPeeking(false);
  }, [isInspectorPeeking]);

  // The caret goes to the field marked for it (the description, or an
  // edge's label), or failing that the panel's first field. A frame later,
  // so the Inspector has rendered for the new selection.
  useEffect(() => {
    if (focusRequest === 0) return;
    const frame = requestAnimationFrame(() => {
      const panel = inspectorPanelRef.current;
      const field =
        panel?.querySelector<HTMLElement>('[data-inspector-focus]') ??
        panel?.querySelector<HTMLElement>('input, textarea, select');
      field?.focus();
      // At the end of what is already there, ready to add to it.
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        try {
          field.setSelectionRange(field.value.length, field.value.length);
        } catch {
          // Not a text field (a color or checkbox input): focus is enough.
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  useEffect(() => {
    if (!isInspectorPeeking) return;
    // "Elsewhere" is the app itself outside the panel. Anything portaled to
    // <body> - the Inspector's own pickers, the right-click menu that
    // started this - is not: choosing a color must not close the panel
    // under the picker.
    const isElsewhere = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (inspectorPanelRef.current?.contains(target)) return false;
      const root = document.getElementById('root');
      return root ? root.contains(target) : true;
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = () => {
      // After the press has moved focus, so a field that keeps what was
      // typed when it loses focus (tags) still gets to.
      if (timer === null) timer = setTimeout(() => setIsPeeking(false), 0);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (isElsewhere(event.target)) end();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (isElsewhere(event.target)) end();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') end();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isInspectorPeeking]);

  return {
    isInspectorCollapsed,
    isInspectorPeeking,
    isInspectorShown,
    inspectorPanelRef,
    onEditDetails,
    onToggleInspector,
  };
}
