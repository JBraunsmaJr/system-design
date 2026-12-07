import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PresenceInfo } from '../../../collab/sync/session';
import {
  createPresentationChannel,
  type PresentationChannel,
} from '../../../collab/trusted/presentationChannel';
import { createTrustedStoreClient } from '../../../collab/trusted/trustedStoreClient';
import {
  latestBroadcast,
  type LivePosition,
  type LiveState,
  type PresenceBroadcast,
  presenterNameOf,
} from '../../../domain/demos/livePresentation';

/**
 * A document's live presentation, however the audience is reached.
 *
 * A workspace document's goes through the store, so that people who may
 * only read the document can follow. In a session started by link there is
 * no store and everyone is a full peer: the position travels as presence.
 * With neither there is nobody to present to, and this is null.
 */
export interface LivePresentation {
  /** The presentation in progress, this browser's own included. */
  state: LiveState | null;
  /** Whether this person may present here. */
  canPresent: boolean;
  /** Who would see it, for the interface. */
  audience: 'workspace' | 'session';
  /** Starts presenting, or moves to another beat. */
  present(position: LivePosition): void;
  stop(): void;
}

export interface LivePresentationOptions {
  /** The store, when the open document is in a workspace there. */
  storeUrl: string | null;
  docId: string;
  inWorkspace: boolean;
  /** May read the workspace document but not change it. */
  readOnly: boolean;
  /** In a live session with other browsers. */
  inSession: boolean;
  peers: readonly PresenceInfo[];
  broadcastPresence: (patch: Partial<PresenceInfo>) => void;
}

const noState = () => null;
const neverChanges = () => () => {};

/** Through the store. Null when the document is not in a workspace. */
function useStoreChannel(storeUrl: string | null, docId: string, enabled: boolean) {
  const channel = useMemo<PresentationChannel | null>(
    () =>
      enabled && storeUrl
        ? createPresentationChannel({
            client: createTrustedStoreClient({ baseUrl: storeUrl }),
            docId,
          })
        : null,
    [enabled, storeUrl, docId],
  );

  useEffect(() => {
    if (!channel) return;
    // Followed only while the page can be seen: see setWatching.
    const watch = () => channel.setWatching(document.visibilityState === 'visible');
    watch();
    document.addEventListener('visibilitychange', watch);
    // A presenter who closes the page says so, rather than leaving the
    // audience to wait for the store to notice.
    const closing = () => channel.stop({ closing: true });
    window.addEventListener('pagehide', closing);
    return () => {
      document.removeEventListener('visibilitychange', watch);
      window.removeEventListener('pagehide', closing);
      // Left as it started, holding nothing open, rather than disposed: in
      // development React runs this and then the effect again.
      channel.stop({ closing: true });
      channel.setWatching(false);
    };
  }, [channel]);

  const state = useSyncExternalStore(
    channel ? channel.subscribe : neverChanges,
    channel ? channel.getState : noState,
  );
  return { channel, state };
}

/** Among the browsers of a session. */
function usePresenceChannel(
  peers: readonly PresenceInfo[],
  broadcastPresence: (patch: Partial<PresenceInfo>) => void,
  enabled: boolean,
) {
  const [own, setOwn] = useState<PresenceBroadcast | null>(null);

  const theirs = useMemo(() => {
    const presenting = peers.flatMap((peer) =>
      peer.presenting ? [{ ...peer, presenting: peer.presenting }] : [],
    );
    return latestBroadcast(presenting);
  }, [peers]);

  // Someone who started after this browser did has taken over.
  const replaced = !!own && !!theirs && theirs.presenting.since > own.since;
  const mine = enabled && own && !replaced ? own : null;

  // What the others are told: this browser's position, or that it is not
  // presenting - also once someone has taken over, or the session is left.
  useEffect(() => {
    broadcastPresence({ presenting: mine });
  }, [broadcastPresence, mine]);

  // Starting while someone else is presenting takes over from them: later
  // than theirs, whatever this browser's clock says.
  const theirSince = theirs?.presenting.since ?? 0;
  const present = useCallback(
    (position: LivePosition) => {
      setOwn((current) => ({
        ...position,
        since: current?.since ?? Math.max(Date.now(), theirSince + 1),
      }));
    },
    [theirSince],
  );
  const stop = useCallback(() => setOwn(null), []);
  // Forgotten once taken over or out of the session, so that it does not
  // start again by itself when the other person finishes, or on rejoining.
  if (own && (replaced || !enabled)) setOwn(null);

  const state = useMemo<LiveState | null>(() => {
    if (!enabled) return null;
    if (mine) {
      const { since: _since, ...position } = mine;
      return { position, presenterName: 'You', mine: true };
    }
    if (!theirs) return null;
    const { since: _since, ...position } = theirs.presenting;
    return { position, presenterName: presenterNameOf(theirs.name), mine: false };
  }, [enabled, mine, theirs]);

  return { state, present, stop };
}

export function useLivePresentation(options: LivePresentationOptions): LivePresentation | null {
  const viaStore = options.inWorkspace && !!options.storeUrl;
  const viaSession = !viaStore && options.inSession;
  const { channel, state: storeState } = useStoreChannel(options.storeUrl, options.docId, viaStore);
  const {
    state: presenceState,
    present: presentToPeers,
    stop: stopForPeers,
  } = usePresenceChannel(options.peers, options.broadcastPresence, viaSession);

  // Stable while the channel is: callers end a presentation from effects.
  const presentToStore = useCallback(
    (position: LivePosition) => channel?.present(position),
    [channel],
  );
  const stopForStore = useCallback(() => channel?.stop(), [channel]);

  return useMemo<LivePresentation | null>(() => {
    if (channel) {
      return {
        state: storeState,
        canPresent: !options.readOnly,
        audience: 'workspace',
        present: presentToStore,
        stop: stopForStore,
      };
    }
    if (viaSession) {
      return {
        state: presenceState,
        canPresent: true,
        audience: 'session',
        present: presentToPeers,
        stop: stopForPeers,
      };
    }
    return null;
  }, [
    channel,
    storeState,
    options.readOnly,
    viaSession,
    presenceState,
    presentToPeers,
    stopForPeers,
    presentToStore,
    stopForStore,
  ]);
}
