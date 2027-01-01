import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';
import { isSecurityType } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { type FindingRef, planTickets, ticketTitle } from '../../domain/security/securityTickets';
import { type Milestone } from '../../domain/timeline/milestones';
import { isShipped } from '../../domain/timeline/releases';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { SecurityDialog } from './SecurityDialog';
import type { ShownSecurity } from './securityContext';

/** Makes tickets for findings, or adds them to ones that are open. */
export function TicketsDialog({
  shown,
  requirements,
  doc,
  release,
  findings,
  onClose,
}: {
  shown: ShownSecurity;
  requirements: RequirementsStore;
  doc: RequirementsDocument;
  release: Milestone;
  findings: readonly FindingRef[];
  onClose: () => void;
}) {
  const workflow = useWorkflow();
  const [combine, setCombine] = useState<'package' | 'service'>('package');
  const [error, setError] = useState('');
  const plans = planTickets(doc, workflow, findings, combine);
  const type = doc.itemTypes.find(isSecurityType);
  const planned = plans.reduce((sum, plan) => sum + plan.keys.length, 0);
  const nameOfService = (id: string) =>
    shown.security.services.find((service) => service.id === id)?.name ?? 'Unknown service';

  const create = () => {
    if (!type) return;
    for (const plan of plans) {
      if (plan.addTo) {
        const had = plan.addTo.securityFindings ?? [];
        requirements.updateItem(plan.addTo.id, {
          securityFindings: [...had, ...plan.keys.filter((key) => !had.includes(key))],
        });
        continue;
      }
      const id = requirements.addItem(type.id);
      if (!id) {
        // Those made so far stay, and are no longer among what is planned.
        setError('The store has no ticket number to give right now. Try again in a moment.');
        return;
      }
      requirements.updateItem(id, {
        title: ticketTitle(plan, nameOfService(plan.serviceId)),
        foundInReleaseId: release.id,
        // Work to do cannot ship in a release that already has.
        ...(isShipped(release) ? {} : { releaseId: release.id }),
        securityServiceId: plan.serviceId,
        securityFindings: plan.keys,
      });
    }
    onClose();
  };

  return (
    <SecurityDialog
      title="Create tickets"
      onClose={onClose}
      footer={
        <>
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={plans.length === 0 || !type}
            onClick={create}
          >
            {plans.every((plan) => plan.addTo) && plans.length > 0
              ? 'Add to tickets'
              : 'Create tickets'}
          </Button>
        </>
      }
    >
      <div className="security-field">
        <span>One ticket for each</span>
        <MenuPicker
          label="One ticket for each"
          value={combine}
          placeholder="Package"
          options={[
            { id: 'package', label: 'Package', description: 'One upgrade often fixes several' },
            { id: 'service', label: 'Service' },
          ]}
          onChange={(id) => setCombine(id as 'package' | 'service')}
        />
      </div>
      {plans.length === 0 ? (
        <p className="workspace-items__empty">Open tickets already cover all of these.</p>
      ) : (
        <ul className="workspace-items__list" aria-label="Tickets to create">
          {plans.map((plan) => (
            <li key={plan.addTo?.id ?? `${plan.serviceId}|${plan.packageNames.join()}`}>
              <div className="workspace-items__row security-row">
                {plan.addTo && <span className="workspace-items__id">Add to {plan.addTo.id}</span>}
                <span className="workspace-items__title">
                  {plan.addTo?.title || ticketTitle(plan, nameOfService(plan.serviceId))}
                </span>
                <span className="workspace-items__type">
                  {plan.keys.length} finding{plan.keys.length === 1 ? '' : 's'}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {planned > 0 && planned < findings.length && (
        <p className="workspace-items__empty">
          {findings.length - planned} of the {findings.length} chosen are already in an open ticket.
        </p>
      )}
      {error && (
        <p className="milestone-detail-modal__error-message" role="alert">
          {error}
        </p>
      )}
    </SecurityDialog>
  );
}
