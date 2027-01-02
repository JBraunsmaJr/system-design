import { useMemo } from 'react';
import { CircleCheck } from 'lucide-react';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { finishedStatus } from '../../domain/requirements/workflow';
import { settledTickets } from '../../domain/security/securityTickets';
import type { Milestone } from '../../domain/timeline/milestones';
import { useWorkflow } from '../requirements/workflowContext';
import type { ShownSecurity } from './securityContext';

/**
 * Open tickets with nothing left to fix, and what closes them. Importing a
 * scan closes them by itself; these are ones it was told not to, or that were
 * made or changed since.
 */
export function SettledTickets({
  shown,
  doc,
  markers,
  releaseId,
  onOpenItem,
}: {
  shown: ShownSecurity;
  doc: RequirementsDocument;
  markers: readonly Milestone[];
  /** Only those found in it or to ship in it. */
  releaseId?: string;
  onOpenItem?: (itemId: string) => void;
}) {
  const workflow = useWorkflow();
  const { security, requirements } = shown;
  const settled = useMemo(
    () =>
      settledTickets(doc, workflow, security, markers).filter(
        (item: RequirementItem) =>
          releaseId === undefined ||
          item.releaseId === releaseId ||
          item.foundInReleaseId === releaseId,
      ),
    [doc, workflow, security, markers, releaseId],
  );
  if (settled.length === 0) return null;
  const status = finishedStatus(workflow);
  return (
    <div className="release-section__flag" role="status" data-settled-tickets>
      <CircleCheck size={14} />
      <span>
        {settled.length === 1 ? '1 open ticket has' : `${settled.length} open tickets have`} nothing
        left to fix. The latest scan no longer reports what{' '}
        {settled.length === 1 ? 'it covers' : 'they cover'}:{' '}
        {settled.map((item, index) => (
          <span key={item.id}>
            {index > 0 && ', '}
            {onOpenItem ? (
              <button
                type="button"
                className="milestone-detail-modal__link-action"
                title={item.title}
                onClick={() => onOpenItem(item.id)}
              >
                {item.id}
              </button>
            ) : (
              item.id
            )}
          </span>
        ))}
      </span>
      {requirements && (
        <button
          type="button"
          className="milestone-detail-modal__link-action"
          onClick={() =>
            requirements.updateItems(
              settled.map(({ id }) => ({ id, patch: { status: status.id } })),
            )
          }
        >
          Mark as {status.label}
        </button>
      )}
    </div>
  );
}
