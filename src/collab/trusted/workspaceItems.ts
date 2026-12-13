/**
 * A workspace's official work items, as the editor follows them
 * (docs/workspace-plan.md).
 *
 * The store holds the items as rows; a change is a patch to named fields
 * and needs the store to be reachable. This module keeps what the store
 * last said, follows it with a held request so a change made elsewhere
 * arrives as it is made, and sends this browser's changes one at a time,
 * in order.
 *
 * It keeps no optimistic copy of its own. The open document holds a copy
 * of each of its official items (documentItems.ts), and that copy is what
 * is changed at once and what the editor's views read; this module is the
 * word of the store, which the copy is brought back to when a change is
 * refused.
 *
 * What the store last said is also kept in this browser, so that there is
 * something to compare against before the store answers.
 */
import { StoreClientError } from '../access/storeErrors.ts';
import type {
  OfficialItem,
  OfficialLink,
  OfficialType,
  OfficialFields,
  PromotionPayload,
} from '../../domain/requirements/promotion.ts';
import type { OfficialItemSourceApi } from './officialItemSource.ts';
import type { TrustedWorkItems } from './trustedStoreClient.ts';

/** The part of the store client this uses; narrow so tests can stand in. */
export interface WorkItemsApi extends Partial<OfficialItemSourceApi> {
  workItems(
    workspaceId: string,
    options?: { since?: number; waitSeconds?: number; signal?: AbortSignal },
  ): Promise<TrustedWorkItems>;
  setItemKey(workspaceId: string, key: string): Promise<string>;
  promoteItems(
    workspaceId: string,
    promotion: PromotionPayload,
  ): Promise<{ numbers: Record<string, number>; minted: number; seq: number; key: string }>;
  patchWorkItem(
    workspaceId: string,
    number: number,
    changes: Record<string, unknown>,
  ): Promise<OfficialItem>;
  putWorkItemLink(workspaceId: string, link: OfficialLink): Promise<void>;
  deleteWorkItemLink(workspaceId: string, link: OfficialLink): Promise<void>;
  /** Moves what a document's comments say about items it promoted to the
   * workspace. */
  adoptItemComments?(
    workspaceId: string,
    docId: string,
    moves: Array<{ itemId: string; number: number }>,
  ): Promise<number>;
  /** For the workspace plan page, which makes items with no document. */
  createWorkItem?(
    workspaceId: string,
    item: Partial<OfficialFields> & { typeId: string; title: string },
  ): Promise<OfficialItem>;
  createWorkItemType?(
    workspaceId: string,
    type: { name: string; color: string; isEpic: boolean },
  ): Promise<OfficialType>;
}

/** Why a change was not made, or was taken back. */
export type WorkItemsRefusal = 'view-only' | 'offline' | 'refused';

/** Everything the workspace holds, as last heard. */
export interface WorkItemsState {
  seq: number;
  key: string | null;
  types: OfficialType[];
  /** By number. */
  items: OfficialItem[];
  links: OfficialLink[];
}

export function workspaceItemsStorageKey(workspaceId: string): string {
  return `system-design:workspace-items:${workspaceId}`;
}

export interface WorkspaceItems {
  workspaceId: string;
  /** What the store last said. A new object whenever it changes. */
  getSnapshot(): WorkItemsState;
  /** Told when the snapshot or any of the flags below changes, and when a
   * change is refused: what the document shows is then to be put back. */
  subscribe(listener: () => void): () => void;
  /** The store has answered, so the snapshot is known to be current. */
  isSynced(): boolean;
  /** The store has no items to give: it predates them, or this person is
   * no longer in the workspace. */
  isUnavailable(): boolean;
  /** Whether a change can be made now. */
  isOnline(): boolean;
  /** Whether every change made here has been answered. */
  isSettled(): boolean;
  /** Counts the refusals so far: a reader that sees it rise puts back what
   * it showed. */
  refusals(): number;
  /**
   * Sets fields of an item (the store's names; `null` clears). Resolves to
   * whether it was sent off; says why not through `onRefused`. Changes to
   * one item that are still waiting are sent as one.
   */
  patch(number: number, changes: Record<string, unknown>): boolean;
  link(link: OfficialLink): boolean;
  unlink(link: OfficialLink): boolean;
  /** Rejects if the store refuses or cannot be reached. */
  promote(
    promotion: PromotionPayload,
  ): Promise<{ numbers: Record<string, number>; minted: number; key: string; seq: number }>;
  setKey(key: string): Promise<string>;
  /**
   * Makes an item in the workspace, with no document behind it. `type` is
   * found among the workspace's types by name and added if it has none of
   * that name. Rejects if the store refuses or cannot be reached.
   */
  create(
    type: { name: string; color: string; isEpic: boolean },
    fields: Partial<OfficialFields> & { title: string },
  ): Promise<OfficialItem>;
  /** Asks the store for what it holds now, after a change made past this
   * (an item type renamed). */
  refresh(): Promise<void>;
  /** Resolves once every change made so far has been answered. */
  settled(): Promise<void>;
  close(): void;
}

