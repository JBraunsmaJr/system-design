import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';
import { isSecurityType } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { priorityPatch, workPrioritiesOf } from '../../domain/requirements/workPriority';
import {
  type FindingRef,
  planTickets,
  type TicketPlan,
  ticketTitle,
} from '../../domain/security/securityTickets';
import type { SecurityFinding } from '../../domain/security/securityTypes';
import { priorityFor, withFixes } from '../../domain/security/ticketNotes';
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
  releaseOf,
  findings,
  findingOf,
  onClose,
}: {
  shown: ShownSecurity;
  requirements: RequirementsStore;
  doc: RequirementsDocument;
  /** The release a finding was found in. */
  releaseOf: (ref: FindingRef) => Milestone | undefined;
  findings: readonly FindingRef[];
  /** One of them, as the release's scan has it. */
  findingOf: (ref: FindingRef) => SecurityFinding | undefined;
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

  const levels = workPrioritiesOf(shown.team.settings);
  const foundFor = ({ serviceId, keys }: TicketPlan) =>
    keys.flatMap((key) => findingOf({ serviceId, key }) ?? []);
  /** What a ticket says and how urgent it is, from what it is to fix. */
  const filledIn = (plan: TicketPlan) => {
    const found = foundFor(plan);
    const priority = priorityFor(found, levels, plan.addTo);
    return {
      body: withFixes(plan.addTo?.body ?? '', found),
      ...(priority ? priorityPatch(priority.id) : {}),
    };
  };

  const create = () => {
    if (!type) return;
    for (const plan of plans) {
      if (plan.addTo) {
        const had = plan.addTo.securityFindings ?? [];
        requirements.updateItem(plan.addTo.id, {
          securityFindings: [...had, ...plan.keys.filter((key) => !had.includes(key))],
          ...filledIn(plan),
        });
        continue;
      }
      const releases = plan.keys.flatMap(
        (key) => releaseOf({ serviceId: plan.serviceId, key }) ?? [],
      );
      const release = releases.find((one) => !isShipped(one)) ?? releases[0];
      const id = requirements.addItem(type.id);
      if (!id) {
        // Those made so far stay, and are no longer among what is planned.
        setError('The store has no ticket number to give right now. Try again in a moment.');
        return;
      }
      requirements.updateItem(id, {
        title: ticketTitle(plan, nameOfService(plan.serviceId)),
        ...(release ? { foundInReleaseId: release.id } : {}),
        // Work to do cannot ship in a release that already has.
        ...(release && !isShipped(release) ? { releaseId: release.id } : {}),
        securityServiceId: plan.serviceId,
        securityFindings: plan.keys,
        ...filledIn(plan),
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
          {plans.map((plan) => {
            const priority = priorityFor(foundFor(plan), levels, plan.addTo);
            return (
              <li key={plan.addTo?.id ?? `${plan.serviceId}|${plan.packageNames.join()}`}>
                <div className="workspace-items__row security-row">
                  {plan.addTo && (
                    <span className="workspace-items__id">Add to {plan.addTo.id}</span>
                  )}
                  <span className="workspace-items__title">
                    {plan.addTo?.title || ticketTitle(plan, nameOfService(plan.serviceId))}
                  </span>
                  <span className="workspace-items__type">
                    {plan.keys.length} finding{plan.keys.length === 1 ? '' : 's'}
                    {priority && ` · ${priority.label} priority`}
                  </span>
                </div>
              </li>
            );
          })}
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
