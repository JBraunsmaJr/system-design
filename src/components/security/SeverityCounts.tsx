import { type SeverityCounts as Counts, totalOf } from '../../domain/security/releaseSecurity';
import { SEVERITIES, SEVERITY_LABELS, type Severity } from '../../domain/security/securityTypes';

/** The app's status pill, in the color of what it says. */
export function SecurityPill({ tone, children }: { tone: 'good' | 'warning'; children: string }) {
  return (
    <span
      className={`store-admin__pill store-admin__pill--${tone === 'good' ? 'active' : 'archived'}`}
    >
      {children}
    </span>
  );
}

export function SeverityPill({ severity, count }: { severity: Severity; count?: number }) {
  return (
    <span className={`store-admin__pill severity-pill--${severity}`}>
      {count !== undefined && `${count} `}
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

/** How many of each severity, leaving out the ones there are none of. */
export function SeverityCounts({ counts }: { counts: Counts }) {
  if (totalOf(counts) === 0) return <SecurityPill tone="good">None outstanding</SecurityPill>;
  return (
    <span className="severity-counts">
      {SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => (
        <SeverityPill key={severity} severity={severity} count={counts[severity]} />
      ))}
    </span>
  );
}
