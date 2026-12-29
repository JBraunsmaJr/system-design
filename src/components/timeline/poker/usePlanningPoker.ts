import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPokerChannel, type PokerChannel } from '../../../collab/trusted/pokerChannel';
import {
  createTrustedStoreClient,
  type PokerPlace,
} from '../../../collab/trusted/trustedStoreClient';
import {
  NO_SESSION,
  type PokerState,
  type PokerVote,
} from '../../../domain/timeline/planningPoker';

/** Where a planning poker session is: the workspace's store, which keeps one
 * for each document and one for the workspace's own board. */
export interface PlanningPokerSource {
  storeUrl: string;
  place: PokerPlace;
  /** May read the work but not change it: can watch, not take part. */
  readOnly: boolean;
}

export interface PlanningPoker {
  /** What it is held for, as people know it. */
  heldFor: 'document' | 'workspace';
  state: PokerState;
  /** Whether this person may take part, not only watch. */
  canTakePart: boolean;
  /** Why the last action was refused, until the next one. */
  error: string | null;
  join(): void;
  leave(): void;
  estimate(itemId: string, scopeId?: string | null): void;
  vote(value: PokerVote | null): void;
  reveal(): void;
  revote(): void;
  decide(value: number): void;
  end(): void;
}

const noSession = () => NO_SESSION;
const neverChanges = () => () => {};

/**
 * The planning poker session of a workspace or one of its documents, or null
 * where there is no workspace to hold one. The session is followed for as long as whatever
 * uses this is on screen, and left when it goes.
 */
export function usePlanningPoker(source: PlanningPokerSource | null): PlanningPoker | null {
  const storeUrl = source?.storeUrl ?? null;
  const docId = source && 'docId' in source.place ? source.place.docId : null;
  const workspaceId = source && 'workspaceId' in source.place ? source.place.workspaceId : null;
  const channel = useMemo<PokerChannel | null>(() => {
    const place = workspaceId ? { workspaceId } : docId ? { docId } : null;
    return storeUrl && place
      ? createPokerChannel({ client: createTrustedStoreClient({ baseUrl: storeUrl }), place })
      : null;
  }, [storeUrl, docId, workspaceId]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channel) return;
    // Followed only while the page can be seen: see setWatching.
    const watch = () => channel.setWatching(document.visibilityState === 'visible');
    watch();
    document.addEventListener('visibilitychange', watch);
    // Someone who closes the page says so, rather than leaving the others
    // waiting on a vote that is not coming.
    const closing = () => void channel.leave({ closing: true });
    window.addEventListener('pagehide', closing);
    return () => {
      document.removeEventListener('visibilitychange', watch);
      window.removeEventListener('pagehide', closing);
      // Left as it started, holding nothing open, rather than disposed: in
      // development React runs this and then the effect again.
      void channel.leave({ closing: true });
      channel.setWatching(false);
    };
  }, [channel]);

  const state = useSyncExternalStore(
    channel ? channel.subscribe : neverChanges,
    channel ? channel.getState : noSession,
    // Rendered outside a browser there is no session to have followed.
    noSession,
  );

  /** Runs one action, keeping why it was refused if it was. */
  const run = useCallback((action: Promise<void> | undefined) => {
    setError(null);
    action?.catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : 'That did not go through.');
    });
  }, []);

  const readOnly = source?.readOnly ?? true;
  return useMemo<PlanningPoker | null>(() => {
    if (!channel) return null;
    return {
      heldFor: workspaceId ? 'workspace' : 'document',
      state,
      canTakePart: !readOnly,
      error,
      join: () => run(channel.join()),
      leave: () => run(channel.leave()),
      estimate: (itemId, scopeId) => run(channel.estimate(itemId, scopeId)),
      vote: (value) => run(channel.vote(value)),
      reveal: () => run(channel.reveal()),
      revote: () => run(channel.revote()),
      decide: (value) => run(channel.decide(value)),
      end: () => run(channel.end()),
    };
  }, [channel, workspaceId, state, readOnly, error, run]);
}
