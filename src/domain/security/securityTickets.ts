/**
 * Tickets for what scans found.
 *
 * A security ticket names its service and the findings it is to fix. Closing
 * it resolves nothing: the next scan does that, or does not, and then says
 * so (`stillReported`). The other way around, a ticket is done once a scan no
 * longer reports any of them (`settledTickets`).
 *
 * Pure: no React, no store.
 */
import { isSecurityItem } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { isClosed, type Workflow } from '../requirements/workflow.ts';
import type { Milestone } from '../timeline/milestones.ts';
import { isShipped } from '../timeline/releases.ts';
import {
  compareScans,
  decisionKey,
  type ReleaseSecurity,
  standingDecisions,
} from './releaseSecurity.ts';
import { findingKey, packageOfKey, type SecurityDocument } from './securityTypes.ts';

/** A finding in a service. */
export interface FindingRef {
  serviceId: string;
  /** findingKey */
  key: string;
}

/** A ticket to be made, or findings to be added to one that is open. */
export interface TicketPlan {
  serviceId: string;
  packageNames: string[];
  keys: string[];
  /** The open ticket for that service and package, when there is one. */
  addTo?: RequirementItem;
}

const refOf = ({ serviceId, key }: FindingRef) => `${serviceId}|${key}`;

/** The security tickets, by the findings they name. */
export function ticketsByFinding(
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes'>,
): (ref: FindingRef) => readonly RequirementItem[] {
  const tickets = new Map<string, RequirementItem[]>();
  for (const item of securityTickets(doc)) {
    for (const key of item.securityFindings ?? []) {
      const ref = refOf({ serviceId: item.securityServiceId!, key });
      tickets.set(ref, [...(tickets.get(ref) ?? []), item]);
    }
  }
  return (ref) => tickets.get(refOf(ref)) ?? [];
}

/** The security tickets that say which service they are for. */
export const securityTickets = (
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes'>,
): RequirementItem[] =>
  doc.items.filter((item) => item.securityServiceId && isSecurityItem(doc, item));

/**
 * What to do with the findings chosen: a ticket for each service and package,
 * since one upgrade often fixes several, or one for each service. Findings
 * an open ticket already names are left out, and new ones of a package that
 * has an open ticket go to that ticket.
 */
export function planTickets(
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes'>,
  workflow: Workflow,
  chosen: readonly FindingRef[],
  combine: 'package' | 'service' = 'package',
): TicketPlan[] {
  const open = securityTickets(doc).filter((item) => !isClosed(workflow, item));
  const plans = new Map<string, TicketPlan>();
  for (const { serviceId, key } of chosen) {
    const here = open.filter((item) => item.securityServiceId === serviceId);
    if (here.some((item) => item.securityFindings?.includes(key))) continue;
    const packageName = packageOfKey(key);
    const addTo = here.find((item) =>
      item.securityFindings?.some((other) => packageOfKey(other) === packageName),
    );
    const group = addTo
      ? `add|${addTo.id}`
      : combine === 'service'
        ? serviceId
        : `${serviceId}|${packageName}`;
    let plan = plans.get(group);
    if (!plan) {
      plan = { serviceId, packageNames: [], keys: [], ...(addTo ? { addTo } : {}) };
      plans.set(group, plan);
    }
    if (!plan.packageNames.includes(packageName)) plan.packageNames.push(packageName);
    if (!plan.keys.includes(key)) plan.keys.push(key);
  }
  return [...plans.values()];
}

/** What a ticket is called until someone renames it. A document that uses the
 * ticket keeps a copy of its title, so it names no vulnerability. */
export const ticketTitle = (plan: TicketPlan, serviceName: string): string =>
  plan.packageNames.length === 1
    ? `Upgrade ${plan.packageNames[0]} in ${serviceName}`
    : `Upgrade ${plan.packageNames.length} packages in ${serviceName}`;

/**
 * Whether scans say there is nothing left to fix, for each ticket: its
 * service's latest scan no longer reports what it covers, leaving aside what
 * was said not to affect the service.
 *
 * For a ticket that is to ship in a release still to come, that is the latest
 * scan for that release: another release without the vulnerability does not
 * fix this one. False until the scan is there to tell by.
 */
function settledIn(
  security: SecurityDocument,
  markers: readonly Milestone[],
): (item: RequirementItem) => boolean {
  const standing = standingDecisions(security.decisions, Number.POSITIVE_INFINITY);
  const scans = [...security.scans].sort(compareScans);
  const toCome = new Set(
    markers.filter((one) => one.type === 'release' && !isShipped(one)).map((one) => one.id),
  );
  return (item) => {
    const serviceId = item.securityServiceId;
    const keys = item.securityFindings ?? [];
    if (!serviceId || keys.length === 0) return false;
    const target = item.releaseId && toCome.has(item.releaseId) ? item.releaseId : undefined;
    const scan = scans.find(
      (one) => one.serviceId === serviceId && (!target || one.releaseId === target),
    );
    const found = scan && security.findingsOf(scan.id);
    if (!found) return false;
    const reported = new Set(found.map(findingKey));
    return (
      keys.some((key) => !reported.has(key)) &&
      keys.every(
        (key) =>
          !reported.has(key) ||
          standing.get(decisionKey(serviceId, key))?.status === 'not-affected',
      )
    );
  };
}

/** Open tickets that scans say have nothing left to fix. */
export function settledTickets(
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes'>,
  workflow: Workflow,
  security: SecurityDocument,
  markers: readonly Milestone[],
): RequirementItem[] {
  return securityTickets(doc)
    .filter((item) => !isClosed(workflow, item))
    .filter(settledIn(security, markers));
}

/** Closed tickets with findings the release's scans still report. One that
 * was fixed in a later release is not among them: what shipped before still
 * has the vulnerability, and the ticket is done. */
export function stillReported(
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes'>,
  workflow: Workflow,
  release: ReleaseSecurity,
  security: SecurityDocument,
  markers: readonly Milestone[],
): { item: RequirementItem; keys: string[] }[] {
  const isSettled = settledIn(security, markers);
  const reported = new Set(
    release.services.flatMap(({ service, outstanding }) =>
      outstanding.map(({ key }) => refOf({ serviceId: service.id, key })),
    ),
  );
  return securityTickets(doc)
    .filter((item) => isClosed(workflow, item))
    .filter((item) => !isSettled(item))
    .map((item) => ({
      item,
      keys: (item.securityFindings ?? []).filter((key) =>
        reported.has(refOf({ serviceId: item.securityServiceId!, key })),
      ),
    }))
    .filter(({ keys }) => keys.length > 0);
}
