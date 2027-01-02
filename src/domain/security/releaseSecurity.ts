/**
 * Where a release stands, service by service: what was scanned, what was
 * found, what changed since the release before, and what was decided.
 *
 * The release's own view, its demo and its Markdown all show what this
 * works out, so they cannot disagree.
 *
 * - A service the release is expected to cover and has no scan of is not
 *   scanned. That is never the same as having no findings.
 * - Resolved is not something anyone says. A finding is resolved when a later
 *   scan of the same service no longer reports it.
 * - A release that has shipped shows the decisions that stood at the end of
 *   the day it shipped, whatever was decided since.
 *
 * Pure: no React, no store.
 */
import { isShipped, parseShippedAt } from '../timeline/releases.ts';
import type { Milestone } from '../timeline/milestones.ts';
import {
  type DecisionStatus,
  exclusionKey,
  findingKey,
  SEVERITIES,
  type SecurityDecision,
  type SecurityDocument,
  type SecurityFinding,
  type SecurityScan,
  type Severity,
  type TrackedService,
} from './securityTypes.ts';

export type SeverityCounts = Record<Severity, number>;

export interface FindingState {
  /** findingKey */
  key: string;
  finding: SecurityFinding;
  status: DecisionStatus;
  /** What stands; absent when nobody has decided. */
  decision?: SecurityDecision;
  /** Not in the service's scan for the release before. Absent when there is
   * no such scan to compare with. */
  isNew?: boolean;
  /** Not known when the release shipped. */
  isSinceShipping?: boolean;
  /** Its decision was to be looked at again before today. */
  isReviewDue?: boolean;
}

export interface ServiceSecurity {
  service: TrackedService;
  /** The latest scan for the release; absent when it was not scanned. */
  scan?: SecurityScan;
  /** What it found, or what it is compared with, has yet to arrive. Its
   * figures are not to be shown until it has. */
  isLoading?: boolean;
  /** All the scan reports, most severe first. */
  findings: FindingState[];
  /** Of them, all but those said not to affect the service. */
  outstanding: FindingState[];
  /** `outstanding`, by severity. */
  counts: SeverityCounts;
  notAffected: number;
  /** Outstanding, with no decision. */
  undecided: number;
  /** Compared with the release before; absent for a first scan. */
  added?: number;
  carriedOver?: number;
  /** Not known when the release shipped; absent when it has not, or had not
   * been scanned by then. */
  sinceShipping?: number;
  /** Reported before and no longer, most severe first. */
  resolved: FindingState[];
}

export interface ReleaseSecurity {
  releaseId: string;
  shipped: boolean;
  /** Every service it covers, by name. */
  services: ServiceSecurity[];
  /** Some of it has yet to arrive, so the figures are not whole. */
  isLoading: boolean;
  /** There is at least one scan. */
  hasScans: boolean;
  notScanned: TrackedService[];
  counts: SeverityCounts;
  /** What was outstanding when it shipped. Absent when it has not, or had
   * not been scanned by then. */
  atShipping?: SeverityCounts;
}

export const noFindings = (): SeverityCounts => ({
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  unknown: 0,
});

const nothing = (service: TrackedService): ServiceSecurity => ({
  service,
  findings: [],
  outstanding: [],
  counts: noFindings(),
  notAffected: 0,
  undecided: 0,
  resolved: [],
});

export const totalOf = (counts: SeverityCounts): number =>
  SEVERITIES.reduce((sum, severity) => sum + counts[severity], 0);

/** Newest first: by when the scanner ran, not when the file was imported. */
export const compareScans = (a: SecurityScan, b: SecurityScan): number =>
  Date.parse(b.scannedAt) - Date.parse(a.scannedAt) ||
  Date.parse(b.importedAt) - Date.parse(a.importedAt) ||
  b.id.localeCompare(a.id);

/** A finding as the service's latest scan to report it has it, for what only
 * names one. Null when no scan does; undefined until that can be told. */
export function latestFinding(
  security: SecurityDocument,
  serviceId: string,
  key: string,
): SecurityFinding | null | undefined {
  const scans = security.scans.filter((scan) => scan.serviceId === serviceId).sort(compareScans);
  for (const scan of scans) {
    const findings = security.findingsOf(scan.id);
    if (!findings) return undefined;
    const finding = findings.find((one) => findingKey(one) === key);
    if (finding) return finding;
  }
  return null;
}

