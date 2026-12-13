/**
 * A workspace's cadence: the program increments, sprints, capacity
 * reservations and milestones that every document in the workspace plans
 * against (docs/workspace-plan.md).
 *
 * A cadence used to be part of each document. It is now held once, by the
 * workspace (store/src/v2/planRoutes.ts), and every document there reads
 * and changes the same one.
 *
 * Unlike the workspace's team it is not a CRDT document. The store keeps it
 * as rows, and it is the source of truth: a change is a request, and it is
 * made only with a connection. So that the views need no second way of
 * working, this gives them the same two stores a document has - a
 * ProgramIncrementsStore and a MilestonesStore - over it:
 *
 *  - A change shows at once and is sent. If the store refuses it, or cannot
 *    be reached, the change is taken back and the caller is told why.
 *  - Before the store has been reached, and while it is known to be
 *    unreachable, a change is refused outright: what is shown is then what
 *    this browser last fetched, to read.
 *  - Other people's changes arrive through a request the store holds open
 *    until there is one.
 *
 * A milestone here says nothing about which items it is for. Those belong
 * to each document; useWorkspaceCadence puts the two together.
 */
import { StoreClientError } from '../access/storeErrors.ts';
import {
  createLocalProgramIncrementsStore,
  type ProgramIncrementsStore,
} from '../stores/programIncrementsStore.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { TrustedCadence } from './trustedStoreClient.ts';

/** The part of the store's client the cadence uses. */
export interface CadenceApi {
  cadence(
    workspaceId: string,
    options?: { since?: number; waitSeconds?: number; signal?: AbortSignal },
  ): Promise<TrustedCadence>;
  seedCadence(
    workspaceId: string,
    seed: { increments: ProgramIncrement[]; milestones: Milestone[] },
  ): Promise<{ seeded: boolean; cadence: TrustedCadence }>;
  putIncrement(workspaceId: string, increment: ProgramIncrement): Promise<TrustedCadence>;
  deleteIncrement(workspaceId: string, incrementId: string): Promise<TrustedCadence>;
  putMilestone(workspaceId: string, milestone: Milestone): Promise<TrustedCadence>;
  deleteMilestone(workspaceId: string, milestoneId: string): Promise<TrustedCadence>;
}

/** Why a change to the cadence was not made, or was taken back. */
export type CadenceRefusal =
  /** This person may see the workspace's cadence but not change it. */
  | 'view-only'
  /** The store has not been reached, or cannot be. */
  | 'offline'
  /** The store said no: someone else changed the same thing, or the change
   * is not one it accepts. */
  | 'refused';

/** Where this browser keeps the cadence it last fetched. */
export function workspaceCadenceStorageKey(workspaceId: string): string {
  return `system-design:workspace-cadence:${workspaceId}`;
}

export interface WorkspaceCadence {
  workspaceId: string;
  /** The workspace's program increments. Not wrapped for undo: a change
   * here is a request to the store, and is not undone with the document. */
  programIncrements: ProgramIncrementsStore;
  /** The workspace's milestones, without the items each is for. The
   * related-item operations do nothing here. */
  milestones: MilestonesStore;
  /** Whether the store has been reached, so what the stores show is known
   * to be current rather than only what this browser remembers. */
  isSynced(): boolean;
  /**
   * The store has no cadence for this workspace to give: it predates
   * workspace plans, or this person is no longer in the workspace. The
   * caller then uses the document's own, as with no workspace at all.
   */
  isUnavailable(): boolean;
  /** Whether a change can be made now: reached, and not since lost. */
  isOnline(): boolean;
  /** Whether there is anything to show: the store has answered, or this
   * browser remembers what it said last time. */
  hasContent(): boolean;
  /** The plan sequence of what the store last said. */
  seq(): number;
  /** Whether every change made here has been answered, so what is shown
   * is what the store holds. */
  isSettled(): boolean;
  /** Told when isSynced, isUnavailable or isOnline changes. */
  subscribe(listener: () => void): () => void;
  /**
   * Starts the workspace's cadence from a document's, if it has none.
   * Resolves to whether this call did; rejects if the store could not be
   * asked.
   */
  seed(seed: { increments: ProgramIncrement[]; milestones: Milestone[] }): Promise<boolean>;
  /** Adds milestones under the ids they already have (a document's own,
   * when it adopts the cadence). One the workspace has is left as it is. */
  addMilestonesKeepingIds(milestones: readonly Milestone[]): void;
  /** Resolves once every change made so far has been answered. */
  settled(): Promise<void>;
  /** Stops following the store. */
  close(): void;
}

