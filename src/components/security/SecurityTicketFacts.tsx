import { useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Shield } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { latestFinding } from '../../domain/security/releaseSecurity';
import {
  compareFindings,
  idOfKey,
  packageOfKey,
  upgradeTo,
} from '../../domain/security/securityTypes';
import { SecurityContext, useSecurity, useTrackedServices } from './securityContext';
import { SecurityDialog } from './SecurityDialog';
import { SeverityPill } from './SeverityCounts';
import { VulnerabilityFacts } from './VulnerabilityDialog';

/** What a ticket is to fix, each to be read about. */
function TicketFindingsDialog({
  item,
  service,
  onClose,
}: {
  item: RequirementItem;
  service: string | undefined;
  onClose: () => void;
}) {
  const security = useSecurity()?.security;
  const keys = item.securityFindings ?? [];
  // One that is in several packages is still one thing to read about.
  const byId = new Map<string, string[]>();
  for (const key of keys) byId.set(idOfKey(key), [...(byId.get(idOfKey(key)) ?? []), key]);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(
    new Set([...byId.keys()].slice(0, 1)),
  );
  // Until the record is here, a service with no scans is one not yet told of.
  const isHere = security?.services.some((one) => one.id === item.securityServiceId);
  return (
    <SecurityDialog
      title={`What ${item.id} is to fix${service ? ` in ${service}` : ''}`}
      width={720}
      onClose={onClose}
      footer={
        <Button size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <ul className="security-services" aria-label="Findings of this ticket">
        {[...byId].map(([id, its]) => {
          const found = its.map((key) =>
            security && isHere ? latestFinding(security, item.securityServiceId!, key) : undefined,
          );
          const findings = found.filter((one) => !!one).sort(compareFindings);
          const fixed = new Set(findings.map((one) => one.fixed));
          const [onlyFix] = fixed;
          const isOpen = openIds.has(id);
          return (
            <li key={id} data-ticket-finding={id}>
              <div className="milestone-detail-modal__work-row">
                <div className="milestone-detail-modal__work-info security-service__info">
                  <button
                    type="button"
                    className="security-service__toggle"
                    aria-expanded={isOpen}
                    onClick={() => {
                      const next = new Set(openIds);
                      if (!next.delete(id)) next.add(id);
                      setOpenIds(next);
                    }}
                  >
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {id} in {its.map(packageOfKey).join(', ')}
                  </button>
                  {findings.length > 0 && <SeverityPill severity={findings[0].severity} />}
                  {fixed.size === 1 && onlyFix && (
                    <span className="security-service__facts">
                      Upgrade to {upgradeTo(findings[0])}
                    </span>
                  )}
                </div>
              </div>
              {isOpen && (
                <div className="security-service__detail">
                  {found.includes(undefined) ? (
                    <p className="milestone-detail-modal__info-hint">Loading findings...</p>
                  ) : findings.length > 0 ? (
                    <VulnerabilityFacts findings={findings} />
                  ) : (
                    <p className="milestone-detail-modal__info-hint">
                      No scan that is still here reports it.
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </SecurityDialog>
  );
}

/** The service a security ticket is for and what it is to fix, which its
 * title does not say. Nothing on any other item. */
export function SecurityTicketFacts({ item }: { item: RequirementItem }) {
  const services = useTrackedServices();
  const canRead = useContext(SecurityContext) !== null;
  const [isReading, setIsReading] = useState(false);
  const findings = item.securityFindings ?? [];
  if (findings.length === 0) return null;
  const service = services.find((one) => one.value === item.securityServiceId)?.label;
  const all = findings.map((key) => `${idOfKey(key)} in ${packageOfKey(key)}`).join('\n');
  const ids = [...new Set(findings.map(idOfKey))];
  const words = (
    <>
      <Shield size={11} />
      {service && `${service}: `}
      {ids.length <= 2 ? ids.join(', ') : `${ids.length} vulnerabilities`}
    </>
  );
  if (!canRead) {
    return (
      <span className="delivered-badge delivered-badge--waiting" title={all}>
        {words}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className="delivered-badge delivered-badge--waiting security-ticket-facts"
        title={`${all}\nRead about ${findings.length === 1 ? 'it' : 'them'} and the fix`}
        onClick={() => setIsReading(true)}
      >
        {words}
      </button>
      {isReading &&
        // Out of the ticket's card, which may clip it. What is done in it is
        // not done to the card.
        createPortal(
          <div
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <TicketFindingsDialog
              item={item}
              service={service}
              onClose={() => setIsReading(false)}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
