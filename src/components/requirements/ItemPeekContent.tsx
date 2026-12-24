import { resolveStatus } from '../../domain/requirements/workflow';
import { useWorkflow } from './workflowContext';
import { ArrowRight } from 'lucide-react';
import {
  getItemType,
  getRelationshipLabelForItem,
  getRelationshipsForItem,
  getRelationshipType,
  isItemWorkable,
} from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { imagePlaceOf } from '../images/imagesContext';
import { ItemPeekBody } from './ItemPeekBody';
import { getDecisionStatusMeta, isDecisionItem } from '../../domain/requirements/decisionRecords';

/** The body of the hover preview - see useItemPeek. */
export function ItemPeekContent({
  doc,
  itemId,
  onGoTo,
}: {
  doc: RequirementsDocument;
  itemId: string;
  onGoTo: () => void;
}) {
  const workflow = useWorkflow();
  const item = doc.items.find((i) => i.id === itemId);
  if (!item) return null;
  const type = getItemType(doc, item.typeId);
  const isDecision = isDecisionItem(item);
  const status = isDecision
    ? getDecisionStatusMeta(item.decisionStatus)
    : isItemWorkable(doc, item)
      ? resolveStatus(workflow, item.status)
      : null;
  // A decision's peek leads with what was decided - the answer to "why is
  // it built this way" - and falls back to its context until that's written.
  const previewMarkdown =
    isDecision && item.decisionOutcome?.trim() ? item.decisionOutcome : item.body;

  // "Parent of 3 · Blocks 1" - counts per direction-correct verb.
  const counts = new Map<string, { color: string; count: number }>();
  for (const rel of getRelationshipsForItem(doc, item.id)) {
    const relType = getRelationshipType(doc, rel.typeId);
    if (!relType) continue;
    const label = getRelationshipLabelForItem(rel, relType, item.id);
    const entry = counts.get(label) ?? { color: relType.color, count: 0 };
    entry.count++;
    counts.set(label, entry);
  }

  return (
    <>
      <div className="item-peek__header">
        <span className="item-peek__id" style={{ color: type?.color }}>
          {item.id}
        </span>
        {type && <span className="item-peek__type">{type.label}</span>}
        {status && (
          <span className="item-peek__status" style={{ color: status.color }}>
            {status.label}
          </span>
        )}
      </div>
      <div className="item-peek__title">{item.title || 'Untitled'}</div>
      <ItemPeekBody markdown={previewMarkdown} doc={doc} imagePlace={imagePlaceOf(item)} />
      {counts.size > 0 && (
        <div className="item-peek__relationships">
          {[...counts.entries()].map(([label, { color, count }]) => (
            <span key={label} style={{ color }}>
              {label} {count}
            </span>
          ))}
        </div>
      )}
      <button type="button" className="item-peek__go" onClick={onGoTo}>
        Go to {item.id}
        <ArrowRight size={12} />
      </button>
    </>
  );
}
