import { useState } from 'react';
import { ArrowRight, Building2 } from 'lucide-react';
import plur from 'plur';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import type {
  CadenceScope,
  PendingCadenceAdoption,
} from '../../collab/trusted/useWorkspaceCadence';
import { formatPlanDate, formatPlanDateRange } from '../../domain/demos/planViews';

interface CadenceNoticeProps {
  /** Whose sprints and milestones the Plan pages are showing, when they
   * are a workspace's. */
  scope: CadenceScope | null;
  /** This document has its own, and someone has to say it may be moved onto
   * the workspace's. */
  pending: PendingCadenceAdoption | null;
}

/**
 * One line under the Plan tab's section links saying whose sprints and
 * milestones these are, when they are a workspace's - and, for a document
 * that still has its own, the way to move it onto the workspace's.
 */
export function CadenceNotice({ scope, pending }: CadenceNoticeProps) {
  const [reviewing, setReviewing] = useState(false);
  if (pending) {
    return (
      <>
        <p className="plan-cadence-notice plan-cadence-notice--pending">
          <Building2 size={13} aria-hidden="true" />
          <span>
            This document plans against its own sprints. The workspace{' '}
            <strong>{pending.workspaceName}</strong> has sprints and milestones that its documents
            share.
          </span>
          <Button size="sm" variant="secondary" onClick={() => setReviewing(true)}>
            Use the workspace's
          </Button>
        </p>
        {reviewing && <AdoptCadenceModal pending={pending} onClose={() => setReviewing(false)} />}
      </>
    );
  }
  if (!scope) return null;
  return (
    <p className="plan-cadence-notice">
      <Building2 size={13} aria-hidden="true" />
      <span>
        These are the sprints and milestones of the workspace <strong>{scope.workspaceName}</strong>
        . Every document in the workspace plans against them.
        {scope.readOnly && ' You can see them but not change them.'}
        {scope.offline && ' They can be changed only while the workspace can be reached.'}
      </span>
    </p>
  );
}

function AdoptCadenceModal({
  pending,
  onClose,
}: {
  pending: PendingCadenceAdoption;
  onClose: () => void;
}) {
  const { plan, workspaceName } = pending;
  const added = plan.milestones.filter((milestone) => milestone.added);
  const merged = plan.milestones.filter(
    (milestone) => !milestone.added && milestone.toMilestoneId !== milestone.milestoneId,
  );
  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={`Use the sprints of ${workspaceName}`}
      className="adopt-cadence-modal"
      width={620}
      maxWidth="92vw"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Not now
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (pending.adopt()) onClose();
            }}
          >
            Use the workspace's sprints
          </Button>
        </>
      }
    >
      <p className="adopt-cadence-modal__lead">
        This document's items move to the workspace's sprints, matched by date. Its own program
        increments and sprints, with their goals, notes and capacity reservations, are replaced by
        the workspace's. This is not undone with Undo.
      </p>

      {plan.sprints.length > 0 && (
        <div className="adopt-cadence-modal__list" role="list" aria-label="Sprints">
          {plan.sprints.map((sprint) => (
            <div key={sprint.sprintId} className="adopt-cadence-modal__row" role="listitem">
              <span className="adopt-cadence-modal__from">
                <strong>{sprint.label}</strong>
                <span>{formatPlanDateRange(sprint.startDate, sprint.endDate)}</span>
                <span>
                  {sprint.items} {plur('item', sprint.items)}
                </span>
              </span>
              <ArrowRight size={14} aria-hidden="true" />
              {sprint.to ? (
                <span className="adopt-cadence-modal__to">
                  <strong>{sprint.to.label}</strong>
                  <span>{formatPlanDateRange(sprint.to.startDate, sprint.to.endDate)}</span>
                </span>
              ) : (
                <span className="adopt-cadence-modal__to adopt-cadence-modal__to--none">
                  <strong>Backlog</strong>
                  <span>The workspace has no sprint on these days.</span>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {plan.itemsToBacklog > 0 && (
        <p className="adopt-cadence-modal__note">
          {plan.itemsToBacklog} {plur('item', plan.itemsToBacklog)} will go to the backlog.
        </p>
      )}
      {added.length > 0 && (
        <p className="adopt-cadence-modal__note">
          Added to the workspace's milestones:{' '}
          {added
            .map((milestone) => `${milestone.name} (${formatPlanDate(milestone.scheduledAt)})`)
            .join(', ')}
          .
        </p>
      )}
      {merged.length > 0 && (
        <p className="adopt-cadence-modal__note">
          Already among the workspace's milestones:{' '}
          {merged.map((milestone) => milestone.name).join(', ')}.
        </p>
      )}
    </BaseModal>
  );
}
