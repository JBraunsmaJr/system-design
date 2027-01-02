/**
 * The findings of a whole workspace, and which of them to show.
 *
 * Pure: no React, no store.
 */
import type { RequirementItem } from '../requirements/requirementsTypes.ts';
import { decisionKey, standingDecisions } from './releaseSecurity.ts';
import type { FindingRef } from './securityTickets.ts';
import type {
  DecisionStatus,
  SecurityDecision,
  SecurityDocument,
  Severity,
} from './securityTypes.ts';
import type { Occurrence } from './vulnerabilities.ts';

export type FindingsShown = 'outstanding' | 'resolved' | 'all';

/** What is chosen of each; nothing chosen is any of them. */
export interface FindingsFilter {
  shown: FindingsShown;
  search: string;
  severities: readonly Severity[];
  serviceIds: readonly string[];
  releaseIds: readonly string[];
  statuses: readonly DecisionStatus[];
  /** With a ticket, without one, or either. */
  hasTicket: boolean | null;
}

export const NO_FINDINGS_FILTER: FindingsFilter = {
  shown: 'outstanding',
  search: '',
  severities: [],
  serviceIds: [],
  releaseIds: [],
  statuses: [],
  hasTicket: null,
};

/** A finding with what is being done about it. */
export interface ListedFinding extends Occurrence {
  status: DecisionStatus;
  decision?: SecurityDecision;
  isReviewDue: boolean;
  tickets: readonly RequirementItem[];
}

/** Of services that are not archived. `today` is YYYY-MM-DD. */
export function listFindings(
  occurrences: readonly Occurrence[],
  security: Pick<SecurityDocument, 'decisions'>,
  ticketsOf: (ref: FindingRef) => readonly RequirementItem[],
  today: string,
): ListedFinding[] {
  const standing = standingDecisions(security.decisions, Number.POSITIVE_INFINITY);
  return occurrences
    .filter((one) => !one.service.archivedAt)
    .map((one): ListedFinding => {
      const decision = standing.get(decisionKey(one.service.id, one.key));
      const decided = decision && decision.status !== 'open' ? decision : undefined;
      return {
        ...one,
        status: decided?.status ?? 'open',
        ...(decided ? { decision: decided } : {}),
        isReviewDue: !!decided?.reviewOn && decided.reviewOn < today,
        tickets: ticketsOf({ serviceId: one.service.id, key: one.key }),
      };
    });
}

export function filterFindings(
  findings: readonly ListedFinding[],
  filter: FindingsFilter,
): ListedFinding[] {
  const words = filter.search.toLowerCase().split(/\s+/).filter(Boolean);
  const any = <T>(chosen: readonly T[], value: T) => chosen.length === 0 || chosen.includes(value);
  return findings.filter((one) => {
    if (filter.shown === 'resolved' && one.isCurrent) return false;
    if (filter.shown === 'outstanding') {
      if (!one.isCurrent) return false;
      // Asked for by name, what does not affect a service is shown too.
      if (one.status === 'not-affected' && filter.statuses.length === 0) return false;
    }
    if (!any(filter.severities, one.finding.severity)) return false;
    if (!any(filter.serviceIds, one.service.id) || !any(filter.statuses, one.status)) return false;
    if (
      filter.releaseIds.length > 0 &&
      !one.releaseIds.some((id) => filter.releaseIds.includes(id))
    )
      return false;
    if (filter.hasTicket !== null && filter.hasTicket !== one.tickets.length > 0) return false;
    const { id, packageName, title } = one.finding;
    const said = `${id} ${packageName} ${title} ${one.service.name}`.toLowerCase();
    return words.every((word) => said.includes(word));
  });
}
