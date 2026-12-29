import { useEffect, useSyncExternalStore } from 'react';
import type { LiveState } from '../../domain/demos/livePresentation';
import type { LiveChannel } from './liveChannel';

const noState = () => null;
const neverChanges = () => () => {};

/** Follows a live channel for as long as whatever uses this is on screen,
 * and stops presenting when it goes. The channel must be stable. */
export function useLiveChannel<P>(channel: LiveChannel<P> | null): LiveState<P> | null {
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

  return useSyncExternalStore<LiveState<P> | null>(
    channel ? channel.subscribe : neverChanges,
    channel ? channel.getState : noState,
    noState,
  );
}
