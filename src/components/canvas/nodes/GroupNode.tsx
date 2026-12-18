import { type Node, type NodeProps, NodeResizer, useReactFlow } from '@xyflow/react';
import * as Icons from 'lucide-react';
import { getGroupType } from '../../../domain/canvas/groupRegistry';
import { EdgeHandles } from './EdgeHandles';
import type { ArchNodeData } from '../../../domain/canvas/types';
import { useCanvasContext } from '../CanvasContext';
import { recordNodeRender } from '../../../perf/instrumentation';
import { LinkedDocumentBadge } from './LinkedDocumentBadge';
import { InlineLabelEditor } from '../InlineLabelEditor';

type GroupNodeType = Node<ArchNodeData, 'group'>;

interface GroupNodeProps extends NodeProps<GroupNodeType> {
  onAdoptIntoGroup?: (
    groupId: string,
    nodeIds: string[],
    groupPosition?: { x: number; y: number },
  ) => void;
}

/**
 * A labeled boundary that other nodes can be dropped/dragged into (see
 * Canvas.tsx's onNodeDragStop + App.tsx's onReparentNode/onAdoptIntoGroup).
 * Resizing the boundary automatically adopts any nodes - including other
 * boundaries, which nest - that now fall fully within its new bounds.
 * Editing the label/description/tags goes through the same Inspector as
 * regular nodes - this component owns layout plus the per-kind visual
 * identity (icon/color/border style) looked up from groupRegistry.ts.
 *
 * The interior is deliberately click-through (pointer-events: none on the
 * main div) - only the border strips and the label chip are clickable, so
 * selecting/dragging the boundary itself requires clicking its edges or
 * title, the same way draw.io/Figma-style "frame" containers work. Without
 * this, the boundary's own (large, node-layer, therefore visually "on top
 * of" edges) div was intercepting clicks meant for edges passing through
 * it, and sometimes child nodes too, whenever a click missed a child's own
 * smaller hit-box but still landed within the boundary's much larger one.
 *
 * A group/boundary can also be connected to other nodes directly - e.g. an
 * edge from a "Kubernetes Cluster" boundary to a "Database" node,
 * representing the whole subsystem rather than one specific node inside
 * it. EdgeHandles is the same shared handle set TypedNode and
 * ShapeNode already use, kept as a sibling of the click-through div below
 * for the same reason NodeResizer is - pointer-events:none is inherited by
 * descendants, so a handle nested inside that div would inherit it too and
 * become undraggable; as a sibling it's unaffected regardless of the
 * interior's click-through state.
 */
export function GroupNode({
  id,
  data,
  selected,
  parentId,
  onAdoptIntoGroup: propOnAdoptIntoGroup,
}: GroupNodeProps) {
  recordNodeRender();
  const canvasContext = useCanvasContext();
  const onAdoptIntoGroup = propOnAdoptIntoGroup ?? canvasContext?.onAdoptIntoGroup;
  const { getIntersectingNodes, getInternalNode } = useReactFlow<Node<ArchNodeData>>();

  // Renaming in place: "Rename" in the right-click menu, or F2.
  const isRenaming = !canvasContext?.isPresenting && canvasContext?.editingLabelNodeId === id;

  const def = getGroupType(data.nodeType);
  const accent = data.color ?? def?.color ?? '#7C8598';
  // data.icon is a per-node override chosen in the Inspector; the group
  // type's own icon is the fallback. Same resolution order as TypedNode,
  // so a boundary behaves like every other node here.
  const iconName = data.icon ?? def?.icon;
  const IconComponent =
    (iconName && (Icons[iconName as keyof typeof Icons] as Icons.LucideIcon)) || Icons.SquareDashed;
  const borderStyle = def?.borderStyle ?? 'dashed';
  const borderColor = selected ? 'var(--accent)' : `${accent}99`;

  return (
    <>
      {/* Sibling, not nested inside the click-through div below - pointer-events
          is inherited by default, and NodeResizer's own handles need to stay
          fully interactive regardless of the group's interior being
          click-through. Same reasoning applies to EdgeHandles just
          below it. */}
      <NodeResizer
        isVisible={selected && !data.locked}
        minWidth={220}
        minHeight={140}
        lineClassName="node-resize-line"
        handleClassName="node-resize-handle"
        onResizeEnd={(_event, params) => {
          // params.x/y are relative to this boundary's parent when it is
          // nested; getIntersectingNodes works in canvas coordinates.
          const parentAbsolute = parentId
            ? getInternalNode(parentId)?.internals.positionAbsolute
            : undefined;
          const rect = {
            x: params.x + (parentAbsolute?.x ?? 0),
            y: params.y + (parentAbsolute?.y ?? 0),
            width: params.width,
            height: params.height,
          };
          // With partially=false this also returns anything that fully
          // encloses the rect (this boundary's own ancestors) - only what is
          // no larger than the rect sits inside it. onAdoptIntoGroup narrows
          // the rest down to what should become direct children.
          const rectArea = rect.width * rect.height;
          const contained = getIntersectingNodes(rect, false).filter(
            (n) =>
              n.id !== id &&
              n.parentId !== id &&
              (n.measured?.width ?? n.width ?? 0) * (n.measured?.height ?? n.height ?? 0) <=
                rectArea,
          );
          if (contained.length > 0) {
            onAdoptIntoGroup?.(
              id,
              contained.map((n) => n.id),
              { x: params.x, y: params.y },
            );
          }
        }}
      />
      <EdgeHandles />
      <div
        className={`group-node${selected ? ' is-selected' : ''}`}
        style={{
          borderStyle,
          borderWidth: borderStyle === 'double' ? 4 : 1.5,
          borderColor,
          background: selected ? 'rgba(91, 124, 250, 0.09)' : `${accent}0d`,
        }}
      >
        {/* Clickable border frame - 4 thin strips along the INNER side of
            each edge, each explicitly re-enabling pointer-events since the
            parent above turns them off. The outer side of the border belongs
            to EdgeHandles' grab strips (drag out a connection); see the
            .react-flow__node-group rule in App.css for the split. */}
        <div className="group-node__edge-hit group-node__edge-hit--top" />
        <div className="group-node__edge-hit group-node__edge-hit--right" />
        <div className="group-node__edge-hit group-node__edge-hit--bottom" />
        <div className="group-node__edge-hit group-node__edge-hit--left" />

        <div className="group-node__label" style={{ borderColor, color: accent }}>
          <IconComponent size={12} />
          {isRenaming ? (
            <InlineLabelEditor
              className="group-node__label-input"
              value={data.label}
              ariaLabel="Boundary label"
              onCommit={(label) => canvasContext?.onChangeTextNode(id, label)}
              onDone={() => canvasContext?.setEditingLabelNodeId(null)}
            />
          ) : (
            <span>{data.label}</span>
          )}
          <LinkedDocumentBadge value={data.linkedDocument} className="group-node__doc-link" />
        </div>
      </div>
    </>
  );
}
