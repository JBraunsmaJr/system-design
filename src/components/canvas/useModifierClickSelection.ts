import { useCallback, type MouseEvent as ReactMouseEvent } from 'react';
import { useStoreApi } from '@xyflow/react';

/**
 * Shift, Ctrl or Cmd + click adds to the selection (or takes the clicked
 * thing out of it), every time.
 *
 * React Flow decides this from a flag it keeps by listening for key presses,
 * which it updates a render after the key goes down and loses altogether
 * when the key was pressed while something else had the keyboard. So a
 * modifier-click could replace the selection instead of adding to it. And
 * Shift was never one of its keys: with Shift held it starts a selection box,
 * even on top of a node.
 *
 * This reads the modifiers from the click itself, before React Flow sees it.
 * Put the returned handler on an ancestor of <ReactFlow> as both
 * onPointerDownCapture and onClickCapture.
 */
export function useModifierClickSelection() {
  const store = useStoreApi();
  return useCallback(
    (event: ReactMouseEvent) => {
      if (event.button !== 0) return;
      const adding = event.shiftKey || event.ctrlKey || event.metaKey;
      if (store.getState().multiSelectionActive !== adding) {
        store.setState({ multiSelectionActive: adding });
      }
      if (event.type !== 'pointerdown' || !event.shiftKey) return;
      // Shift on a node or edge is a click on it, not the start of a
      // selection box. React Flow leaves a press alone when it lands inside
      // a `nokey` element, so the target is one for the length of this event.
      // Shift-dragging on empty canvas still draws a box.
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest('.react-flow__node, .react-flow__edge');
      if (!element || element.classList.contains('nokey')) return;
      element.classList.add('nokey');
      window.setTimeout(() => element.classList.remove('nokey'), 0);
    },
    [store],
  );
}
