/**
 * Each vulnerability once, with everywhere it was found: one is often in
 * several packages, services and releases at the same time.
 *
 * Pure: no React, no store.
 */
import { compareScans } from './releaseSecurity.ts';
import {
  compareFindings,
  findingKey,
  type SecurityDocument,
  type SecurityFinding,
  type TrackedService,
} from './securityTypes.ts';

export interface VulnerabilityPlace {
  service: TrackedService;
  /** The releases whose latest scan reports it, the latest scanned first. */
  releaseIds: string[];
  /** One for each package, as last reported. */
  findings: SecurityFinding[];
}

export interface Vulnerability {
  /** "CVE-2026-1234" */
  id: string;
  /** Where it is worst. */
  finding: SecurityFinding;
  places: VulnerabilityPlace[];
  /** The latest scan of one of the services still reports it. */
  isCurrent: boolean;
}

/** Scans looked through at most, newest first: each is fetched to be read. */
export const MAX_SCANS_READ = 50;

/** All of them, or only `id`. `isLoading` while some scans have yet to
 * arrive, which asking brings about. */
export function vulnerabilitiesOf(
  security: SecurityDocument,
  id?: string,
): { vulnerabilities: Vulnerability[]; isLoading: boolean } {
  const services = new Map(security.services.map((service) => [service.id, service]));
  // A release stands for the latest scan it has of a service.
  const seen = new Set<string>();
  const scans = [...security.scans]
    .sort(compareScans)
    .filter((scan) => {
      const key = `${scan.serviceId}|${scan.releaseId}`;
      return services.has(scan.serviceId) && !seen.has(key) && seen.add(key);
    })
    .slice(0, MAX_SCANS_READ);
  const latest = new Set<string>();
  const found = new Map<string, { places: Map<string, VulnerabilityPlace>; isCurrent: boolean }>();
  let isLoading = false;
  for (const scan of scans) {
    const isLatest = !latest.has(scan.serviceId);
    latest.add(scan.serviceId);
    const findings = security.findingsOf(scan.id);
    if (!findings) isLoading = true;
    for (const finding of findings ?? []) {
      if (id !== undefined && finding.id !== id) continue;
      const held = found.get(finding.id) ?? {
        places: new Map<string, VulnerabilityPlace>(),
        isCurrent: false,
      };
      found.set(finding.id, held);
      held.isCurrent ||= isLatest;
      const place = held.places.get(scan.serviceId) ?? {
        service: services.get(scan.serviceId)!,
        releaseIds: [],
        findings: [],
      };
      held.places.set(scan.serviceId, place);
      if (!place.releaseIds.includes(scan.releaseId)) place.releaseIds.push(scan.releaseId);
      if (!place.findings.some((one) => findingKey(one) === findingKey(finding))) {
        place.findings.push(finding);
      }
    }
  }
  const vulnerabilities = [...found].map(([foundId, { places, isCurrent }]): Vulnerability => {
    const all = [...places.values()];
    const [finding] = all.flatMap((place) => place.findings).sort(compareFindings);
    return {
      id: foundId,
      finding,
      places: all.sort((a, b) => a.service.name.localeCompare(b.service.name)),
      isCurrent,
    };
  });
  return {
    vulnerabilities: vulnerabilities.sort((a, b) => compareFindings(a.finding, b.finding)),
    isLoading,
  };
}
