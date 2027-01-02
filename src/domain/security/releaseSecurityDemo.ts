/**
 * What a release's demo says about security, and its Markdown with it: where
 * each service stands, the security work delivered, and what is outstanding.
 * From the same figures as the release's own view (releaseSecurity.ts).
 *
 * What is outstanding goes by package and not by vulnerability, and only what
 * is critical or high is listed: it is shown to a room. The figures count
 * everything. What was resolved is counted and named by vulnerability, each
 * once however many packages and services it was in; naming them is for a demo
 * that asks for it (PlanSegment.resolved).
 *
 * Pure: no React, no store.
 */
import type { Milestone } from '../timeline/milestones.ts';
import {
  releaseSecurityOf,
  type ServiceSecurity,
  type SeverityCounts,
  totalOf,
} from './releaseSecurity.ts';
import {
  DECISION_LABELS,
  isSevere,
  SEVERITIES,
  SEVERITY_LABELS,
  type SecurityDocument,
  type Severity,
} from './securityTypes.ts';

export interface SecurityDemoService {
  id: string;
  name: string;
  /** "1 critical, 2 high", "Nothing outstanding", "Not scanned" */
  stands: string;
  tone: 'good' | 'open' | 'unknown';
  /** "2 new · 4 resolved"; empty with nothing to compare with. */
  changes: string;
}

/** A package with something critical or high outstanding in a service. */
export interface SecurityDemoPackage {
  key: string;
  name: string;
  isCritical: boolean;
  /** "Orders · 1 critical, 2 high · Fix planned" */
  detail: string;
}

/** A vulnerability that services no longer have. */
export interface SecurityDemoFinding {
  /** "CVE-2026-0001" */
  id: string;
  /** The services it is gone from: "Billing, Orders" */
  title: string;
  color: string;
  /** "Critical" */
  detail: string;
}

/** Services named on a line; the rest are counted. */
const MAX_SERVICES_NAMED = 4;

/** The vulnerabilities a service no longer has in any package, and how severe
 * each was at worst. One that a package still has is not resolved. */
function resolvedIn({ findings, resolved }: ServiceSecurity): Map<string, Severity> {
  const still = new Set(findings.map(({ finding }) => finding.id));
  const gone = new Map<string, Severity>();
  // Most severe first, so the first of each is its worst.
  for (const { finding } of resolved) {
    if (!still.has(finding.id) && !gone.has(finding.id)) gone.set(finding.id, finding.severity);
  }
  return gone;
}

/** Each vulnerability once, with every service it is gone from. */
function resolvedAcross(services: readonly ServiceSecurity[]): SecurityDemoFinding[] {
  const all = new Map<string, { severity: Severity; names: string[] }>();
  for (const one of services) {
    for (const [id, severity] of resolvedIn(one)) {
      const held = all.get(id);
      if (!held) all.set(id, { severity, names: [one.service.name] });
      else {
        held.names.push(one.service.name);
        if (SEVERITIES.indexOf(severity) < SEVERITIES.indexOf(held.severity)) {
          held.severity = severity;
        }
      }
    }
  }
  return [...all]
    .sort(
      ([a, one], [b, other]) =>
        SEVERITIES.indexOf(one.severity) - SEVERITIES.indexOf(other.severity) ||
        b.localeCompare(a, 'en', { numeric: true }),
    )
    .map(([id, { severity, names }]) => {
      const more = names.length - MAX_SERVICES_NAMED;
      return {
        id,
        title:
          names.slice(0, MAX_SERVICES_NAMED).join(', ') + (more > 0 ? ` and ${more} more` : ''),
        color: severityColor(severity),
        detail: SEVERITY_LABELS[severity],
      };
    });
}

export interface SecurityDemo {
  /** Findings have yet to arrive: no figure is to be shown. */
  isLoading: boolean;
  outstanding: number;
  /** "12 outstanding · 2 of 3 services scanned" */
  detail: string;
  services: SecurityDemoService[];
  /** Most severe first. */
  packages: SecurityDemoPackage[];
  /** Most severe first. */
  resolved: SecurityDemoFinding[];
}

const severityColor = (severity: Severity): string =>
  severity === 'critical'
    ? 'var(--danger)'
    : severity === 'high'
      ? 'var(--warning)'
      : 'var(--chrome-text-dim)';

/** "1 critical, 2 high" */
export const countsInWords = (counts: SeverityCounts): string =>
  SEVERITIES.filter((severity) => counts[severity] > 0)
    .map(
      (severity) =>
        `${counts[severity].toLocaleString('en-US')} ${SEVERITY_LABELS[severity].toLowerCase()}`,
    )
    .join(', ');

/** Null when the release has no scans, and so nothing to say. */
export function securityDemoOf(
  security: SecurityDocument,
  release: Pick<Milestone, 'id' | 'type' | 'shippedAt'>,
): SecurityDemo | null {
  const view = releaseSecurityOf(security, release);
  if (!view.hasScans) return null;
  const outstanding = totalOf(view.counts);
  const scanned = view.services.length - view.notScanned.length;
  const packages = view.services.flatMap(({ service, outstanding: states }) => {
    const byPackage = new Map<string, typeof states>();
    for (const state of states) {
      if (!isSevere(state.finding.severity)) continue;
      const name = state.finding.packageName;
      byPackage.set(name, [...(byPackage.get(name) ?? []), state]);
    }
    return [...byPackage].map(([name, found]): SecurityDemoPackage => {
      const critical = found.filter((state) => state.finding.severity === 'critical').length;
      const high = found.length - critical;
      const statuses = [...new Set(found.map((state) => DECISION_LABELS[state.status]))];
      return {
        key: `${service.id}|${name}`,
        name,
        isCritical: critical > 0,
        detail: [
          service.name,
          [critical > 0 && `${critical} critical`, high > 0 && `${high} high`]
            .filter(Boolean)
            .join(', '),
          statuses.join(', '),
        ].join(' · '),
      };
    });
  });
  return {
    isLoading: view.isLoading,
    outstanding,
    detail: view.isLoading
      ? 'Findings are still loading'
      : `${outstanding > 0 ? `${outstanding.toLocaleString('en-US')} outstanding` : 'Nothing outstanding'} · ${scanned} of ${view.services.length} ${view.services.length === 1 ? 'service' : 'services'} scanned`,
    services: view.services.map((one): SecurityDemoService => {
      const base = { id: one.service.id, name: one.service.name, changes: '' };
      if (!one.scan) return { ...base, stands: 'Not scanned', tone: 'unknown' };
      if (one.isLoading) return { ...base, stands: 'Loading...', tone: 'unknown' };
      return {
        ...base,
        stands: countsInWords(one.counts) || 'Nothing outstanding',
        tone: one.outstanding.length > 0 ? 'open' : 'good',
        changes: [
          one.added !== undefined && `${one.added} new`,
          resolvedIn(one).size > 0 && `${resolvedIn(one).size} resolved`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
    packages: [
      ...packages.filter((one) => one.isCritical),
      ...packages.filter((one) => !one.isCritical),
    ],
    resolved: resolvedAcross(view.services),
  };
}
