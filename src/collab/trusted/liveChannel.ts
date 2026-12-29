/**
 * Following someone who is presenting, and presenting, through the store.
 *
 * A demo's audience, and a scrum's, includes people who may only read what
 * is presented. They are not in a live session with the presenter - a peer
 * there can send changes straight to the others - so the presenter's
 * position goes through the store, which decides who may read it (anyone
 * who may read what it is about) and who may set it (anyone who may change
 * it). See store/src/v2/presentationRoutes.ts.
 *
 * Following is one read held open by the store until the presenter moves.
 * Presenting is a write per move, and the same write again every few
 * seconds: a presenter whose browser closes says nothing, so the store
 * takes a position that stops being rewritten as ended.
 *
 * What a position is, is for whoever makes the channel to say.
 */
import { type LiveState, presenterNameOf } from '../../domain/demos/livePresentation';
import { StoreClientError } from '../access/storeErrors';
import type { TrustedLive } from './trustedStoreClient';

/** How long the store is asked to hold a read. Under its own limit. */
const WAIT_SECONDS = 20;
/** How often a presenter says they are still there. The store counts a
 * position as live for 45 seconds after it was last written. */
export const HEARTBEAT_MS = 15_000;
const RETRY_MS = [1000, 2000, 5000, 15_000, 30_000];

export interface LiveChannel<P> {
  /** The presentation in progress, or null. */
  getState(): LiveState<P> | null;
  subscribe(listener: () => void): () => void;
  /** Starts presenting, or moves. */
  present(position: P): void;
  /** Stops presenting. `closing` sends it in a way that survives the page
   * going away. */
  stop(options?: { closing?: boolean }): void;
  /**
   * Whether to follow at all. A page nobody is looking at does not hold a
   * read open: browsers allow only a few connections to one server, shared
   * by every tab.
   */
  setWatching(watching: boolean): void;
  /** Nobody can present or follow here: signed out, no right to read it, or
   * a store that does not have it. */
  isRefused(): boolean;
  dispose(): void;
}