/** The last instant that counts for a release; none until it has shipped. */
export function securityCutoff(release: Pick<Milestone, 'type' | 'shippedAt'>): number {
  const day = isShipped(release) ? parseShippedAt(release.shippedAt) : undefined;
  // With no time zone, so in this one: the day is the one it was where it was
  // marked as shipped. Ended in UTC, an evening's decisions in America made
  // just before shipping would fall after it.
  return day ? Date.parse(`${day}T23:59:59.999`) : Number.POSITIVE_INFINITY;
}

export const decisionKey = (serviceId: string, finding: string) => `${serviceId}|${finding}`;

/** What stands for each finding (by decisionKey), as of an instant. */
export function standingDecisions(
  decisions: readonly SecurityDecision[],
  cutoff: number,
): Map<string, SecurityDecision> {
  const standing = new Map<string, SecurityDecision>();
  for (const decision of decisions) {
    if (Date.parse(decision.at) > cutoff) continue;
    const key = decisionKey(decision.serviceId, decision.finding);
    const was = standing.get(key);
    if (
      !was ||
      Date.parse(decision.at) > Date.parse(was.at) ||
      (decision.at === was.at && decision.id > was.id)
    ) {
      standing.set(key, decision);
    }
  }
  return standing;
}

/** Everything decided about a finding, newest first. */
export const decisionHistory = (
  security: Pick<SecurityDocument, 'decisions'>,
  serviceId: string,
  finding: string,
): SecurityDecision[] =>
  security.decisions
    .filter((decision) => decision.serviceId === serviceId && decision.finding === finding)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id));

/**
 * Where a release stands now, whether or not it has shipped: what it shipped
 * with can turn out to be vulnerable at any time after. What was known when it
 * shipped is told beside that.
 */
export function releaseSecurityOf(
  security: SecurityDocument,
  release: Pick<Milestone, 'id' | 'type' | 'shippedAt'>,
  /** YYYY-MM-DD, for which reviews are due. */
  today?: string,
): ReleaseSecurity {
  const now = releaseSecurityAsOf(security, release, Number.POSITIVE_INFINITY, today);
  if (!now.shipped) return now;
  const then = releaseSecurityAsOf(security, release, securityCutoff(release));
  const services = now.services.map((one): ServiceSecurity => {
    const was = then.services.find(({ service }) => service.id === one.service.id);
    if (!was?.scan || one.isLoading) return one;
    if (was.isLoading) return { ...nothing(one.service), scan: one.scan, isLoading: true };
    const known = new Set(was.findings.map((state) => state.key));
    const findings = one.findings.map((state) =>
      known.has(state.key) ? state : { ...state, isSinceShipping: true },
    );
    return {
      ...one,
      findings,
      outstanding: findings.filter((state) => state.status !== 'not-affected'),
      sinceShipping: findings.filter((state) => state.isSinceShipping).length,
    };
  });
  return {
    ...now,
    services,
    isLoading: now.isLoading || then.isLoading,
    ...(then.hasScans && !then.isLoading ? { atShipping: then.counts } : {}),
  };
}

