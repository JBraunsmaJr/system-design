import { ShieldAlert } from 'lucide-react';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { idOfKey, packageOfKey } from '../../domain/security/securityTypes';
import { useTrackedServices } from './securityContext';

/** The service a security ticket is for and what it is to fix, which its
 * title does not say. Nothing on any other item. */
export function SecurityTicketFacts({ item }: { item: RequirementItem }) {
  const services = useTrackedServices();
  const findings = item.securityFindings ?? [];
  if (findings.length === 0) return null;
  const service = services.find((one) => one.value === item.securityServiceId)?.label;
  const all = findings.map((key) => `${idOfKey(key)} in ${packageOfKey(key)}`);
  const ids = [...new Set(findings.map(idOfKey))];
  return (
    <span className="delivered-badge delivered-badge--waiting" title={all.join('\n')}>
      <ShieldAlert size={11} />
      {service && `${service}: `}
      {ids.length <= 2 ? ids.join(', ') : `${ids.length} vulnerabilities`}
    </span>
  );
}
