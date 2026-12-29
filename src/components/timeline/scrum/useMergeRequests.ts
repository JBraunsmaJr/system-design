import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrustedStoreClient } from '../../../collab/trusted/trustedStoreClient';
import {
  type MergeRequestAnswer,
  type MergeRequestAnswers,
  NO_ANSWERS,
} from '../../../domain/requirements/mergeRequests';

/** What GitLab says about the merge requests on a workspace's tickets. */
export interface MergeRequests {
  answers: MergeRequestAnswers;
  /** The workspace has a GitLab token, so there is something to ask. */
  connected: boolean;
  checking: boolean;
  /** When GitLab last answered, as a time. */
  checkedAt: number | null;
  /** Why nothing could be asked, in words. */
  problem: string | null;
  /** Asks about these tickets' merge requests. With `fresh`, past what the
   * store remembers from a moment ago. */
  check(itemIds: readonly string[], fresh?: boolean): void;
}

/** GitLab, through the workspace's store. It is asked only when something
 * calls `check`: nothing here polls. */
export function useMergeRequests(client: TrustedStoreClient, workspaceId: string): MergeRequests {
  const [connected, setConnected] = useState(false);
  const [answers, setAnswers] = useState<MergeRequestAnswers>(NO_ANSWERS);
  const [pending, setPending] = useState(0);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let canceled = false;
    client.gitlab(workspaceId).then(
      (state) => {
        if (!canceled) setConnected(state.connected);
      },
      // A store that predates it: there is nothing to ask.
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);

  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const check = useCallback(
    (itemIds: readonly string[], fresh = false) => {
      if (!connected || itemIds.length === 0) return;
      setPending((n) => n + 1);
      client
        .mergeRequests(workspaceId, itemIds, fresh)
        .then(
          (reply) => {
            if (!isMounted.current) return;
            setProblem(reply.problem);
            if (reply.problem) return;
            setCheckedAt(Date.now());
            setAnswers((was) => {
              const next = new Map<string, MergeRequestAnswer>(was);
              for (const answer of reply.mergeRequests) next.set(answer.url, answer);
              return next;
            });
          },
          () => {
            if (isMounted.current) setProblem("The store didn't answer. Try Refresh.");
          },
        )
        .finally(() => {
          if (isMounted.current) setPending((n) => n - 1);
        });
    },
    [client, workspaceId, connected],
  );

  return useMemo(
    () => ({ answers, connected, checking: pending > 0, checkedAt, problem, check }),
    [answers, connected, pending, checkedAt, problem, check],
  );
}
