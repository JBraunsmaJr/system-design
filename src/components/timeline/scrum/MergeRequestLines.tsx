import { GitPullRequest } from 'lucide-react';
import { describeLink, type ItemLink } from '../../../domain/requirements/itemLinks';
import {
  describeProblem,
  isReadyToMerge,
  type MergeRequestAnswer,
  type MergeRequestAnswers,
  mergeRequestIssues,
  mergeRequestState,
} from '../../../domain/requirements/mergeRequests';

/** What GitLab said about one merge request: what it is waiting for, or how
 * it is. */
export function MergeRequestState({ answer }: { answer: MergeRequestAnswer }) {
  const { status, problem } = answer;
  if (!status) return <span className="merge-requests__state">{describeProblem(problem)}</span>;
  const issues = mergeRequestIssues(status);
  if (issues.length === 0) {
    return (
      <span
        className={
          isReadyToMerge(status) ? 'scrum-issue scrum-issue--ready' : 'merge-requests__state'
        }
      >
        {mergeRequestState(status)}
      </span>
    );
  }
  return (
    <>
      {status.draft && <span className="merge-requests__state">Draft</span>}
      {issues.map((issue) => (
        <span key={issue.kind} className={`scrum-issue scrum-issue--${issue.tone}`}>
          {issue.label}
        </span>
      ))}
    </>
  );
}

/**
 * A ticket's merge requests on a card, each with what it is waiting for. One GitLab
 * has not been asked about, or that is somewhere else, is only named.
 */
export function MergeRequestLines({
  links,
  answers,
}: {
  links: readonly ItemLink[] | undefined;
  answers: MergeRequestAnswers;
}) {
  const requests = (links ?? []).filter((link) => describeLink(link).kind === 'pull-request');
  if (requests.length === 0) return null;
  return (
    <span className="merge-requests">
      {requests.map((link) => {
        const answer = answers.get(link.url);
        return (
          <span key={link.id} className="merge-requests__one">
            <span className="merge-requests__name">
              <GitPullRequest size={12} aria-hidden="true" />
              {describeLink(link).label}
            </span>
            {answer && <MergeRequestState answer={answer} />}
          </span>
        );
      })}
    </span>
  );
}
