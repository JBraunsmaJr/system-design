import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  MergeRequestsCheck,
  MergeRequestsReply,
  TrustedStoreClient,
} from '../../../collab/trusted/trustedStoreClient';
import { StoreClientError } from '../../../collab/access/storeErrors';
import {
  type MergeRequestAnswer,
  type MergeRequestAnswers,
  NO_ANSWERS,
} from '../../../domain/requirements/mergeRequests';
import type { RequirementItem } from '../../../domain/requirements/requirementsTypes';

/** What GitLab says about the merge requests on a workspace's tickets. */
export interface MergeRequests {
  answers: MergeRequestAnswers;
  /** The store has said what it knows. */
  isLoaded: boolean;
  /** The workspace has a GitLab token, so there is something to ask. */
  connected: boolean;
  checking: boolean;
  /** Why GitLab could not be asked, in words. */
  problem: string | null;
  /** Null when GitLab is not set up to say when one changes. */
  webhook: { calledAt: string | null } | null;
  /** Whether a ticket's link is there because of the title. */
  isLinkedByTitle(itemId: string, url: string): boolean;
  /** Has the store ask GitLab about these tickets' merge requests, where
   * what it knows is too old. */
  check(itemIds: readonly string[], options?: MergeRequestsCheck): void;
}

/** How often the store is asked what is new. It answers from what it has:
 * GitLab is not asked. */
const POLL_MS = 30_000;

interface Known {
  answers: MergeRequestAnswers;
  problem: string | null;
  webhook: { calledAt: string | null } | null;
  linked: ReadonlySet<string>;
  version: number | null;
}
const NOTHING: Known = {
  answers: NO_ANSWERS,
  problem: null,
  webhook: null,
  linked: new Set(),
  version: null,
};
const pairOf = (itemId: string, url: string) => `${itemId} ${url.toLowerCase()}`;

/** What is known after a reply. */
function after(known: Known, reply: MergeRequestsReply): Known {
  const { version, mergeRequests } = reply;
  if (mergeRequests === null) return known;
  const problem = reply.problem ?? null;
  if (version !== undefined) {
    // One that was overtaken by another.
    if (known.version !== null && version < known.version) return { ...known, problem };
    return {
      answers: new Map(mergeRequests.map((answer) => [answer.url, answer])),
      problem,
      webhook: reply.webhook ?? null,
      linked: new Set((reply.linked ?? []).map(({ itemId, url }) => pairOf(itemId, url))),
      version,
    };
  }
  // A store that says only what it was asked about.
  if (problem) return { ...known, problem };
  const answers = new Map<string, MergeRequestAnswer>(known.answers);
  const checkedAt = new Date().toISOString();
  for (const answer of mergeRequests) answers.set(answer.url, { checkedAt, ...answer });
  return { ...known, answers, problem };
}

/**
 * GitLab, through the workspace's store, which keeps what GitLab said for
 * everyone. While the page is looked at the store is asked now and then what
 * is new; GitLab itself only when something calls `check`. Without a client
 * or a workspace there is nothing to ask.
 */
export function useMergeRequests(
  client: TrustedStoreClient | null,
  workspaceId: string | null,
): MergeRequests {
  const [connected, setConnected] = useState(false);
  const [known, setKnown] = useState<Known>(NOTHING);
  const [pending, setPending] = useState(0);

  // Another workspace's are not this one's.
  const [askedOf, setAskedOf] = useState(workspaceId);
  if (askedOf !== workspaceId) {
    setAskedOf(workspaceId);
    setConnected(false);
    setKnown(NOTHING);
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
  const version = useRef<number | null>(null);
  useEffect(() => {
    current.current = workspaceId;
    version.current = known.version;
  }, [workspaceId, known.version]);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!client || !workspaceId || !connected) return;
    let canceled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isAsking = false;
    const poll = async () => {
      clearTimeout(timer);
      if (canceled || isAsking || document.visibilityState !== 'visible') return;
      isAsking = true;
      try {
        const reply = await client.followMergeRequests(workspaceId, version.current ?? undefined);
        if (canceled) return;
        setKnown((was) => after(was, reply));
      } catch (error) {
        // A store that keeps nothing to follow.
        if (error instanceof StoreClientError && [404, 405].includes(error.status ?? 0)) return;
      } finally {
        isAsking = false;
      }
      if (!canceled) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    const onVisible = () => void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      canceled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, workspaceId, connected]);

  const check = useCallback(
    (itemIds: readonly string[], options: MergeRequestsCheck = {}) => {
      if (!client || !workspaceId || !connected) return;
      if (itemIds.length === 0 && !options.search) return;
      setPending((n) => n + 1);
      client
        .mergeRequests(workspaceId, itemIds, options)
        .then(
          (reply) => {
            if (!isMounted.current || current.current !== workspaceId) return;
            setKnown((was) => after(was, reply));
          },
          () => {
            if (!isMounted.current || current.current !== workspaceId) return;
            setKnown((was) => ({ ...was, problem: "The store didn't answer. Try Refresh." }));
          },
        )
        .finally(() => {
          if (isMounted.current) setPending((n) => n - 1);
        });
    },
    [client, workspaceId, connected],
  );

  const { answers, problem, webhook, linked } = known;
  const isLoaded = known.version !== null;
  const isLinkedByTitle = useCallback(
    (itemId: string, url: string) => linked.has(pairOf(itemId, url)),
    [linked],
  );
  return useMemo(
    () => ({
      answers,
      isLoaded,
      connected,
      checking: pending > 0,
      problem,
      webhook,
      isLinkedByTitle,
      check,
    }),
    [answers, isLoaded, connected, pending, problem, webhook, isLinkedByTitle, check],
  );
}

/** Asked again when someone comes back to the page after this long. The
 * store decides whether what it knows is too old. */
const AWAY_MS = 5 * 60_000;

/**
 * Asks about these tickets' merge requests: when they are first shown, for a
 * ticket that joins them or gains a link later, and on coming back to the
 * page after a while. Never on a timer. `items` must be stable, and so must
 * `opening`, which is how to ask the first time.
 */
export function useAskAbout(
  mergeRequests: MergeRequests | undefined,
  items: readonly Pick<RequirementItem, 'id' | 'links'>[],
  opening?: MergeRequestsCheck,
): void {
  const check = mergeRequests?.check;
  const connected = mergeRequests?.connected ?? false;
  const asked = useRef(new Set<string>());
  const hasOpened = useRef(false);
  const askedAt = useRef(0);
  useEffect(() => {
    if (!check || !connected) return;
    const fresh = items.filter((item) =>
      item.links?.some((link) => !asked.current.has(`${item.id} ${link.url}`)),
    );
    const isOpening = opening !== undefined && !hasOpened.current;
    if (fresh.length === 0 && !isOpening) return;
    hasOpened.current = true;
    askedAt.current = Date.now();
    for (const item of fresh) {
      for (const link of item.links ?? []) asked.current.add(`${item.id} ${link.url}`);
    }
    check(
      fresh.map((item) => item.id),
      isOpening ? opening : undefined,
    );
  }, [check, connected, items, opening]);

  useEffect(() => {
    if (!check || items.length === 0) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - askedAt.current < AWAY_MS) return;
      askedAt.current = Date.now();
      check(items.map((item) => item.id));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check, items]);
}
