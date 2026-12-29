/**
 * Taking part in a planning poker session, a document's or a workspace's,
 * through the store.
 *
 * The store keeps the session, and with it the one promise the game rests
 * on: nobody is sent anyone else's vote before the reveal (see
 * store/src/v2/pokerRoutes.ts). This is the editor's end of it.
 *
 * Watching is one read held open by the store until something changes.
 * Taking part is a write per action, and "still here" every few seconds
 * while joined: a participant whose browser closes says nothing, so the
 * store stops counting someone it has not heard from.
 */
import {
  NO_SESSION,
  parsePoker,
  type PokerState,
  type PokerVote,
  samePoker,
} from '../../domain/timeline/planningPoker';
import { StoreClientError } from '../access/storeErrors';
import type {
  PokerPlace,
  TrustedPoker,
  TrustedPokerAction,
  TrustedStoreClient,
} from './trustedStoreClient';

/** How long the store is asked to hold a read. Under its own limit. */
const WAIT_SECONDS = 20;
/** How often a participant says they are still there. The store counts
 * someone as present for 45 seconds after it last heard from them. */
export const POKER_HEARTBEAT_MS = 15_000;
const RETRY_MS = [1000, 2000, 5000, 15_000, 30_000];

export interface PokerChannel {
  /** The session as this person may see it. `live: false` when there is none. */
  getState(): PokerState;
  subscribe(listener: () => void): () => void;
  /** Whether to follow at all: a page nobody is looking at holds no read open. */
  setWatching(watching: boolean): void;
  /** Joins, starting the session if there is none. */
  join(): Promise<void>;
  /** Leaves. `closing` sends it in a way that survives the page going away. */
  leave(options?: { closing?: boolean }): Promise<void>;
  /** Puts an item on the table, for everyone. `scopeId` says which queue
   * it is from; left out, the session stays in the one it is in. */
  estimate(itemId: string, scopeId?: string | null): Promise<void>;
  /** Votes, or takes the vote back with null. */
  vote(value: PokerVote | null): Promise<void>;
  /** Shows everyone the votes. The host only. */
  reveal(): Promise<void>;
  /** Clears the votes for another round on the same item. The host only. */
  revote(): Promise<void>;
  /** Records the number the team settled on. */
  decide(value: number): Promise<void>;
  /** Ends the session for everyone. */
  end(): Promise<void>;
  dispose(): void;
}

export interface PokerChannelOptions {
  client: Pick<TrustedStoreClient, 'poker' | 'pokerAct' | 'endPoker'>;
  place: PokerPlace;
  /** Injected for tests. */
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export function createPokerChannel(options: PokerChannelOptions): PokerChannel {
  const { client, place } = options;
  const later = options.setTimeout ?? ((run, ms) => setTimeout(run, ms));
  const cancel =
    options.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const listeners = new Set<() => void>();
  let state: PokerState = NO_SESSION;
  let version = 0;
  let disposed = false;
  let watching = false;
  /** The read in flight, and a way to give it up. */
  let reading: AbortController | null = null;
  let retryTimer: unknown = null;
  /** Following is not possible here: signed out, or no right to read. */
  let refused = false;
  /** The first read has been answered. Not the same as `version > 0`: a
   * place nobody has ever held a session for stays at version 0, and reading
   * it unheld again and again would be a request loop. */
  let primed = false;
  /** This browser means to be in the session, and says so on a timer. */
  let joined = false;
  let heartbeat: unknown = null;

  const emit = (next: PokerState) => {
    if (samePoker(state, next)) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  /** A reply from the store, unless it is older than one already seen: a
   * held read and a write can answer in either order. */
  const accept = (poker: TrustedPoker) => {
    if (disposed || poker.version < version) return;
    version = poker.version;
    const next = parsePoker(poker);
    if (!next) return;
    // Ended by someone else, or this browser was away long enough to be
    // counted out: it is not in the session any more, and must not walk
    // back in by itself on the next heartbeat.
    if (joined && !next.joined) stopBeating();
    emit(next);
  };

  const permanent = (error: unknown) =>
    error instanceof StoreClientError &&
    ['unauthenticated', 'not-found', 'deleted', 'forbidden'].includes(error.reason);

  async function follow(attempt = 0): Promise<void> {
    if (disposed || !watching || refused || reading) return;
    const controller = new AbortController();
    reading = controller;
    let failed = false;
    /** The version this read said it had already seen. */
    const asked = version;
    try {
      // The first read is not held: it says how things stand now.
      const poker = await client.poker(
        place,
        !primed
          ? { signal: controller.signal }
          : { since: version, waitSeconds: WAIT_SECONDS, signal: controller.signal },
      );
      if (!controller.signal.aborted) {
        primed = true;
        // Behind what this read itself had already seen: the store's log
        // was replaced (the document was restored, say), so start from
        // what it says now. Merely behind a write made while the read was
        // held is an old answer arriving late, which accept() drops.
        if (poker.version < asked) version = 0;
        accept(poker);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (permanent(error)) {
        refused = true;
        emit(NO_SESSION);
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

  function beat() {
    heartbeat = later(() => {
      heartbeat = null;
      if (!joined || disposed) return;
      // A missed beat is the network; the next one tries again.
      client.pokerAct(place, { action: 'join' }).then(accept, () => {});
      beat();
    }, POKER_HEARTBEAT_MS);
  }

  function stopBeating() {
    joined = false;
    if (heartbeat !== null) cancel(heartbeat);
    heartbeat = null;
  }

  /** One action. Rejects with the store's reason when it is refused, so
   * that whoever asked can say why. */
  async function act(action: TrustedPokerAction): Promise<void> {
    if (disposed) return;
    accept(await client.pokerAct(place, action));
    // Any action takes part: the store counts whoever does one as in.
    if (!joined && !disposed && state.joined) {
      joined = true;
      beat();
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setWatching(next) {
      if (watching === next || disposed) return;
      watching = next;
      if (next) void follow();
      else stopFollowing();
    },
    join: () => act({ action: 'join' }),
    async leave({ closing = false } = {}) {
      if (!joined || disposed) return;
      stopBeating();
      // Shown at once; the store's reply confirms it.
      emit({
        ...state,
        joined: false,
        people: state.people.filter((person) => !person.me),
      });
      try {
        accept(await client.pokerAct(place, { action: 'leave' }, { keepalive: closing }));
      } catch {
        // Not reached: the store counts this browser out when the
        // heartbeats stop.
      }
    },
    estimate: (itemId, scopeId) =>
      act(
        scopeId === undefined
          ? { action: 'estimate', itemId }
          : { action: 'estimate', itemId, scopeId },
      ),
    vote: (value) => act({ action: 'vote', value, round: state.round }),
    reveal: () => act({ action: 'reveal' }),
    revote: () => act({ action: 'revote' }),
    decide: (value) => act({ action: 'decide', value }),
    async end() {
      if (disposed) return;
      stopBeating();
      accept(await client.endPoker(place));
    },
    dispose() {
      if (disposed) return;
      if (joined) void this.leave({ closing: true });
      disposed = true;
      stopFollowing();
      stopBeating();
      listeners.clear();
    },
  };
}
