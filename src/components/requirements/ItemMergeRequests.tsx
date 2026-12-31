import { useEffect, useMemo } from 'react';
import { describeLink } from '../../domain/requirements/itemLinks';
import { answersFor } from '../../domain/requirements/mergeRequests';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { resolveStatus } from '../../domain/requirements/workflow';
import { hasMergeRequest } from '../../domain/timeline/boardMergeRequests';
import { MergeRequestLines } from '../timeline/scrum/MergeRequestLines';
import { useAskAbout } from '../timeline/scrum/useMergeRequests';
import { isTheWorkspaces, useItemPlace } from './itemPlaceContext';
import { useWorkspaceMergeRequests } from './mergeRequestsContext';
import { useWorkflow } from './workflowContext';

/**
 * What a ticket's merge requests are waiting for, wherever the ticket is
 * shown in full. Nothing for one that is not the workspace's, or while
 * nothing is known.
 */
export function ItemMergeRequests({
  item,
  asks = true,
}: {
  item: RequirementItem;
  /** Whether showing it has GitLab asked. Not for one of a list of cards,
   * which are asked about together (AskAboutCards). */
  asks?: boolean;
}) {
  const workflow = useWorkflow();
  const place = useItemPlace();
  const mergeRequests = useWorkspaceMergeRequests();
  const isShown = isTheWorkspaces(item, place) && hasMergeRequest(item);

  // When the ticket is opened, and again when a link is added.
  const requestUrls = (item.links ?? [])
    .filter((link) => describeLink(link).kind === 'pull-request')
    .map((link) => link.url)
    .join(' ');
  const check = mergeRequests?.check;
  useEffect(() => {
    if (asks && isShown && requestUrls !== '') check?.([item.id]);
  }, [asks, isShown, check, requestUrls, item.id]);

  if (!mergeRequests?.connected || !isShown) return null;
  const { answers, isLinkedByTitle } = mergeRequests;
  // Not on every card of a list.
  const problem = asks ? mergeRequests.problem : null;
  const known = answersFor(item.links, answers).map(({ link }) => link);
  if (known.length === 0 && !problem) return null;
  // Said when the last to move it was GitLab, so nobody wonders who did.
  const lastMove = item.history?.findLast((entry) => entry.field === 'status');
  const movedByGitlab =
    lastMove?.by?.id === 'gitlab' && typeof lastMove.to === 'string' ? lastMove : null;
  return (
    <div className="item-merge-requests">
      <span className="requirement-detail-modal__desc-label">Merge requests in GitLab</span>
      {problem && <p className="scrum-issue scrum-issue--wait">{problem}</p>}
      <MergeRequestLines
        links={known}
        answers={answers}
        isLinkedByTitle={(url) => isLinkedByTitle(item.id, url)}
      />
      {movedByGitlab && (
        <p className="merge-requests__moved">
          {movedByGitlab.by!.name} moved this to{' '}
          {resolveStatus(workflow, movedByGitlab.to as string).label} on{' '}
          {new Date(movedByGitlab.at).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })}
          .
        </p>
      )}
    </div>
  );
}

const NOBODY: RequirementItem[] = [];

/**
 * Has GitLab asked about the cards of a list whose merge requests nothing is
 * known of, all in one go. What is known is shown as it is: there can be
 * hundreds, and each costs GitLab a few questions. Draws nothing, and is a
 * component so that an answer does not draw the whole list again.
 */
export function AskAboutCards({ items }: { items: readonly RequirementItem[] }) {
  const place = useItemPlace();
  const mergeRequests = useWorkspaceMergeRequests();
  const answers = mergeRequests?.isLoaded ? mergeRequests.answers : null;
  const unknown = useMemo(
    () =>
      answers
        ? items.filter(
            (item) =>
              isTheWorkspaces(item, place) &&
              item.links?.some(
                (link) => describeLink(link).kind === 'pull-request' && !answers.has(link.url),
              ),
          )
        : NOBODY,
    [answers, items, place],
  );
  useAskAbout(mergeRequests ?? undefined, unknown);
  return null;
}
