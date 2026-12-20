/**
 * The history of a workspace's items, read from the store that records it.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workHistory.verify.ts
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors';
import type { LateReason } from '../../domain/requirements/itemHistory';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../../domain/requirements/requirementsRegistry';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes';
import { latestSprintEntry } from '../../domain/timeline/retrospective';
import { createYjsRequirementsStore, seedYjsRequirementsDoc } from '../stores/yjsRequirementsStore';
import { openWorkHistory, type WorkHistoryApi, withStoreHistory } from './workHistory';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A store that keeps a record, as the real one answers. */
function recordingStore() {
  let version = 0;
  let entries: Record<string, unknown>[] = [];
  let wake: (() => void) | null = null;
  const reasons: [string, LateReason | null][] = [];
  const api: WorkHistoryApi = {
    async read(options = {}) {
      if (options.since === version && options.waitSeconds) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          options.signal?.addEventListener('abort', () => resolve());
        });
      }
      if (options.signal?.aborted) throw new Error('aborted');
      return { version, items: options.since === version ? null : [...entries] };
    },
    async setReason(entryId, reason) {
      reasons.push([entryId, reason]);
      entries = entries.map((entry) => {
        if (entry.id !== entryId) return entry;
        const { reason: _was, ...rest } = entry;
        void _was;
        return reason ? { ...rest, reason } : rest;
      });
      version += 1;
      wake?.();
      return { version, items: [...entries] };
    },
  };
  return {
    api,
    reasons,
    add(...added: Record<string, unknown>[]) {
      entries.push(...added);
      version += 1;
      wake?.();
    },
  };
}

function items(recordsHistory?: () => boolean) {
  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, {
    ...EMPTY_REQUIREMENTS_DOCUMENT,
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  });
  return createYjsRequirementsStore(doc, recordsHistory ? { recordsHistory } : {});
}

