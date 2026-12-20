/**
 * What happened to a workspace's items, as the store recorded it
 * (store/src/v2/workHistory.ts), followed by the editor.
 *
 * A document records its own tickets' history in the edit that changes
 * them. For a workspace's items the store keeps the record instead, so this
 * browser does not write one: it reads the store's, and lays each item's
 * entries over the item, after whatever history the item brought with it
 * from a document. Everything that reads an item's history - the
 * retrospective, time in each status - then reads one list, as before.
 *
 * A store that predates this keeps no record. The editor then records the
 * history itself, as it does in a document.
 */
import { StoreClientError } from '../access/storeErrors.ts';
import {
  type ItemHistoryEntry,
  type LateReason,
  parseItemHistory,
} from '../../domain/requirements/itemHistory.ts';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';

export interface WorkHistoryReply {
  version: number;
  /** Null: nothing has changed since the version asked about. */
  items: unknown[] | null;
}

/** The store's history routes for one workspace (trustedStoreClient.ts). */
export interface WorkHistoryApi {
  read(options?: {
    since?: number;
    waitSeconds?: number;
    signal?: AbortSignal;
  }): Promise<WorkHistoryReply>;
  setReason(entryId: string, reason: LateReason | null): Promise<WorkHistoryReply>;
}

export interface WorkHistory {
  /**
   * Whether the store keeps the record, so the editor must not. False
   * until the store has said, and for one that does not.
   */
  recorded(): boolean;
  /** An item's entries, oldest first. The same array until they change. */
  entriesFor(itemId: string): readonly ItemHistoryEntry[];
  /** Whether an entry is one the store recorded. */
  has(entryId: string): boolean;
  /** Goes up whenever any entry changes. */
  revision(): number;
  subscribe(listener: () => void): () => void;
  /** Says, or with null takes back, why an item joined a sprint late. */
  setReason(entryId: string, reason: LateReason | null): void;
  /** Resolves once it is known whether the store keeps the record. */
  start(): Promise<void>;
  close(): void;
}

const NONE: readonly ItemHistoryEntry[] = [];

export function openWorkHistory(
  api: WorkHistoryApi,
  options: { waitSeconds?: number; retryMs?: number } = {},
): WorkHistory {
  const waitSeconds = options.waitSeconds ?? 20;
  const retryMs = options.retryMs ?? 5000;
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  let recorded = false;
  let version: number | null = null;
  let revision = 0;
  let byItem = new Map<string, readonly ItemHistoryEntry[]>();
  let ids = new Set<string>();

  const accept = (reply: WorkHistoryReply) => {
    version = reply.version;
    if (reply.items === null) return;
    const groups = new Map<string, unknown[]>();
    for (const raw of reply.items) {
      const itemId = (raw as { itemId?: unknown } | null)?.itemId;
      if (typeof itemId !== 'string') continue;
      const group = groups.get(itemId);
      if (group) group.push(raw);
      else groups.set(itemId, [raw]);
    }
    const next = new Map<string, readonly ItemHistoryEntry[]>();
    const nextIds = new Set<string>();
    for (const [itemId, group] of groups) {
      const entries = parseItemHistory(group);
      if (!entries) continue;
      for (const entry of entries) nextIds.add(entry.id);
      // An item whose entries did not change keeps its array.
      const was = byItem.get(itemId);
      next.set(itemId, was && JSON.stringify(was) === JSON.stringify(entries) ? was : entries);
    }
    byItem = next;
    ids = nextIds;
    revision += 1;
    for (const listener of listeners) listener();
  };

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      controller.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      });
    });

  const follow = async () => {
    while (!controller.signal.aborted) {
      try {
        accept(
          await api.read(
            version === null
              ? { signal: controller.signal }
              : { since: version, waitSeconds, signal: controller.signal },
          ),
        );
      } catch {
        if (controller.signal.aborted) return;
        await pause(retryMs);
      }
    }
  };

  let started: Promise<void> | null = null;
  return {
    recorded: () => recorded,
    entriesFor: (itemId) => byItem.get(itemId) ?? NONE,
    has: (entryId) => ids.has(entryId),
    revision: () => revision,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setReason(entryId, reason) {
      void api.setReason(entryId, reason).then(accept, () => {});
    },
    start() {
      started ??= (async () => {
        for (;;) {
          if (controller.signal.aborted) return;
          try {
            accept(await api.read({ signal: controller.signal }));
            recorded = true;
            void follow();
            return;
          } catch (error) {
            // A store that keeps no record: the editor does.
            if (error instanceof StoreClientError && error.status === 404) return;
            if (controller.signal.aborted) return;
            await pause(retryMs);
          }
        }
      })();
      return started;
    },
    close() {
      controller.abort();
      listeners.clear();
    },
  };
}

/** `history` with the store's `entries` after it, in the order they happened. */
function mergedHistory(
  own: readonly ItemHistoryEntry[] | undefined,
  entries: readonly ItemHistoryEntry[],
): ItemHistoryEntry[] {
  return [...(own ?? []), ...entries]
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.index - b.index)
    .map(({ entry }) => entry);
}

/**
 * `store`, with each item's history as the store of record tells it: what
 * the item carries, then what the store recorded. The reason for a late
 * addition goes to whichever keeps the entry.
 */
export function withStoreHistory(
  store: RequirementsStore,
  history: WorkHistory,
): RequirementsStore {
  let seenDoc: RequirementsDocument | null = null;
  let seenRevision = -1;
  let shown: RequirementsDocument | null = null;
  let merged = new Map<
    string,
    { item: RequirementItem; entries: readonly ItemHistoryEntry[]; shown: RequirementItem }
  >();
  return {
    ...store,
    getSnapshot() {
      const doc = store.getSnapshot();
      const revision = history.revision();
      if (shown && doc === seenDoc && revision === seenRevision) return shown;
      seenDoc = doc;
      seenRevision = revision;
      const next = new Map<
        string,
        { item: RequirementItem; entries: readonly ItemHistoryEntry[]; shown: RequirementItem }
      >();
      let changed = false;
      const items = doc.items.map((item) => {
        const entries = history.entriesFor(item.id);
        if (entries.length === 0) return item;
        changed = true;
        const was = merged.get(item.id);
        const entry =
          was && was.item === item && was.entries === entries
            ? was
            : { item, entries, shown: { ...item, history: mergedHistory(item.history, entries) } };
        next.set(item.id, entry);
        return entry.shown;
      });
      merged = next;
      shown = changed ? { ...doc, items } : doc;
      return shown;
    },
    subscribe(listener) {
      const offStore = store.subscribe(listener);
      const offHistory = history.subscribe(listener);
      return () => {
        offStore();
        offHistory();
      };
    },
    setItemHistoryReason(itemId, entryId, reason) {
      if (history.has(entryId)) history.setReason(entryId, reason ?? null);
      else store.setItemHistoryReason(itemId, entryId, reason);
    },
  };
}
