/**
 * What the board says about its cards' merge requests, and which of them
 * GitLab is asked about.
 *
 * Pure: no React, no store.
 */
import { describeLink } from '../requirements/itemLinks.ts';
import {
  answersFor,
  isMergedThroughout,
  isReadyToMerge,
  type MergeRequestAnswers,
  mergeRequestIssues,
  mergeRequestState,
} from '../requirements/mergeRequests.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { isOpen, type Workflow } from '../requirements/workflow.ts';
import { computeSprintDateRanges, type ProgramIncrement } from './programIncrements.ts';

export const mergeRequestCount = (item: Pick<RequirementItem, 'links'>): number =>
  (item.links ?? []).filter((link) => describeLink(link).kind === 'pull-request').length;

export const hasMergeRequest = (item: Pick<RequirementItem, 'links'>): boolean =>
  mergeRequestCount(item) > 0;

/**
 * The tickets the board asks about: open ones with a merge request in a
 * sprint that has started. Work planned for later has seldom any, and each
 * merge request costs GitLab a few questions.
 */
export function boardMergeRequestItems(
  requirements: RequirementsDocument,
  programIncrements: readonly ProgramIncrement[],
  workflow: Workflow,
  today: string,
): RequirementItem[] {
  const started = new Set(
    programIncrements.flatMap((pi) =>
      computeSprintDateRanges(pi)
        .filter((range) => range.startDate <= today)
        .map((range) => range.sprintId),
    ),
  );
  return requirements.items.filter(
    (item) =>
      item.sprintId !== undefined &&
      started.has(item.sprintId) &&
      isOpen(workflow, item) &&
      hasMergeRequest(item),
  );
}

/** What is to be done about an open ticket's merge requests, to filter and
 * sort by. In the order they are worth looking at. */
export const MERGE_REQUEST_NEEDS = ['blocked', 'waiting', 'merged', 'ready', 'none'] as const;
export type MergeRequestNeed = (typeof MERGE_REQUEST_NEEDS)[number];

export interface MergeRequestBadge {
  need: MergeRequestNeed;
  tone: 'stop' | 'wait' | 'ready';
  /** The most serious thing, in a few words. */
  label: string;
  /** How many more there are. */
  more: number;
  /** All of it, a merge request a line. */
  detail: string;
}

/** What an open ticket's card says. Null when there is nothing to do about
 * its merge requests: a card says what needs someone, not that all is well. */
export function mergeRequestBadge(
  item: Pick<RequirementItem, 'links'>,
  answers: MergeRequestAnswers,
): MergeRequestBadge | null {
  const known = answersFor(item.links, answers).flatMap(({ link, answer }) =>
    answer.status ? [{ name: describeLink(link).label, status: answer.status }] : [],
  );
  if (known.length === 0) return null;
  const detail = known
    .map(({ name, status }) => {
      const issues = mergeRequestIssues(status).map((issue) => issue.label);
      return `${name}: ${issues.length > 0 ? issues.join(', ') : mergeRequestState(status)}`;
    })
    .join('\n');
  const statuses = known.map(({ status }) => status);
  const issues = statuses.flatMap(mergeRequestIssues);
  if (issues.length > 0) {
    const worst = issues.find((issue) => issue.tone === 'stop') ?? issues[0];
    const need = worst.tone === 'stop' ? 'blocked' : 'waiting';
    return { need, tone: worst.tone, label: worst.label, more: issues.length - 1, detail };
  }
  if (isMergedThroughout(statuses)) {
    return { need: 'merged', tone: 'wait', label: 'Merged', more: 0, detail };
  }
  const open = statuses.filter((status) => status.state === 'opened');
  return open.length > 0 && open.every(isReadyToMerge)
    ? { need: 'ready', tone: 'ready', label: 'Ready to merge', more: 0, detail }
    : null;
}

/** What an open ticket's merge requests need: the badge's own answer, or
 * that it has none. Null where there is nothing to do about them, or nothing
 * is known yet. */
export const mergeRequestNeed = (
  item: Pick<RequirementItem, 'links'>,
  answers: MergeRequestAnswers,
): MergeRequestNeed | null =>
  hasMergeRequest(item) ? (mergeRequestBadge(item, answers)?.need ?? null) : 'none';
