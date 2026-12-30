import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../../common/components/button/Button';
import { describeAgo } from '../../../collab/trusted/adminOverview';
import type { RequirementItem } from '../../../domain/requirements/requirementsTypes';
import type { MergeRequests } from './useMergeRequests';

/** GitLab having called this recently, what is shown is up to date. As the
 * store has it. */
const CALLS_COUNT_FOR_MS = 3 * 24 * 60 * 60_000;

/** How up to date these tickets' merge requests are, and Refresh, which
 * asks GitLab about all of them for everyone. */
export function GitlabStatus({
  mergeRequests,
  items,
}: {
  mergeRequests: MergeRequests;
  items: readonly Pick<RequirementItem, 'id' | 'links'>[];
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  const { answers, checking, problem, webhook } = mergeRequests;
  const calledAt = webhook?.calledAt ? Date.parse(webhook.calledAt) : null;
  const isCalling = calledAt !== null && now - calledAt < CALLS_COUNT_FOR_MS;
  // The oldest: opening one ticket does not make the rest new.
  const times = items.flatMap((item) =>
    (item.links ?? []).flatMap((link) => answers.get(link.url)?.checkedAt ?? []),
  );
  const oldest = times.length > 0 ? times.reduce((a, b) => (a < b ? a : b)) : null;
  const ago = (at: string) => describeAgo(at, new Date(now));
  let text = '';
  if (checking) text = 'Asking GitLab...';
  else if (problem) text = problem;
  else if (isCalling) text = `Live from GitLab, last event ${ago(webhook!.calledAt!)}`;
  else if (oldest) text = `GitLab checked ${ago(oldest)}`;
  return (
    <span className="gitlab-status">
      <span
        className={!checking && problem ? 'scrum-issue scrum-issue--wait' : 'gitlab-status__text'}
        role="status"
        title={
          isCalling && oldest
            ? `GitLab says when a merge request changes. The one asked about longest ago: ${ago(oldest)}.`
            : undefined
        }
      >
        {text}
      </span>
      <Button
        variant="secondary"
        size="sm"
        icon={<RefreshCw size={12} />}
        disabled={checking}
        title="Ask GitLab about these tickets' merge requests again, for everyone"
        onClick={() =>
          mergeRequests.check(
            items.map((item) => item.id),
            { fresh: true, search: true },
          )
        }
      >
        Refresh
      </Button>
    </span>
  );
}
