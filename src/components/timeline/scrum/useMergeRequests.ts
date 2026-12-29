import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrustedStoreClient } from '../../../collab/trusted/trustedStoreClient';
import {
  type MergeRequestAnswer,
  type MergeRequestAnswers,
  NO_ANSWERS,
} from '../../../domain/requirements/mergeRequests';
import type { RequirementItem } from '../../../domain/requirements/requirementsTypes';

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
 * calls `check`: nothing here polls. Without a client or a workspace there
 * is nothing to ask. */
export function useMergeRequests(
  client: TrustedStoreClient | null,
  workspaceId: string | null,
): MergeRequests {
  const [connected, setConnected] = useState(false);
  const [answers, setAnswers] = useState<MergeRequestAnswers>(NO_ANSWERS);
  const [pending, setPending] = useState(0);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Another workspace's are not this one's.
  const [askedOf, setAskedOf] = useState(workspaceId);
  if (askedOf !== workspaceId) {
    setAskedOf(workspaceId);
    setConnected(false);
    setAnswers(NO_ANSWERS);
    setCheckedAt(null);
    setProblem(null);
  }

  useEffect(() => {
    if (!client || !workspaceId) return;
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
  const current = useRef(workspaceId);
  useEffect(() => {
    current.current = workspaceId;
  }, [workspaceId]);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const check = useCallback(
    (itemIds: readonly string[], fresh = false) => {
      if (!client || !workspaceId || !connected || itemIds.length === 0) return;
      setPending((n) => n + 1);
      client
        .mergeRequests(workspaceId, itemIds, fresh)
        .then(
          (reply) => {
            if (!isMounted.current || current.current !== workspaceId) return;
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

/** Answers older than this are asked for again when someone comes back to
 * the page. */
const STALE_MS = 5 * 60_000;

/**
 * Asks about these tickets' merge requests: when they are first shown, for a
 * ticket that joins them or gains a link later, and on coming back to the
 * page after a while. Never on a timer. `items` must be stable.
 */
export function useAskAbout(
  mergeRequests: MergeRequests | undefined,
  items: readonly Pick<RequirementItem, 'id' | 'links'>[],
): void {
  const check = mergeRequests?.check;
  const connected = mergeRequests?.connected ?? false;
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!check || !connected) return;
    const fresh = items.filter((item) =>
      item.links?.some((link) => !asked.current.has(`${item.id} ${link.url}`)),
    );
    if (fresh.length === 0) return;
    for (const item of fresh) {
      for (const link of item.links ?? []) asked.current.add(`${item.id} ${link.url}`);
    }
    check(fresh.map((item) => item.id));
  }, [check, connected, items]);

  const checkedAt = mergeRequests?.checkedAt ?? null;
  useEffect(() => {
    if (!check || checkedAt === null || items.length === 0) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - checkedAt < STALE_MS) return;
      check(items.map((item) => item.id));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check, checkedAt, items]);
}
