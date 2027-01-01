import { type SeverityCounts as Counts, totalOf } from '../../domain/security/releaseSecurity';
import { SEVERITIES, SEVERITY_LABELS, type Severity } from '../../domain/security/securityTypes';

export function SeverityPill({ severity, count }: { severity: Severity; count?: number }) {
  return (
    <span className={`severity-pill severity-pill--${severity}`}>
      {count !== undefined && <strong>{count}</strong>} {SEVERITY_LABELS[severity]}
    </span>
  );
}

/** How many of each severity, leaving out the ones there are none of. */
export function SeverityCounts({ counts }: { counts: Counts }) {
  if (totalOf(counts) === 0) {
    return <span className="severity-pill severity-pill--none">None outstanding</span>;
  }
  return (
    <span className="severity-counts">
      {SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => (
        <SeverityPill key={severity} severity={severity} count={counts[severity]} />
      ))}
    </span>
  );
}
