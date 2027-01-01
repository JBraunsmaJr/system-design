/**
 * A service's findings from release to release: in which each was reported.
 *
 * Pure: no React, no store.
 */
import { type Milestone } from '../timeline/milestones.ts';
import { releasesOf } from '../timeline/releases.ts';
import { compareScans } from './releaseSecurity.ts';
import {
  compareFindings,
  findingKey,
  type SecurityDocument,
  type SecurityFinding,
} from './securityTypes.ts';

export interface FindingHistory {
  key: string;
  /** As last reported. */
  finding: SecurityFinding;
  /** The releases whose latest scan reports it. */
  releaseIds: ReadonlySet<string>;
}

export interface ServiceHistory {
  /** What the service was scanned for, earliest first. */
  releases: Milestone[];
  findings: FindingHistory[];
  /** Some scans have yet to arrive. */
  isLoading: boolean;
}

export function serviceHistoryOf(
  security: SecurityDocument,
  markers: readonly Milestone[],
  serviceId: string,
): ServiceHistory {
  const scans = security.scans.filter((scan) => scan.serviceId === serviceId).sort(compareScans);
  const latest = releasesOf(markers).flatMap((release) => {
    const scan = scans.find((one) => one.releaseId === release.id);
    return scan ? [{ release, scan }] : [];
  });
  const rows = new Map<string, { finding: SecurityFinding; releaseIds: Set<string> }>();
  let isLoading = false;
  for (const { release, scan } of latest) {
    const findings = security.findingsOf(scan.id);
    if (!findings) isLoading = true;
    for (const finding of findings ?? []) {
      const key = findingKey(finding);
      const row = rows.get(key) ?? { finding, releaseIds: new Set<string>() };
      row.finding = finding;
      row.releaseIds.add(release.id);
      rows.set(key, row);
    }
  }
  return {
    releases: latest.map(({ release }) => release),
    findings: [...rows]
      .map(([key, row]) => ({ key, ...row }))
      .sort((a, b) => compareFindings(a.finding, b.finding)),
    isLoading,
  };
}
