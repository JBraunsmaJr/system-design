import { GitPullRequest } from 'lucide-react';
import { describeLink, type ItemLink } from '../../../domain/requirements/itemLinks';
import {
  describeProblem,
  type MergeRequestAnswers,
  mergeRequestIssues,
  mergeRequestState,
} from '../../../domain/requirements/mergeRequests';

/**
 * A ticket's merge requests, each with what it is waiting for. One GitLab
 * has not been asked about, or that is somewhere else, is only named.
 */
export function MergeRequestLines({
  links,
  answers,
  isLinkedByTitle,
}: {
  links: readonly ItemLink[] | undefined;
  answers: MergeRequestAnswers;
  /** Whether a link is there for the title, to say so. */
  isLinkedByTitle?: (url: string) => boolean;
}) {
  const requests = (links ?? []).filter((link) => describeLink(link).kind === 'pull-request');
  if (requests.length === 0) return null;
  return (
    <span className="merge-requests">
      {requests.map((link) => {
        const answer = answers.get(link.url);
        const issues = answer?.status ? mergeRequestIssues(answer.status) : [];
        return (
          <span key={link.id} className="merge-requests__one">
            <span className="merge-requests__name">
              <GitPullRequest size={12} aria-hidden="true" />
              {describeLink(link).label}
              {answer?.status?.draft && issues.length > 0 && ' (draft)'}
            </span>
            {issues.map((issue) => (
              <span key={issue.kind} className={`scrum-issue scrum-issue--${issue.tone}`}>
                {issue.label}
              </span>
            ))}
            {answer?.status && issues.length === 0 && (
              <span className="merge-requests__state">{mergeRequestState(answer.status)}</span>
            )}
            {answer && !answer.status && (
              <span className="merge-requests__state">{describeProblem(answer.problem)}</span>
            )}
            {isLinkedByTitle?.(link.url) && (
              <span className="merge-requests__state">Linked by its title</span>
            )}
          </span>
        );
      })}
    </span>
  );
}
