import { useCallback, useEffect, useRef, useState } from 'react';
import type { Node, Edge } from '@xyflow/react';
import type { ArchNodeData, ArchEdgeData } from '../../domain/canvas/types';
import {
  hasDocumentation,
  extractNodeDocumentation,
  extractEdgeDocumentation,
  DEFAULT_HOVER_DELAY,
  DEFAULT_LEAVE_DELAY,
  type DiagramDocumentation,
} from '../../domain/canvas/diagramDocumentation';

export interface ActiveTarget {
  type: 'node' | 'edge';
  id: string;
  anchor: { x: number; y: number };
}

export interface UseDiagramHoverDocumentationOptions {
  nodes: Node<ArchNodeData>[];
  edges: Edge<ArchEdgeData>[];
  hoverDelay?: number;
  leaveDelay?: number;
  disabled?: boolean;
}

/** Whether a click came from a finger or pen rather than a mouse. Browsers
 * dispatch click as a PointerEvent; where one doesn't, it reads as a mouse. */
export function isTouchClick(event: Pick<React.MouseEvent, 'nativeEvent'>): boolean {
  const pointerType = (event.nativeEvent as Partial<PointerEvent> | undefined)?.pointerType;
  return pointerType === 'touch' || pointerType === 'pen';
}

export function useDiagramHoverDocumentation({
  nodes,
  edges,
  hoverDelay = DEFAULT_HOVER_DELAY,
  leaveDelay = DEFAULT_LEAVE_DELAY,
  disabled = false,
}: UseDiagramHoverDocumentationOptions) {
  const [activeTarget, setActiveTarget] = useState<ActiveTarget | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTargetRef = useRef<ActiveTarget | null>(null);

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    pendingTargetRef.current = null;
  }, []);

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const closeDocumentation = useCallback(() => {
    clearHoverTimer();
    clearLeaveTimer();
    setIsOpen(false);
    setActiveTarget(null);
  }, [clearHoverTimer, clearLeaveTimer]);

  // Close documentation and clear timers when disabled (e.g. presentation starts)
  useEffect(() => {
    if (disabled) {
      // Closing also cancels the hover and leave timers, so this is cleanup
      // of something outside React, not state derived from a prop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      closeDocumentation();
    }
  }, [disabled, closeDocumentation]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      clearHoverTimer();
      clearLeaveTimer();
    };
  }, [clearHoverTimer, clearLeaveTimer]);

  /*
   * A press starts a click or a drag, not a hover. A popup left open, or
   * one whose timer was still running, would cover what is being dragged
   * and catch the next press on it. Listens in the capture phase because
   * drag handles stop the event from bubbling. A press inside the popup is
   * someone selecting its text.
   */
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.doc-popup')) return;
      closeDocumentation();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [closeDocumentation]);

  // Live updates (FR-015): Re-evaluate documentation when nodes/edges change
  let currentDoc: DiagramDocumentation | null = null;
  let currentTitle: string | undefined;
  let currentSubtitle: string | undefined;

  if (activeTarget) {
    if (activeTarget.type === 'node') {
      const node = nodes.find((n) => n.id === activeTarget.id);
      if (node) {
        const extracted = extractNodeDocumentation(node);
        if (hasDocumentation(extracted.documentation)) {
          currentDoc = extracted.documentation;
          currentTitle = extracted.title;
          currentSubtitle = extracted.subtitle;
        }
      }
    } else if (activeTarget.type === 'edge') {
      const edge = edges.find((e) => e.id === activeTarget.id);
      if (edge) {
        const extracted = extractEdgeDocumentation(edge);
        if (hasDocumentation(extracted.documentation)) {
          currentDoc = extracted.documentation;
          currentTitle = extracted.title;
          currentSubtitle = extracted.subtitle;
        }
      }
    }
  }

  // If active target no longer has documentation, hide popup
  useEffect(() => {
    if (isOpen && activeTarget && !currentDoc) {
      // The target's documentation was removed while its popup was open (an
      // edit, possibly a collaborator's): close the popup that describes it.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsOpen(false);
      setActiveTarget(null);
    }
  }, [isOpen, activeTarget, currentDoc]);

  // Mouse handlers for Nodes
  const handleNodeMouseEnter = useCallback(
    (event: React.MouseEvent, node: Node<ArchNodeData>) => {
      // With a button held, the pointer is dragging something across this.
      if (disabled || event.buttons) return;
      clearLeaveTimer();
      const extracted = extractNodeDocumentation(node);
      if (!hasDocumentation(extracted.documentation)) {
        if (isOpen) closeDocumentation();
        return;
      }

      const anchor = { x: event.clientX, y: event.clientY };

      if (isOpen && activeTarget?.id !== node.id) {
        // If popup is already open from another element, switch smoothly
        setActiveTarget({ type: 'node', id: node.id, anchor });
        setIsOpen(true);
      } else {
        clearHoverTimer();
        const pending: ActiveTarget = { type: 'node', id: node.id, anchor };
        pendingTargetRef.current = pending;
        hoverTimerRef.current = setTimeout(() => {
          setActiveTarget(pendingTargetRef.current || pending);
          setIsOpen(true);
        }, hoverDelay);
      }
    },
    [
      disabled,
      isOpen,
      activeTarget?.id,
      hoverDelay,
      clearLeaveTimer,
      clearHoverTimer,
      closeDocumentation,
    ],
  );

  const handleNodeMouseMove = useCallback(
    (event: React.MouseEvent, node: Node<ArchNodeData>) => {
      if (disabled) return;
      const anchor = { x: event.clientX, y: event.clientY };
      if (pendingTargetRef.current && pendingTargetRef.current.id === node.id) {
        pendingTargetRef.current.anchor = anchor;
      }
      if (isOpen && activeTarget?.id === node.id) {
        setActiveTarget((prev) => (prev ? { ...prev, anchor } : null));
      }
    },
    [disabled, isOpen, activeTarget?.id],
  );

  const handleNodeMouseLeave = useCallback(
    (_event: React.MouseEvent, _node: Node<ArchNodeData>) => {
      if (disabled) return;
      clearHoverTimer();
      if (isOpen) {
        clearLeaveTimer();
        leaveTimerRef.current = setTimeout(() => {
          closeDocumentation();
        }, leaveDelay);
      }
    },
    [disabled, isOpen, leaveDelay, clearHoverTimer, clearLeaveTimer, closeDocumentation],
  );

  // Mouse handlers for Edges
  const handleEdgeMouseEnter = useCallback(
    (event: React.MouseEvent, edge: Edge<ArchEdgeData>) => {
      // With a button held, the pointer is dragging something across this.
      if (disabled || event.buttons) return;
      clearLeaveTimer();
      const extracted = extractEdgeDocumentation(edge);
      if (!hasDocumentation(extracted.documentation)) {
        if (isOpen) closeDocumentation();
        return;
      }

      const anchor = { x: event.clientX, y: event.clientY };

      if (isOpen && activeTarget?.id !== edge.id) {
        setActiveTarget({ type: 'edge', id: edge.id, anchor });
        setIsOpen(true);
      } else {
        clearHoverTimer();
        const pending: ActiveTarget = { type: 'edge', id: edge.id, anchor };
        pendingTargetRef.current = pending;
        hoverTimerRef.current = setTimeout(() => {
          setActiveTarget(pendingTargetRef.current || pending);
          setIsOpen(true);
        }, hoverDelay);
      }
    },
    [
      disabled,
      isOpen,
      activeTarget?.id,
      hoverDelay,
      clearLeaveTimer,
      clearHoverTimer,
      closeDocumentation,
    ],
  );

  const handleEdgeMouseMove = useCallback(
    (event: React.MouseEvent, edge: Edge<ArchEdgeData>) => {
      if (disabled) return;
      const anchor = { x: event.clientX, y: event.clientY };
      if (pendingTargetRef.current && pendingTargetRef.current.id === edge.id) {
        pendingTargetRef.current.anchor = anchor;
      }
      if (isOpen && activeTarget?.id === edge.id) {
        setActiveTarget((prev) => (prev ? { ...prev, anchor } : null));
      }
    },
    [disabled, isOpen, activeTarget?.id],
  );

  const handleEdgeMouseLeave = useCallback(
    (_event: React.MouseEvent, _edge: Edge<ArchEdgeData>) => {
      if (disabled) return;
      clearHoverTimer();
      if (isOpen) {
        clearLeaveTimer();
        leaveTimerRef.current = setTimeout(() => {
          closeDocumentation();
        }, leaveDelay);
      }
    },
    [disabled, isOpen, leaveDelay, clearHoverTimer, clearLeaveTimer, closeDocumentation],
  );

  /*
   * A tap is the only way to ask for the popup on a touch screen (FR-013),
   * so a tap opens it. A mouse click is something else: it selects the
   * element, which puts the same description, properties and tags in the
   * Inspector. Opening the popup as well showed everything twice and
   * covered the neighboring nodes, so a mouse click closes it instead. It
   * comes back the next time the pointer enters the element.
   */
  const handleClick = useCallback(
    (
      event: React.MouseEvent,
      type: 'node' | 'edge',
      id: string,
      documentation: DiagramDocumentation,
    ) => {
      if (disabled) return;
      clearHoverTimer();
      clearLeaveTimer();
      if (isTouchClick(event) && hasDocumentation(documentation)) {
        setActiveTarget({ type, id, anchor: { x: event.clientX, y: event.clientY } });
        setIsOpen(true);
      } else if (isOpen) {
        closeDocumentation();
      }
    },
    [disabled, isOpen, clearHoverTimer, clearLeaveTimer, closeDocumentation],
  );

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node<ArchNodeData>) =>
      handleClick(event, 'node', node.id, extractNodeDocumentation(node).documentation),
    [handleClick],
  );

  const handleEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge<ArchEdgeData>) =>
      handleClick(event, 'edge', edge.id, extractEdgeDocumentation(edge).documentation),
    [handleClick],
  );

  // Keyboard accessibility helper (FR-012)
  const showDocumentationForElement = useCallback(
    (type: 'node' | 'edge', id: string, anchor: { x: number; y: number }) => {
      if (disabled) return;
      const item =
        type === 'node' ? nodes.find((n) => n.id === id) : edges.find((e) => e.id === id);
      if (!item) return;

      const extracted =
        type === 'node'
          ? extractNodeDocumentation(item as Node<ArchNodeData>)
          : extractEdgeDocumentation(item as Edge<ArchEdgeData>);

      if (hasDocumentation(extracted.documentation)) {
        clearHoverTimer();
        clearLeaveTimer();
        setActiveTarget({ type, id, anchor });
        setIsOpen(true);
      }
    },
    [disabled, nodes, edges, clearHoverTimer, clearLeaveTimer],
  );

  // Popup hover persistence (FR-011)
  const handlePopupMouseEnter = useCallback(() => {
    clearLeaveTimer();
  }, [clearLeaveTimer]);

  const handlePopupMouseLeave = useCallback(() => {
    clearLeaveTimer();
    leaveTimerRef.current = setTimeout(() => {
      closeDocumentation();
    }, leaveDelay);
  }, [leaveDelay, clearLeaveTimer, closeDocumentation]);

  return {
    isOpen: isOpen && currentDoc !== null,
    documentation: currentDoc ?? {},
    title: currentTitle,
    subtitle: currentSubtitle,
    anchor: activeTarget?.anchor ?? null,
    closeDocumentation,
    showDocumentationForElement,
    handleNodeMouseEnter,
    handleNodeMouseMove,
    handleNodeMouseLeave,
    handleEdgeMouseEnter,
    handleEdgeMouseMove,
    handleEdgeMouseLeave,
    handleNodeClick,
    handleEdgeClick,
    handlePopupMouseEnter,
    handlePopupMouseLeave,
  };
}
