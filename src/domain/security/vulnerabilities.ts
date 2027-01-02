/**
 * Each vulnerability once, with everywhere it was found: one is often in
 * several packages, services and releases at the same time.
 *
 * Pure: no React, no store.
 */
import type { Milestone } from '../timeline/milestones.ts';
import { isShipped, releasesOf } from '../timeline/releases.ts';
import { compareScans } from './releaseSecurity.ts';
import {
  compareFindings,
  findingKey,
  type SecurityDocument,
  type SecurityFinding,
  type SecurityScan,
  type TrackedService,
} from './securityTypes.ts';

/** A finding of a service, whichever releases have it. */
export interface Occurrence {
  service: TrackedService;
  /** findingKey */
  key: string;
  /** As last reported. */
  finding: SecurityFinding;
  /** The releases whose latest scan reports it, the latest scanned first. */
  releaseIds: string[];
  /** A release that is in use, or is still to ship, has it. */
  isCurrent: boolean;
}

export interface VulnerabilityPlace {
  service: TrackedService;
  /** The latest scanned first. */
  releaseIds: string[];
  /** One for each package. */
  findings: SecurityFinding[];
}

export interface Vulnerability {
  /** "CVE-2026-1234" */
  id: string;
  /** Where it is worst. */
  finding: SecurityFinding;
  places: VulnerabilityPlace[];
  isCurrent: boolean;
}

/** Scans of past releases are looked through up to this many in all, newest
 * first: each is fetched to be read. Those of current ones always are. */
export const MAX_SCANS_READ = 50;

/** The scans that say where a service stands: of the release that shipped
 * last, and of those to come. A newer scan of an older release does not. */
function currentScans(
  latest: readonly SecurityScan[],
  markers: readonly Milestone[],
): Set<SecurityScan> {
  const releases = releasesOf(markers);
  const order = new Map(releases.map((release, index) => [release.id, index]));
  const shipped = new Set(releases.filter(isShipped).map((release) => release.id));
  const byService = new Map<string, SecurityScan[]>();
  for (const scan of latest) {
    byService.set(scan.serviceId, [...(byService.get(scan.serviceId) ?? []), scan]);
  }
  const current = new Set<SecurityScan>();
  for (const scans of byService.values()) {
    const known = scans.filter((scan) => order.has(scan.releaseId));
    // With its releases gone, the newest scan is all there is to go by.
    if (known.length === 0) current.add(scans[0]);
    const [inUse] = known
      .filter((scan) => shipped.has(scan.releaseId))
      .sort((a, b) => order.get(b.releaseId)! - order.get(a.releaseId)!);
    for (const scan of known) {
      if (scan === inUse || !shipped.has(scan.releaseId)) current.add(scan);
    }
  }
  return current;
}

/** Every finding of every service, most severe first. `isLoading` while some
 * scans have yet to arrive, which asking brings about. */
export function occurrencesOf(
  security: SecurityDocument,
  markers: readonly Milestone[],
): {
  occurrences: Occurrence[];
  isLoading: boolean;
  /** Some older scans were not looked through. */
  isCut: boolean;
} {
  const services = new Map(security.services.map((service) => [service.id, service]));
  // A release stands for the latest scan it has of a service.
  const seen = new Set<string>();
  const latest = [...security.scans].sort(compareScans).filter((scan) => {
    const key = `${scan.serviceId}|${scan.releaseId}`;
    return services.has(scan.serviceId) && !seen.has(key) && seen.add(key);
  });
  const current = currentScans(latest, markers);
  let room = MAX_SCANS_READ - current.size;
  const read = latest.filter((scan) => current.has(scan) || room-- > 0);
  const found = new Map<string, Occurrence>();
  let isLoading = false;
  for (const scan of read) {
    const findings = security.findingsOf(scan.id);
    if (!findings) isLoading = true;
    for (const finding of findings ?? []) {
      const key = findingKey(finding);
      const at = `${scan.serviceId}|${key}`;
      const held = found.get(at) ?? {
        service: services.get(scan.serviceId)!,
        key,
        finding,
        releaseIds: [],
        isCurrent: false,
      };
      found.set(at, held);
      held.releaseIds.push(scan.releaseId);
      held.isCurrent ||= current.has(scan);
    }
  }
  return {
    occurrences: [...found.values()].sort((a, b) => compareFindings(a.finding, b.finding)),
    isLoading,
    isCut: read.length < latest.length,
  };
}

/** Occurrences by the vulnerability they are of, in the order they come. */
export function byVulnerability<T extends Occurrence>(occurrences: readonly T[]): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const one of occurrences) {
    const held = found.get(one.finding.id);
    if (held) held.push(one);
    else found.set(one.finding.id, [one]);
  }
  return found;
}

/** All of them, or only `id`. */
export function vulnerabilitiesOf(
  security: SecurityDocument,
  markers: readonly Milestone[],
  id?: string,
): { vulnerabilities: Vulnerability[]; isLoading: boolean } {
  const { occurrences, isLoading } = occurrencesOf(security, markers);
  const wanted = id === undefined ? occurrences : occurrences.filter((o) => o.finding.id === id);
  return {
    vulnerabilities: [...byVulnerability(wanted)].map(([foundId, its]): Vulnerability => {
      const places = new Map<string, VulnerabilityPlace>();
      for (const { service, finding, releaseIds } of its) {
        const place = places.get(service.id) ?? { service, releaseIds: [], findings: [] };
        places.set(service.id, place);
        place.findings.push(finding);
        place.releaseIds = [...new Set([...place.releaseIds, ...releaseIds])];
      }
      return {
        id: foundId,
        finding: its[0].finding,
        places: [...places.values()].sort((a, b) => a.service.name.localeCompare(b.service.name)),
        isCurrent: its.some((one) => one.isCurrent),
      };
    }),
    isLoading,
  };
}