/** From what was imported and decided by `asOf`. */
function releaseSecurityAsOf(
  security: SecurityDocument,
  release: Pick<Milestone, 'id' | 'type' | 'shippedAt'>,
  asOf: number,
  today?: string,
): ReleaseSecurity {
  const cutoff = securityCutoff(release);
  const shipped = cutoff !== Number.POSITIVE_INFINITY;
  const standing = standingDecisions(security.decisions, asOf);
  const scansOf = new Map<string, SecurityScan[]>();
  for (const scan of [...security.scans].sort(compareScans)) {
    if (Date.parse(scan.importedAt) > asOf) continue;
    const list = scansOf.get(scan.serviceId);
    if (list) list.push(scan);
    else scansOf.set(scan.serviceId, [scan]);
  }

  const services = security.services
    .filter((service) => {
      if (scansOf.get(service.id)?.some((scan) => scan.releaseId === release.id)) return true;
      if (security.exclusions.has(exclusionKey(release.id, service.id))) return false;
      const archived = service.archivedAt ? Date.parse(service.archivedAt) : undefined;
      return shipped
        ? Date.parse(service.createdAt) <= cutoff && (archived === undefined || archived > cutoff)
        : archived === undefined;
    })
    .map((service): ServiceSecurity => {
      const all = scansOf.get(service.id) ?? [];
      const [scan, ...earlierHere] = all.filter((one) => one.releaseId === release.id);
      if (!scan) return nothing(service);
      // The release before is the one first scanned last before this one was,
      // or shipped. One that is scanned again later is still an earlier one.
      const firstScanned = new Map<string, number>();
      for (const one of all) firstScanned.set(one.releaseId, Date.parse(one.scannedAt));
      const began = Math.min(firstScanned.get(release.id)!, cutoff);
      const [releaseBefore] = [...firstScanned]
        .filter(([releaseId, at]) => releaseId !== release.id && at < began)
        .sort(([, a], [, b]) => b - a);
      const before =
        releaseBefore &&
        all.find(
          (one) =>
            one.releaseId === releaseBefore[0] &&
            Date.parse(one.scannedAt) < Date.parse(scan.scannedAt),
        );
      // All asked for at once, so that they are all on their way.
      const reportedNow = security.findingsOf(scan.id);
      const beforeFound = before && security.findingsOf(before.id);
      const earlierFound = earlierHere.map((one) => security.findingsOf(one.id));
      if (!reportedNow || beforeFound === null || earlierFound.includes(null)) {
        return { ...nothing(service), scan, isLoading: true };
      }
      const known = beforeFound && new Set(beforeFound.map(findingKey));
      const stateOf = (finding: SecurityFinding): FindingState => {
        const key = findingKey(finding);
        const decision = standing.get(decisionKey(service.id, key));
        const decided = decision && decision.status !== 'open' ? decision : undefined;
        return {
          key,
          finding,
          status: decided?.status ?? 'open',
          ...(decided ? { decision: decided } : {}),
          ...(known ? { isNew: !known.has(key) } : {}),
          ...(today && decided?.reviewOn && decided.reviewOn < today ? { isReviewDue: true } : {}),
        };
      };
      const findings = reportedNow.map(stateOf);
      const reported = new Set(findings.map((state) => state.key));
      const resolved = new Map<string, FindingState>();
      for (const earlier of [...earlierFound, beforeFound]) {
        for (const finding of earlier ?? []) {
          const key = findingKey(finding);
          if (!reported.has(key) && !resolved.has(key)) {
            const { isNew: _isNew, isReviewDue: _isReviewDue, ...state } = stateOf(finding);
            resolved.set(key, state);
          }
        }
      }
      const outstanding = findings.filter((state) => state.status !== 'not-affected');
      const counts = noFindings();
      for (const { finding } of outstanding) counts[finding.severity] += 1;
      const added = findings.filter((state) => state.isNew).length;
      return {
        service,
        scan,
        findings,
        outstanding,
        counts,
        notAffected: findings.length - outstanding.length,
        undecided: outstanding.filter((state) => state.status === 'open').length,
        ...(known ? { added, carriedOver: findings.length - added } : {}),
        resolved: [...resolved.values()].sort(
          (a, b) =>
            SEVERITIES.indexOf(a.finding.severity) - SEVERITIES.indexOf(b.finding.severity) ||
            a.key.localeCompare(b.key),
        ),
      };
    })
    .sort((a, b) => a.service.name.localeCompare(b.service.name));

  const counts = noFindings();
  for (const one of services) {
    for (const severity of SEVERITIES) counts[severity] += one.counts[severity];
  }
  return {
    releaseId: release.id,
    shipped,
    services,
    isLoading: services.some((one) => one.isLoading),
    hasScans: services.some((one) => one.scan),
    notScanned: services.filter((one) => !one.scan).map((one) => one.service),
    counts,
  };
}

/** What to know before a release ships. It is said, and stops nobody. */
export function shippingConcerns(release: ReleaseSecurity): string[] {
  // A risk that was accepted or put off was decided on; these were not, or
  // are still to be fixed.
  const critical = release.services
    .flatMap((one) => one.outstanding)
    .filter(
      (state) =>
        state.finding.severity === 'critical' &&
        (state.status === 'open' || state.status === 'fix-planned'),
    ).length;
  const names = release.notScanned.map((service) => service.name);
  return [
    ...(release.isLoading ? ['Findings are still loading.'] : []),
    ...(critical > 0
      ? [`${critical} critical ${critical === 1 ? 'finding is' : 'findings are'} still open.`]
      : []),
    ...(names.length > 0 ? [`Not scanned: ${names.join(', ')}.`] : []),
  ];
}