/** Injected for tests. */
export interface LiveTimers {
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface LiveChannelOptions<P> extends LiveTimers {
  /** The store's three ways to it. */
  read(options: {
    since?: number;
    waitSeconds?: number;
    signal?: AbortSignal;
  }): Promise<TrustedLive>;
  write(position: P): Promise<TrustedLive>;
  end(options: { keepalive?: boolean }): Promise<TrustedLive>;
  /** A position, or null when what arrived is not one. */
  parse(value: unknown): P | null;
  same(a: P, b: P): boolean;
}

export function createLiveChannel<P>(options: LiveChannelOptions<P>): LiveChannel<P> {
  const toState = (live: TrustedLive): LiveState<P> | null => {
    const position = live.live ? options.parse(live.position) : null;
    return (
      position && {
        position,
        presenterName: presenterNameOf(live.presenter?.name),
        mine: live.mine === true,
      }
    );
  };
  const sameState = (a: LiveState<P> | null, b: LiveState<P> | null) =>
    a === b ||
    (!!a &&
      !!b &&
      a.mine === b.mine &&
      a.presenterName === b.presenterName &&
      options.same(a.position, b.position));

  const later = options.setTimeout ?? ((run, ms) => setTimeout(run, ms));
  const cancel =
    options.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const listeners = new Set<() => void>();
  let state: LiveState<P> | null = null;
  let version = 0;
  let disposed = false;
  let watching = false;
  /** The read in flight, and a way to give it up. */
  let reading: AbortController | null = null;
  let retryTimer: unknown = null;
  /** Following is not possible here: signed out, or no right to read. */
  let refused = false;
  /** The first read has been answered. Not the same as `version > 0`: a
   * document nobody has ever presented for stays at version 0, and reading
   * it unheld again and again would be a request loop. */
  let primed = false;

  /** What this browser is presenting, if it is. */
  let presenting: P | null = null;
  let writing = false;
  let unsent: P | null = null;
  let heartbeat: unknown = null;
  /** The version the store gave this browser's last write. */
  let ownVersion = 0;
  /** Stopped, and the store has not yet confirmed it. */
  let ending = false;

  const announce = () => {
    for (const listener of [...listeners]) listener();
  };
  const emit = (next: LiveState<P> | null) => {
    if (sameState(state, next)) return;
    state = next;
    announce();
  };

  /**
   * A reply from the store, unless it is older than one already seen: a
   * held read and a write can answer in either order. `own` marks the reply
   * to this browser's own write.
   */
  const accept = (presentation: TrustedLive, own = false) => {
    if (disposed || presentation.version < version) return;
    version = presentation.version;
    const next = toState(presentation);
    if (own) {
      ownVersion = presentation.version;
      ending = false;
    }
    if (presenting) {
      // A read that was already on its way when this browser started says
      // nothing about it. Only something written after its own last write,
      // and not by it, means someone else took over or ended it.
      const replaced =
        !own && !writing && ownVersion > 0 && presentation.version > ownVersion && !next?.mine;
      if (!replaced) {
        // The position on screen is the one just chosen, not the store's
        // echo of an earlier one.
        if (next?.mine) emit({ ...next, position: presenting, mine: true });
        return;
      }
      stopLocally();
    }
    // Having just stopped, a read still on its way may say this browser is
    // presenting. It is not.
    if (ending && next?.mine) return emit(null);
    // `mine` is this browser, not this person: their presentation in
    // another window is one this window can follow.
    emit(next && { ...next, mine: false });
  };

  const permanent = (error: unknown) =>
    error instanceof StoreClientError &&
    // A store that predates it answers 404 with a reason of its own.
    (error.status === 404 ||
      ['unauthenticated', 'not-found', 'deleted', 'forbidden'].includes(error.reason));

  async function follow(attempt = 0): Promise<void> {
    if (disposed || !watching || refused || reading) return;
    const controller = new AbortController();
    reading = controller;
    let failed = false;
    try {
      // The first read is not held: it says how things stand now.
      const presentation = await options.read(
        !primed
          ? { signal: controller.signal }
          : { since: version, waitSeconds: WAIT_SECONDS, signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        primed = true;
        // The store's log was replaced (the document was restored, say):
        // start from what it says now.
        if (presentation.version < version) version = 0;
        accept(presentation);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (permanent(error)) {
        refused = true;
        state = null;
        announce();
      }
      failed = true;
    } finally {
      if (reading === controller) reading = null;
    }
    if (disposed || !watching || refused) return;
    if (!failed) return void follow(0);
    const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
    retryTimer = later(() => {
      retryTimer = null;
      void follow(attempt + 1);
    }, wait);
  }

  function stopFollowing() {
    reading?.abort();
    reading = null;
    if (retryTimer !== null) cancel(retryTimer);
    retryTimer = null;
  }

  async function send(position: P): Promise<void> {
    if (writing) {
      // Only the newest matters: a presenter moving quickly skips the
      // beats in between.
      unsent = position;
      return;
    }
    writing = true;
    try {
      accept(await options.write(position), true);
    } catch (error) {
      // Refused outright: this person may not present. Anything else is
      // the network; the next heartbeat tries again.
      if (permanent(error)) {
        stopLocally();
        emit(null);
      }
    } finally {
      writing = false;
    }
    const next = unsent;
    unsent = null;
    if (next && presenting && !disposed) void send(next);
  }

  function beat() {
    heartbeat = later(() => {
      if (!presenting || disposed) return;
      void send(presenting);
      beat();
    }, HEARTBEAT_MS);
  }

  function stopLocally() {
    presenting = null;
    unsent = null;
    ownVersion = 0;
    if (heartbeat !== null) cancel(heartbeat);
    heartbeat = null;
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    present(position) {
      if (disposed || refused) return;
      const starting = !presenting;
      presenting = position;
      // Shown at once; the store's reply confirms it.
      emit({ position, presenterName: state?.mine ? state.presenterName : 'You', mine: true });
      void send(position);
      if (starting) beat();
    },
    stop({ closing = false } = {}) {
      if (!presenting) return;
      stopLocally();
      ending = true;
      emit(null);
      options.end({ keepalive: closing }).then(
        (presentation) => accept(presentation, true),
        () => {
          // Not reached: the store ends it itself when the heartbeats stop.
          ending = false;
        },
      );
    },
    setWatching(next) {
      if (watching === next || disposed) return;
      watching = next;
      if (next) void follow();
      else stopFollowing();
    },
    isRefused: () => refused,
    dispose() {
      if (disposed) return;
      if (presenting) this.stop({ closing: true });
      disposed = true;
      stopFollowing();
      stopLocally();
      listeners.clear();
    },
  };
}
