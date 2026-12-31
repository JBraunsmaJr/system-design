import { GitPullRequest } from 'lucide-react';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { isOpen } from '../../domain/requirements/workflow';
import { mergeRequestBadge } from '../../domain/timeline/boardMergeRequests';
import { useItemMergeRequests } from './useItemMergeRequests';
import { useWorkflow } from './workflowContext';

/**
 * The worst an open ticket's merge requests are waiting for, in a line: on
 * the board, and in the lists of tickets. Nothing where nobody has to do
 * anything about them, or `otherwise`.
 */
export function MergeRequestBadge({
  item,
  iconOnly = false,
  otherwise = null,
}: {
  item: RequirementItem;
  /** For where there is no room for words. */
  iconOnly?: boolean;
  otherwise?: React.ReactNode;
}) {
  const workflow = useWorkflow();
  const mergeRequests = useItemMergeRequests(item);
  const badge =
    mergeRequests && isOpen(workflow, item) ? mergeRequestBadge(item, mergeRequests.answers) : null;
  if (!badge) return otherwise;
  const text = badge.more > 0 ? `${badge.label} +${badge.more} more` : badge.label;
  return (
    <span
      className={`merge-request-badge is-${badge.tone}`}
      title={badge.detail}
      {...(iconOnly ? { role: 'img', 'aria-label': text } : {})}
    >
      <GitPullRequest size={11} aria-hidden="true" />
      {!iconOnly && <span className="merge-request-badge__text">{text}</span>}
    </span>
  );
}
