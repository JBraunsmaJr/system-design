import { useContext, useState } from 'react';
import { isPromotable } from '../../domain/requirements/promotion';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { ItemPromotionContext } from './planPromotionContext';

interface DraftMarkerProps {
  item: RequirementItem;
  doc: Pick<RequirementsDocument, 'itemTypes'>;
  /** The word alone, with no Promote button: for a card on the board. */
  compact?: boolean;
}

/**
 * Marks a draft: a work item or an epic added to a document after its plan
 * was promoted, and not official yet (docs/workspace-plan.md). Beside the
 * word is the way to promote this one item, which takes the draft epics
 * above it along and asks nothing.
 *
 * Shows nothing for an official item, a descriptive one, or any item of a
 * document that has not been promoted.
 */
export function DraftMarker({ item, doc, compact = false }: DraftMarkerProps) {
  const promotion = useContext(ItemPromotionContext);
  const [busy, setBusy] = useState(false);
  if (!promotion || item.officialNumber !== undefined || !isPromotable(doc, item)) return null;
  return (
    <span className="draft-marker" onClick={(event) => event.stopPropagation()}>
      <span
        className="draft-marker__tag"
        title="A draft: planned in this document, not yet one of the workspace's official items."
      >
        Draft
      </span>
      {!compact && (
        <button
          type="button"
          className="draft-marker__promote"
          disabled={busy || !promotion.canPromote}
          title={
            promotion.canPromote
              ? `Make ${item.id} an official item of the workspace`
              : 'Promoting needs a connection to the workspace, and the right to edit it'
          }
          onClick={() => {
            setBusy(true);
            void promotion.promote([item.id]).finally(() => setBusy(false));
          }}
        >
          {busy ? 'Promoting…' : 'Promote'}
        </button>
      )}
    </span>
  );
}