export interface OpenWorkspaceCadenceOptions {
  workspaceId: string;
  api: CadenceApi;
  /** Follow the store without changing it, for a viewer. */
  readOnly: boolean;
  /** Told when a change is refused or taken back. */
  onRefused?: (why: CadenceRefusal, message?: string) => void;
  /** Off for tests, which want a clean cadence every run. */
  persist?: boolean;
  /** How long the store is asked to hold a request for a change. 0 asks
   * once and does not follow. */
  longPollSeconds?: number;
  /** How long to wait before asking an unreachable store again. */
  retryMs?: number;
}

/** A milestone as the cadence holds it: without what it is for. */
function bare(milestone: Milestone): Milestone {
  const { relatedItemIds: _related, relatedWorkableItemIds: _workable, ...rest } = milestone;
  return rest;
}

/**
 * `next`, with every entry that says the same as the one in `previous`
 * with its id replaced by that one - and `previous` itself when nothing
 * differs. What keeps a re-fetch from re-rendering views whose part of the
 * cadence did not change.
 */
function keepingIdentity<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const before = new Map(previous.map((entry) => [entry.id, entry]));
  let same = previous.length === next.length;
  const result = next.map((entry, index) => {
    const old = before.get(entry.id);
    const kept = old && JSON.stringify(old) === JSON.stringify(entry) ? old : entry;
    if (kept !== previous[index]) same = false;
    return kept;
  });
  return same ? previous : result;
}

