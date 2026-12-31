/**
 * What a ticket's merge requests are waiting for.
 *
 * The workspace's store asks GitLab (store/src/v2/gitlabRoutes.ts) and
 * answers with states and counts, never titles or what anyone wrote. This
 * turns an answer into the few words shown on a ticket.
 *
 * Pure: no React, no store.
 */
import type { ItemLink } from './itemLinks.ts';

export interface MergeRequestStatus {
  state: 'opened' | 'merged' | 'closed';
  draft: boolean;
  /** Null when it has none, or the token may not see it. */
  pipeline: 'failed' | 'running' | 'passed' | null;
  conflicts: boolean;
  /** GitLab would merge it now. */
  mergeable: boolean;
  unresolvedThreads: number;
  /** Reviewers who asked for changes, by name. */
  changesRequestedBy: string[];
  /** Approvals still missing. Null when GitLab does not say. */
  approvalsLeft: number | null;
}

/** Why there is no status: GitLab did not answer, or the workspace's token
 * may not see that merge request. */
export type MergeRequestProblem = 'unreachable' | 'not-found';

export interface MergeRequestAnswer {
  /** The link's address, as it is on the ticket. */
  url: string;
  status: MergeRequestStatus | null;
  problem?: MergeRequestProblem;
  /** When GitLab said so, as an ISO instant. */
  checkedAt?: string;
}

/** Answers by address. */
export type MergeRequestAnswers = ReadonlyMap<string, MergeRequestAnswer>;

export const NO_ANSWERS: MergeRequestAnswers = new Map();

export type IssueKind =
  | 'blocked'
  | 'pipeline'
  | 'conflicts'
  | 'changes'
  | 'threads'
  | 'approvals'
  | 'merged'
  | 'left-over';

/** Something a ticket needs before it can move. */
export interface TicketIssue {
  kind: IssueKind;
  /** `stop`: it cannot go on until this is dealt with. */
  tone: 'stop' | 'wait';
  label: string;
  /** How much of it there is, for a total: threads, or 1. */
  count: number;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (list: readonly string[]) =>
  list.length <= 2 ? list.join(' and ') : `${list[0]} and ${list.length - 1} others`;

/** What an open merge request needs, worst first. */
export function mergeRequestIssues(status: MergeRequestStatus): TicketIssue[] {
  if (status.state !== 'opened') return [];
  const issues: TicketIssue[] = [];
  if (status.pipeline === 'failed') {
    issues.push({ kind: 'pipeline', tone: 'stop', label: 'Pipeline failed', count: 1 });
  }
  if (status.conflicts) {
    issues.push({ kind: 'conflicts', tone: 'stop', label: 'Merge conflicts', count: 1 });
  }
  if (status.changesRequestedBy.length > 0) {
    issues.push({
      kind: 'changes',
      tone: 'wait',
      label: `Changes requested by ${names(status.changesRequestedBy)}`,
      count: 1,
    });
  }
  if (status.unresolvedThreads > 0) {
    issues.push({
      kind: 'threads',
      tone: 'wait',
      label: plural(status.unresolvedThreads, 'unresolved thread'),
      count: status.unresolvedThreads,
    });
  }
  // Nobody is asked to approve a draft yet.
  if (!status.draft && (status.approvalsLeft ?? 0) > 0) {
    issues.push({
      kind: 'approvals',
      tone: 'wait',
      label: `Needs ${plural(status.approvalsLeft!, 'more approval')}`,
      count: 1,
    });
  }
  return issues;
}

/** Something was merged and nothing is still open: the ticket's own work is
 * in, whatever its status says. */
export const isMergedThroughout = (statuses: readonly MergeRequestStatus[]): boolean =>
  statuses.some((status) => status.state === 'merged') &&
  statuses.every((status) => status.state !== 'opened');

/** What to say about a merge request that needs nothing. */
export function mergeRequestState(status: MergeRequestStatus): string {
  if (status.state === 'merged') return 'Merged';
  if (status.state === 'closed') return 'Closed without merging';
  if (status.draft) return 'Draft';
  if (status.pipeline === 'running') return 'Pipeline running';
  return status.mergeable ? 'Ready to merge' : 'Open';
}

/** Nothing is in its way: someone only has to merge it. */
export const isReadyToMerge = (status: MergeRequestStatus): boolean =>
  mergeRequestIssues(status).length === 0 && mergeRequestState(status) === 'Ready to merge';

export const describeProblem = (problem: MergeRequestProblem | undefined): string =>
  problem === 'not-found'
    ? "The workspace's token can't see this merge request"
    : "GitLab didn't answer";

/** The answers for a ticket's links, in the links' order. */
export function answersFor(
  links: readonly ItemLink[] | undefined,
  answers: MergeRequestAnswers,
): { link: ItemLink; answer: MergeRequestAnswer }[] {
  return (links ?? []).flatMap((link) => {
    const answer = answers.get(link.url);
    return answer ? [{ link, answer }] : [];
  });
}
