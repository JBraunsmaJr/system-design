import { type Node, type NodeProps } from '@xyflow/react';
import { Maximize2, Unplug } from 'lucide-react';
import { CATEGORY_LABELS, getNodeType } from '../../../domain/canvas/nodeRegistry';
import { EdgeHandles } from './EdgeHandles';
import { IconRenderer } from '../IconRenderer';
import type { ArchNodeData } from '../../../domain/canvas/types';
import { useCanvasContext } from '../CanvasContext';
import { recordNodeRender } from '../../../perf/instrumentation';
import { LinkedDocumentBadge } from './LinkedDocumentBadge';
import { InlineLabelEditor } from '../InlineLabelEditor';

type TypedNodeType = Node<ArchNodeData, 'typed'>;

interface TypedNodeProps extends NodeProps<TypedNodeType> {
  onDrillInto?: (nodeId: string) => void;
}

const VISIBLE_PROPERTY_CHIPS = 2;

export function TypedNode({ id, data, selected, onDrillInto: propOnDrillInto }: TypedNodeProps) {
  recordNodeRender();
  const canvasContext = useCanvasContext();
  const onDrillInto = canvasContext?.isPresenting
    ? undefined
    : (propOnDrillInto ?? canvasContext?.onDrillInto);
  // Renaming in place: "Rename" in the right-click menu, or F2.
  const isRenaming = !canvasContext?.isPresenting && canvasContext?.editingLabelNodeId === id;
  const def = getNodeType(data.nodeType);
  const rawIcon = data.icon === 'none' ? undefined : (data.icon ?? def?.icon);
  const iconName = rawIcon && rawIcon.trim() !== '' ? rawIcon : undefined;
  const accent = data.color ?? def?.color ?? '#98A2B3';
  const hasSubDiagram = data.hasSubDiagram ?? false;
  // Connections at this level that nothing inside the sub-diagram is wired
  // to - the levels have drifted apart (domain/canvas/boundaryPorts.ts).
  const unwired = data.unwiredPortCount ?? 0;
  // The "Custom" type's category label and its own type label are both
  // literally "Custom", so the usual "Category · Type" subtitle would read
  // as "Custom · Custom" - show the description there instead, since that's
  // the more useful thing a fully generic node actually has to say about
  // itself.
  const isCustom = data.nodeType === 'custom';

  const properties = Object.entries(data.properties).filter(([key]) => key.trim() !== '');
  const visibleProperties = properties.slice(0, VISIBLE_PROPERTY_CHIPS);
  const hiddenCount = properties.length - visibleProperties.length;

  return (
    <div
      className={`typed-node${selected ? ' is-selected' : ''}${isRenaming ? ' is-renaming' : ''}`}
      // Drawn large over the node when the canvas is zoomed out to its
      // overview level - see levelOfDetail.ts and nodes.css.
      data-label={data.label}
      style={{ borderLeftColor: accent }}
    >
      <EdgeHandles />

      <div className="typed-node__body">
        {iconName && (
          <div className="typed-node__icon" style={{ background: `${accent}1a`, color: accent }}>
            <IconRenderer icon={iconName} size={16} />
          </div>
        )}
        <div className="typed-node__text">
          {isRenaming ? (
            <InlineLabelEditor
              className="typed-node__label typed-node__label--editing"
              value={data.label}
              ariaLabel="Node label"
              onCommit={(label) => canvasContext?.onChangeTextNode(id, label)}
              onDone={() => canvasContext?.setEditingLabelNodeId(null)}
            />
          ) : (
            <div className="typed-node__label">{data.label}</div>
          )}
          {isCustom ? (
            data.description && <div className="typed-node__description">{data.description}</div>
          ) : (
            <div className="typed-node__type">
              {def ? `${CATEGORY_LABELS[def.category]} · ${def.label}` : data.nodeType}
            </div>
          )}
        </div>
      </div>

      {properties.length > 0 && (
        <div className="typed-node__chips">
          {visibleProperties.map(([key, value]) => (
            <span className="prop-chip" key={key} title={`${key}: ${value}`}>
              <span className="prop-chip__key">{key}:</span>
              <span className="prop-chip__val">{value}</span>
            </span>
          ))}
          {hiddenCount > 0 && (
            <span className="prop-chip prop-chip--more">
              +{hiddenCount}
              <div className="prop-chip__tooltip nodrag">
                {properties.map(([key, value]) => (
                  <div key={key} className="prop-chip__tooltip-row">
                    <strong>{key}:</strong> {value}
                  </div>
                ))}
              </div>
            </span>
          )}
        </div>
      )}

      <LinkedDocumentBadge value={data.linkedDocument} className="typed-node__doc-link" />

      {unwired > 0 && (
        <button
          type="button"
          className="typed-node__unwired nodrag"
          onClick={(event) => {
            event.stopPropagation();
            onDrillInto?.(id);
          }}
          disabled={!onDrillInto}
          title={`${unwired} connection${unwired === 1 ? '' : 's'} not wired inside the sub-diagram${onDrillInto ? ' - open it to wire them up' : ''}`}
          aria-label={`${unwired} unwired connection${unwired === 1 ? '' : 's'}`}
        >
          <Unplug size={10} />
          {unwired}
        </button>
      )}

      {onDrillInto && (
        <button
          type="button"
          className={`typed-node__drill${hasSubDiagram ? ' has-content' : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            onDrillInto(id);
          }}
          title={hasSubDiagram ? 'Open sub-diagram' : 'Create a sub-diagram inside this node'}
          aria-label="Drill into sub-diagram"
        >
          <Maximize2 size={11} />
        </button>
      )}
    </div>
  );
}