async function main() {
  // --- A store that keeps the record ---------------------------------------
  const store = recordingStore();
  const history = openWorkHistory(store.api, { waitSeconds: 5, retryMs: 20 });
  assert(!history.recorded(), 'until the store has said, the record is taken to be the editor’s');
  const own = items(() => !history.recorded());
  const before = own.addItem('ticket');
  own.updateItem(before, { status: 'in-progress' });
  assert(
    (own.getSnapshot().items[0].history ?? []).some((entry) => entry.field === 'status'),
    'and the editor writes it',
  );
  await history.start();
  assert(history.recorded(), 'a store that answers keeps the record');

  const shown = withStoreHistory(own, history);
  const id = own.addItem('ticket');
  own.updateItem(id, { status: 'in-progress', sprintId: 's1', points: 3 });
  assert(
    own.getSnapshot().items.find((item) => item.id === id)!.history === undefined,
    'the editor then writes no history into the item',
  );
  const same = shown.getSnapshot();
  assert(same === shown.getSnapshot(), 'what is shown is the same until something changes');

  let told = 0;
  shown.subscribe(() => (told += 1));
  store.add(
    {
      id: 'e1',
      itemId: id,
      at: '2026-03-02T09:00:00.000Z',
      field: 'created',
      by: { id: 'u1', name: 'Ada' },
    },
    {
      id: 'e2',
      itemId: id,
      at: '2026-03-02T10:00:00.000Z',
      field: 'status',
      from: 'todo',
      to: 'in-progress',
      by: { id: 'u1', name: 'Ada' },
    },
    {
      id: 'e3',
      itemId: id,
      at: '2026-03-02T10:00:00.000Z',
      field: 'sprint',
      to: 's1',
      by: { id: 'u2', name: null },
    },
    {
      id: 'e4',
      itemId: 'GONE-1',
      at: '2026-03-02T10:00:00.000Z',
      field: 'created',
      by: { id: 'u1', name: 'Ada' },
    },
    { id: 'e5', itemId: id, at: 'not a time', field: 'status', by: { id: 'u1', name: 'Ada' } },
  );
  await sleep(50);
  const item = shown.getSnapshot().items.find((candidate) => candidate.id === id)!;
  assert(
    told > 0 && (item.history ?? []).map((entry) => entry.id).join() === 'e1,e2,e3',
    'what the store recorded is laid over the item, in order, and what cannot be read is left out',
  );
  assert(
    item.history![1].by?.name === 'Ada' && item.history![2].by?.name === 'Someone',
    'each entry says who, by name where the store has one',
  );
  const other = shown.getSnapshot().items.find((candidate) => candidate.id === before)!;
  assert(
    other === own.getSnapshot().items.find((candidate) => candidate.id === before),
    'an item the store has recorded nothing about is shown as it is',
  );
  assert(
    shown.getSnapshot().items.find((candidate) => candidate.id === id) === item,
    'and an item is the same object until it or its record changes',
  );

  // An item promoted from a document brings a history; the store's follows it.
  const promoted = own.importItems([
    {
      ...own.getSnapshot().items.find((candidate) => candidate.id === id)!,
      id: 'PLAT-7',
      history: [
        { id: 'h1', at: '2026-02-01T09:00:00.000Z', field: 'created' },
        {
          id: 'h2',
          at: '2026-03-01T09:00:00.000Z',
          field: 'promoted',
          from: 'TICKET-1',
          to: 'PLAT-7',
        },
      ],
    },
  ]);
  void promoted;
  store.add({
    id: 'e6',
    itemId: 'PLAT-7',
    at: '2026-03-03T09:00:00.000Z',
    field: 'sprint',
    to: 's2',
    by: { id: 'u1', name: 'Ada' },
  });
  await sleep(50);
  const carried = shown.getSnapshot().items.find((candidate) => candidate.id === 'PLAT-7')!;
  assert(
    (carried.history ?? []).map((entry) => entry.id).join() === 'h1,h2,e6',
    'what a promoted item brought from its document comes first, then what the store recorded',
  );

  // The reason for a late addition goes to whoever keeps the entry.
  const entry = latestSprintEntry(item)!;
  shown.setItemHistoryReason(id, entry.id, 'bug');
  await sleep(50);
  assert(
    store.reasons.join() === 'e3,bug' &&
      shown.getSnapshot().items.find((candidate) => candidate.id === id)!.history![2].reason ===
        'bug',
    'a reason on an entry the store recorded is sent to the store, and shows',
  );
  shown.setItemHistoryReason(id, entry.id, undefined);
  await sleep(50);
  assert(store.reasons.at(-1)!.join() === 'e3,', 'taking it back is sent too');
  const ownEntry = own
    .getSnapshot()
    .items.find((candidate) => candidate.id === before)!
    .history!.find((candidate) => candidate.field === 'status')!;
  shown.setItemHistoryReason(before, ownEntry.id, 'other');
  assert(store.reasons.length === 2, 'a reason on an entry the item carries stays with the item');
  history.close();

  // --- A store that keeps none ---------------------------------------------
  const old = openWorkHistory(
    {
      async read() {
        throw new StoreClientError('No route.', 'not-found', 404);
      },
      async setReason() {
        throw new StoreClientError('No route.', 'not-found', 404);
      },
    },
    { retryMs: 20 },
  );
  await old.start();
  const legacy = items(() => !old.recorded());
  const kept = legacy.addItem('ticket');
  legacy.updateItem(kept, { status: 'done' });
  assert(
    !old.recorded() &&
      (legacy.getSnapshot().items[0].history ?? []).some((entry) => entry.field === 'status'),
    'with a store that keeps no record the editor goes on recording in the item',
  );
  old.close();

  // --- A store out of reach at first ---------------------------------------
  let calls = 0;
  const flaky = openWorkHistory(
    {
      async read(options = {}) {
        calls += 1;
        if (calls < 3) throw new StoreClientError('Offline.', 'offline');
        if (options.since !== undefined) await sleep(1000);
        return { version: 1, items: options.since === 1 ? null : [] };
      },
      async setReason() {
        return { version: 1, items: [] };
      },
    },
    { retryMs: 10, waitSeconds: 1 },
  );
  await flaky.start();
  assert(flaky.recorded() && calls >= 3, 'a store out of reach is asked again until it answers');
  flaky.close();

  console.log(failures === 0 ? '\nAll work history checks passed.' : `\n${failures} failed.`);
}

void main();