export interface OpenWorkspaceItemsOptions {
  workspaceId: string;
  api: WorkItemsApi;
  readOnly: boolean;
  onRefused?: (why: WorkItemsRefusal, message?: string) => void;
  /** Off for tests. */
  persist?: boolean;
  /** 0 asks once and does not follow. */
  longPollSeconds?: number;
  retryMs?: number;
}

interface Write {
  /** Set for a patch: the item, so that waiting patches to it merge. */
  number?: number;
  changes?: Record<string, unknown>;
  send(): Promise<void>;
}

const EMPTY: WorkItemsState = { seq: 0, key: null, types: [], items: [], links: [] };

export function openWorkspaceItems(options: OpenWorkspaceItemsOptions): WorkspaceItems {
  const { workspaceId, api, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const longPollSeconds = options.longPollSeconds ?? 20;
  const storageKey = workspaceItemsStorageKey(workspaceId);

  let state: WorkItemsState = EMPTY;
  let synced = false;
  let unavailable = false;
  let online = false;
  let closed = false;
  let refusalCount = 0;

  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };

  if (options.persist !== false) {
    try {
      const raw = globalThis.localStorage?.getItem(storageKey);
      const last = raw ? (JSON.parse(raw) as Partial<WorkItemsState>) : null;
      if (
        last &&
        typeof last.seq === 'number' &&
        Array.isArray(last.items) &&
        Array.isArray(last.types) &&
        Array.isArray(last.links)
      ) {
        state = {
          seq: last.seq,
          key: last.key ?? null,
          types: last.types,
          items: last.items,
          links: last.links,
        };
      }
    } catch {
      // Nothing remembered.
    }
  }

  function remember() {
    if (options.persist === false) return;
    try {
      globalThis.localStorage?.setItem(storageKey, JSON.stringify(state));
    } catch {
      // A convenience.
    }
  }

  /** Takes what the store said. `whole` when it is everything, not only
   * what changed after the sequence asked from. */
  function received(heard: TrustedWorkItems, whole: boolean) {
    if (heard.seq < state.seq) return;
    if (heard.seq === state.seq && synced && !whole) return;
    let items: OfficialItem[];
    if (whole) items = heard.items;
    else {
      const byNumber = new Map(state.items.map((item) => [item.number, item]));
      for (const number of heard.removed) byNumber.delete(number);
      for (const item of heard.items) byNumber.set(item.number, item);
      items = [...byNumber.values()].sort((a, b) => a.number - b.number);
    }
    state = { seq: heard.seq, key: heard.key, types: heard.types, items, links: heard.links };
    remember();
    tell();
  }

  function setStatus(next: { synced?: boolean; unavailable?: boolean; online?: boolean }) {
    const before = `${synced}${unavailable}${online}`;
    synced = next.synced ?? synced;
    unavailable = next.unavailable ?? unavailable;
    online = next.online ?? online;
    if (`${synced}${unavailable}${online}` !== before) tell();
  }

  /** Asks for what changed since what is held, or for everything. */
  async function refresh(whole = false) {
    const heard = await api.workItems(workspaceId, whole || !synced ? {} : { since: state.seq });
    received(heard, whole || !synced);
  }

  // --- Changes on their way to the store ----------------------------------
  const queue: Write[] = [];
  let sending = false;
  let idle: Promise<void> = Promise.resolve();
  let becameIdle: (() => void) | null = null;

  async function drain() {
    if (sending) return;
    sending = true;
    idle = new Promise((resolve) => (becameIdle = resolve));
    tell();
    while (queue.length > 0 && !closed) {
      const write = queue.shift()!;
      try {
        await write.send();
        setStatus({ online: true });
      } catch (error) {
        // What was built on this change is not sent either.
        queue.length = 0;
        const offline = error instanceof StoreClientError && error.reason === 'offline';
        if (offline) setStatus({ online: false });
        refusalCount += 1;
        options.onRefused?.(
          offline ? 'offline' : 'refused',
          error instanceof Error ? error.message : undefined,
        );
      }
    }
    // What the store now holds, whichever way that went.
    try {
      if (!closed) await refresh();
    } catch {
      // Unreachable: the follow loop asks again.
    }
    sending = false;
    becameIdle?.();
    becameIdle = null;
    if (!closed) tell();
    // A change made while that last question was out.
    if (queue.length > 0 && !closed) void drain();
  }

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

  // --- Following the store -------------------------------------------------
  let abort: AbortController | null = null;
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  async function follow() {
    let first = true;
    while (!closed) {
      abort = typeof AbortController === 'undefined' ? null : new AbortController();
      const asked = Date.now();
      try {
        if (first || longPollSeconds === 0) {
          received(await api.workItems(workspaceId, { signal: abort?.signal }), true);
        } else {
          received(
            await api.workItems(workspaceId, {
              since: state.seq,
              waitSeconds: longPollSeconds,
              signal: abort?.signal,
            }),
            false,
          );
        }
        if (closed) return;
        setStatus({ synced: true, online: true });
      } catch (error) {
        if (closed) return;
        if (error instanceof StoreClientError && error.status === 404) {
          setStatus({ unavailable: true, online: false });
          return;
        }
        setStatus({ online: false });
        await pause(retryMs);
        continue;
      }
      if (longPollSeconds === 0) return;
      if (!first && Date.now() - asked < 500) await pause(Math.min(retryMs, 2000));
      first = false;
    }
  }
  void follow();

  return {
    workspaceId,
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isSynced: () => synced,
    isUnavailable: () => unavailable,
    isOnline: () => synced && online,
    isSettled: () => !sending && queue.length === 0,
    refusals: () => refusalCount,
    patch(number, changes) {
      if (!mayChange()) return false;
      // One still waiting for the same item takes these along.
      const waiting = queue.find((write) => write.number === number && write.changes);
      if (waiting?.changes) {
        Object.assign(waiting.changes, changes);
        return true;
      }
      const write: Write = {
        number,
        changes: { ...changes },
        send: async () => {
          await api.patchWorkItem(workspaceId, number, write.changes!);
        },
      };
      queue.push(write);
      void drain();
      return true;
    },
    link(link) {
      if (!mayChange()) return false;
      queue.push({ send: () => api.putWorkItemLink(workspaceId, link) });
      void drain();
      return true;
    },
    unlink(link) {
      if (!mayChange()) return false;
      queue.push({ send: () => api.deleteWorkItemLink(workspaceId, link) });
      void drain();
      return true;
    },
    async promote(promotion) {
      while (sending || queue.length > 0) await idle;
      const result = await api.promoteItems(workspaceId, promotion);
      await refresh().catch(() => {});
      return result;
    },
    async setKey(key) {
      const kept = await api.setItemKey(workspaceId, key);
      await refresh(true).catch(() => {});
      return kept;
    },
    async create(type, fields) {
      if (!api.createWorkItem || !api.createWorkItemType) {
        throw new Error('This store cannot make work items.');
      }
      while (sending || queue.length > 0) await idle;
      const wanted = type.name.toLowerCase();
      const known =
        state.types.find((entry) => entry.name.toLowerCase() === wanted) ??
        (await api.createWorkItemType(workspaceId, type));
      const item = await api.createWorkItem(workspaceId, { ...fields, typeId: known.id });
      await refresh().catch(() => {});
      return item;
    },
    refresh: () => refresh(true),
    settled: async () => {
      while (sending || queue.length > 0) await idle;
    },
    close() {
      if (closed) return;
      closed = true;
      abort?.abort();
      queue.length = 0;
      listeners.clear();
    },
  };
}

interface Live {
  items: WorkspaceItems;
  holders: number;
  refusals: Set<(why: WorkItemsRefusal, message?: string) => void>;
}

const live = new Map<string, Live>();

/** openWorkspaceItems, shared and released as acquireWorkspaceCadence is. */
export function acquireWorkspaceItems(options: OpenWorkspaceItemsOptions): {
  items: WorkspaceItems;
  release(): void;
} {
  const key = `${options.workspaceId}|${options.readOnly ? 'read' : 'write'}`;
  let entry = live.get(key);
  if (!entry) {
    const refusals: Live['refusals'] = new Set();
    entry = {
      items: openWorkspaceItems({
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
    items: held.items,
    release() {
      if (released) return;
      released = true;
      held.holders -= 1;
      if (options.onRefused) held.refusals.delete(options.onRefused);
      setTimeout(() => {
        if (held.holders > 0 || live.get(key) !== held) return;
        live.delete(key);
        held.items.close();
      }, 0);
    },
  };
}
