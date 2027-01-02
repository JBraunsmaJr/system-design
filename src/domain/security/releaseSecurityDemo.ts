/**
 * What a release's demo says about security, and its Markdown with it: where
 * each service stands, the security work delivered, and what is outstanding.
 * From the same figures as the release's own view (releaseSecurity.ts).
 *
 * What is outstanding goes by package and not by vulnerability, and only what
 * is critical or high is listed: it is shown to a room. The figures count
 * everything. What was resolved is named in full, for a demo that asks for it
 * (PlanSegment.resolved).
 *
 * Pure: no React, no store.
 */
import type { Milestone } from '../timeline/milestones.ts';
import { releaseSecurityOf, type SeverityCounts, totalOf } from './releaseSecurity.ts';
import {
  compareFindings,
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

/** A vulnerability in a package that a service no longer has. */
export interface SecurityDemoFinding {
  /** "CVE-2026-0001" */
  id: string;
  title: string;
  color: string;
  /** "Critical · openssl · Orders" */
  detail: string;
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
  /** As many as the services' figures say, most severe first. */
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
          one.resolved.length > 0 && `${one.resolved.length} resolved`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }),
    packages: [
      ...packages.filter((one) => one.isCritical),
      ...packages.filter((one) => !one.isCritical),
    ],
    resolved: view.services
      .flatMap(({ service, resolved }) => resolved.map(({ finding }) => ({ service, finding })))
      .sort(
        (a, b) =>
          compareFindings(a.finding, b.finding) || a.service.name.localeCompare(b.service.name),
      )
      .map(({ service, finding }) => ({
        id: finding.id,
        title: finding.title || finding.packageName,
        color: severityColor(finding.severity),
        detail: [SEVERITY_LABELS[finding.severity], finding.packageName, service.name].join(' · '),
      })),
  };
}