let idCounter = 0;
/** Unique among everyone who writes to the workspace, not only this page. */
function sharedId(prefix: string): string {
  idCounter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}${idCounter}`;
}

interface Write {
  /** Writes to the same thing: a later one replaces one not yet sent. */
  key: string;
  send(): Promise<TrustedCadence>;
}

export function openWorkspaceCadence(options: OpenWorkspaceCadenceOptions): WorkspaceCadence {
  const { workspaceId, api, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const longPollSeconds = options.longPollSeconds ?? 20;
  const storageKey = workspaceCadenceStorageKey(workspaceId);

  /** What is shown: the store's cadence with the changes not yet answered. */
  let increments: ProgramIncrement[] = [];
  let milestones: Milestone[] = [];
  /** What the store last said. */
  let server: TrustedCadence = { seq: 0, increments: [], milestones: [] };

  /** Whether what is shown before the store answers is from last time. */
  let remembered = false;
  let synced = false;
  let unavailable = false;
  let online = false;
  let closed = false;

  const incrementListeners = new Set<() => void>();
  const milestoneListeners = new Set<() => void>();
  const statusListeners = new Set<() => void>();
  const tell = (listeners: Set<() => void>) => {
    for (const listener of listeners) listener();
  };

  function show(nextIncrements: ProgramIncrement[], nextMilestones: Milestone[]) {
    const keptIncrements = keepingIdentity(increments, nextIncrements);
    const keptMilestones = keepingIdentity(milestones, nextMilestones);
    if (keptIncrements !== increments) {
      increments = keptIncrements;
      tell(incrementListeners);
    }
    if (keptMilestones !== milestones) {
      milestones = keptMilestones;
      tell(milestoneListeners);
    }
  }

  function setStatus(next: { synced?: boolean; unavailable?: boolean; online?: boolean }) {
    const before = `${synced}${unavailable}${online}`;
    synced = next.synced ?? synced;
    unavailable = next.unavailable ?? unavailable;
    online = next.online ?? online;
    if (`${synced}${unavailable}${online}` !== before) tell(statusListeners);
  }

  // What this browser last fetched, so there is something to read before
  // the store answers and while it cannot be asked.
  if (options.persist !== false) {
    try {
      const raw = globalThis.localStorage?.getItem(storageKey);
      const last = raw ? (JSON.parse(raw) as Partial<TrustedCadence>) : null;
      if (last && Array.isArray(last.increments) && Array.isArray(last.milestones)) {
        increments = last.increments;
        milestones = last.milestones;
        remembered = true;
      }
    } catch {
      // Nothing remembered: empty until the store answers.
    }
  }

  // --- Changes on their way to the store ----------------------------------
  const queue: Write[] = [];
  let sending = false;
  let idle: Promise<void> = Promise.resolve();
  let becameIdle: (() => void) | null = null;

  /** The store's word, taken when it is newer than the last. Shown at once
   * unless changes are still on their way, which would otherwise vanish
   * and come back. */
  function received(cadence: TrustedCadence) {
    if (cadence.seq < server.seq) return;
    server = cadence;
    if (options.persist !== false) {
      try {
        globalThis.localStorage?.setItem(storageKey, JSON.stringify(cadence));
      } catch {
        // A convenience. Without it the cadence is empty until fetched.
      }
    }
    if (!sending && queue.length === 0) show(cadence.increments, cadence.milestones);
  }

  async function drain() {
    if (sending) return;
    sending = true;
    idle = new Promise((resolve) => (becameIdle = resolve));
    while (queue.length > 0 && !closed) {
      const write = queue.shift()!;
      try {
        received(await write.send());
        setStatus({ online: true });
      } catch (error) {
        // What was built on this change is not sent either: it goes back
        // to what the store has.
        queue.length = 0;
        const offline = error instanceof StoreClientError && error.reason === 'offline';
        if (offline) setStatus({ online: false });
        options.onRefused?.(
          offline ? 'offline' : 'refused',
          error instanceof Error ? error.message : undefined,
        );
        try {
          const now = await api.cadence(workspaceId);
          // Whatever its sequence: this is the truth after a refusal.
          server = { ...now, seq: Math.max(now.seq, server.seq) };
        } catch {
          // Unreachable: what the store last said stands.
        }
      }
    }
    sending = false;
    if (!closed) show(server.increments, server.milestones);
    becameIdle?.();
    becameIdle = null;
  }

  function enqueue(write: Write) {
    // One not yet sent, to the same thing, is overtaken by this one.
    const waiting = queue.findIndex((queued) => queued.key === write.key);
    if (waiting >= 0) queue.splice(waiting, 1);
    queue.push(write);
    void drain();
  }

  /** Whether a change may be made now; says why not otherwise. */
  function mayChange(): boolean {
    if (closed) return false;
    if (readOnly) {
      options.onRefused?.('view-only');
      return false;
    }
    if (!synced || !online) {
      options.onRefused?.('offline');
      return false;
    }
    return true;
  }

  /** Shows `next` and sends what differs from what was shown. */
  function commitIncrements(next: ProgramIncrement[]) {
    const before = new Map(increments.map((increment) => [increment.id, increment]));
    const after = new Set(next.map((increment) => increment.id));
    for (const increment of next) {
      if (before.get(increment.id) !== increment) {
        enqueue({
          key: `increment:${increment.id}`,
          send: () => api.putIncrement(workspaceId, increment),
        });
      }
    }
    for (const id of before.keys()) {
      if (!after.has(id)) {
        enqueue({ key: `increment:${id}`, send: () => api.deleteIncrement(workspaceId, id) });
      }
    }
    if (next !== increments) {
      increments = next;
      tell(incrementListeners);
    }
  }

  function commitMilestone(milestone: Milestone) {
    const index = milestones.findIndex((entry) => entry.id === milestone.id);
    milestones =
      index < 0
        ? [...milestones, milestone]
        : milestones.map((entry, at) => (at === index ? milestone : entry));
    tell(milestoneListeners);
    enqueue({
      key: `milestone:${milestone.id}`,
      send: () => api.putMilestone(workspaceId, milestone),
    });
  }

  /**
   * Runs one of the document's own operations against what is shown, and
   * sends what it changed. The operations are the local store's, so a PI
   * here behaves exactly as one in a document does.
   */
  function changing<T>(run: (local: ProgramIncrementsStore) => T, refused: T): T {
    if (!mayChange()) return refused;
    const local = createLocalProgramIncrementsStore(increments, { newId: sharedId });
    const result = run(local);
    commitIncrements(local.getSnapshot());
    return result;
  }

  const programIncrements: ProgramIncrementsStore = {
    getSnapshot: () => increments,
    subscribe: (listener) => {
      incrementListeners.add(listener);
      return () => incrementListeners.delete(listener);
    },
    destroy: () => {},
    addPI: () => changing((local) => local.addPI(), ''),
    updatePIName: (piId, name) => changing((local) => local.updatePIName(piId, name), undefined),
    updatePIStart: (piId, startDate) =>
      changing((local) => local.updatePIStart(piId, startDate), undefined),
    deletePI: (piId) => changing((local) => local.deletePI(piId), undefined),
    updatePIDetails: (piId, patch) =>
      changing((local) => local.updatePIDetails(piId, patch), undefined),
    addSprint: (piId) => changing((local) => local.addSprint(piId), undefined),
    updateSprintName: (piId, sprintId, name) =>
      changing((local) => local.updateSprintName(piId, sprintId, name), undefined),
    updateSprintDetails: (piId, sprintId, patch) =>
      changing((local) => local.updateSprintDetails(piId, sprintId, patch), undefined),
    updateSprintEnd: (piId, sprintId, newEndDate) =>
      changing((local) => local.updateSprintEnd(piId, sprintId, newEndDate), undefined),
    deleteSprint: (piId, sprintId) =>
      changing((local) => local.deleteSprint(piId, sprintId), undefined),
    moveSprint: (piId, sprintId, direction) =>
      changing((local) => local.moveSprint(piId, sprintId, direction), undefined),
    addReservation: (piId, reservation) =>
      changing((local) => local.addReservation(piId, reservation), undefined),
    updateReservation: (piId, reservationId, patch) =>
      changing((local) => local.updateReservation(piId, reservationId, patch), undefined),
    deleteReservation: (piId, reservationId) =>
      changing((local) => local.deleteReservation(piId, reservationId), undefined),
  };

  // What a milestone is for is each document's to say, not the workspace's.
  const notHere = () => {};
  const milestonesStore: MilestonesStore = {
    getSnapshot: () => milestones,
    subscribe: (listener) => {
      milestoneListeners.add(listener);
      return () => milestoneListeners.delete(listener);
    },
    destroy: () => {},
    addMilestone: (milestone) => {
      if (!mayChange()) return '';
      const now = new Date().toISOString();
      const added: Milestone = {
        ...bare(milestone as Milestone),
        id: sharedId(milestone.type || 'milestone'),
        type: milestone.type || 'release',
        name: milestone.name.trim(),
        createdAt: now,
        updatedAt: now,
      };
      commitMilestone(added);
      return added.id;
    },
    updateMilestone: (id, patch) => {
      const current = milestones.find((entry) => entry.id === id);
      if (!current) return;
      const next: Milestone = {
        ...current,
        ...bare(patch as Milestone),
        id,
        name: patch.name !== undefined ? patch.name.trim() : current.name,
      };
      // A patch that only says what the milestone is for changes nothing
      // the workspace holds.
      if (JSON.stringify(next) === JSON.stringify(current)) return;
      if (!mayChange()) return;
      commitMilestone({ ...next, updatedAt: new Date().toISOString() });
    },
    deleteMilestone: (id) => {
      if (!milestones.some((entry) => entry.id === id)) return;
      if (!mayChange()) return;
      milestones = milestones.filter((entry) => entry.id !== id);
      tell(milestoneListeners);
      enqueue({ key: `milestone:${id}`, send: () => api.deleteMilestone(workspaceId, id) });
    },
    addRelatedItem: notHere,
    removeRelatedItem: notHere,
    setRelatedItems: notHere,
    addRelatedWorkableItem: notHere,
    removeRelatedWorkableItem: notHere,
    setRelatedWorkableItems: notHere,
  };

  // --- Following the store -------------------------------------------------
  const abort = typeof AbortController === 'undefined' ? null : new AbortController();
  let retry: ReturnType<typeof setTimeout> | null = null;
  const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      retry = setTimeout(() => {
        retry = null;
        resolve();
      }, ms);
    });

  /** Waits for the page to be looked at again. A tab nobody is looking at
   * does not hold a request open. */
  const untilVisible = () =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!isVisible() && !closed) return;
        document.removeEventListener('visibilitychange', check);
        resolve();
      };
      document.addEventListener('visibilitychange', check);
    });

  async function follow() {
    let first = true;
    while (!closed) {
      if (!first && !isVisible()) await untilVisible();
      if (closed) return;
      const asked = Date.now();
      try {
        const cadence = await api.cadence(
          workspaceId,
          first || longPollSeconds === 0
            ? { signal: abort?.signal }
            : { since: server.seq, waitSeconds: longPollSeconds, signal: abort?.signal },
        );
        if (closed) return;
        received(cadence);
        setStatus({ synced: true, online: true });
      } catch (error) {
        if (closed) return;
        if (error instanceof StoreClientError && error.status === 404) {
          // Not "try again later": the store has no such thing.
          setStatus({ unavailable: true, online: false });
          return;
        }
        // Unreachable, or nobody is signed in. What this browser holds
        // stays readable; ask again in a while.
        setStatus({ online: false });
        await pause(retryMs);
        continue;
      }
      if (longPollSeconds === 0) return;
      // A store, or something in front of it, that answers a held request
      // at once must not be asked in a tight loop.
      if (!first && Date.now() - asked < 500) await pause(Math.min(retryMs, 2000));
      first = false;
    }
  }
  void follow();

  return {
    workspaceId,
    programIncrements,
    milestones: milestonesStore,
    isSynced: () => synced,
    isUnavailable: () => unavailable,
    isOnline: () => synced && online,
    hasContent: () => synced || remembered,
    seq: () => server.seq,
    isSettled: () => !sending && queue.length === 0,
    subscribe(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    async seed(seed) {
      await idle;
      const result = await api.seedCadence(workspaceId, {
        increments: seed.increments,
        milestones: seed.milestones.map(bare),
      });
      received(result.cadence);
      return result.seeded;
    },
    addMilestonesKeepingIds(list) {
      if (list.length === 0 || !mayChange()) return;
      const have = new Set(milestones.map((entry) => entry.id));
      for (const milestone of list) {
        if (have.has(milestone.id)) continue;
        have.add(milestone.id);
        commitMilestone(bare(milestone));
      }
    },
    settled: async () => {
      // A change made while waiting starts another round.
      while (sending || queue.length > 0) await idle;
    },
    close() {
      if (closed) return;
      closed = true;
      if (retry) clearTimeout(retry);
      abort?.abort();
      queue.length = 0;
      incrementListeners.clear();
      milestoneListeners.clear();
      statusListeners.clear();
    },
  };
}

interface LiveCadence {
  cadence: WorkspaceCadence;
  holders: number;
  /** Everyone holding it is told of a refusal. */
  refusals: Set<(why: CadenceRefusal, message?: string) => void>;
}

const live = new Map<string, LiveCadence>();

/**
 * openWorkspaceCadence, but one live cadence per workspace and mode, shared
 * by everything that asks for it and closed a moment after the last holder
 * lets go - for the same reason acquireWorkspaceTeam does it: React runs an
 * effect, its cleanup and the effect again at mount, and closing in between
 * would ask the store twice.
 */
export function acquireWorkspaceCadence(options: OpenWorkspaceCadenceOptions): {
  cadence: WorkspaceCadence;
  release(): void;
} {
  const key = `${options.workspaceId}|${options.readOnly ? 'read' : 'write'}`;
  let entry = live.get(key);
  if (!entry) {
    const refusals: LiveCadence['refusals'] = new Set();
    entry = {
      cadence: openWorkspaceCadence({
        ...options,
        onRefused: (why, message) => {
          for (const told of refusals) told(why, message);
        },
      }),
      holders: 0,
      refusals,
    };
    live.set(key, entry);
  }
  const held = entry;
  held.holders += 1;
  if (options.onRefused) held.refusals.add(options.onRefused);
  let released = false;
  return {
    cadence: held.cadence,
    release() {
      if (released) return;
      released = true;
      held.holders -= 1;
      if (options.onRefused) held.refusals.delete(options.onRefused);
      setTimeout(() => {
        if (held.holders > 0 || live.get(key) !== held) return;
        live.delete(key);
        held.cadence.close();
      }, 0);
    },
  };
}
