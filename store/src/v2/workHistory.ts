/**
 * /v2 workspace work history: what happened to a workspace's tickets and
 * epics, recorded by the store.
 *
 *   GET    /v2/workspaces/:id/work/history?since=&wait=   every entry
 *   PATCH  /v2/workspaces/:id/work/history/:entryId       say why an item joined a sprint late
 *
 * A document records what happens to its own tickets itself, in the edit
 * that makes the change, and that record is only as trustworthy as the
 * document's editors. For a workspace's items the store keeps the record:
 * each time the work changes (workRoutes.ts) the store applies the change
 * to its own copy, sees which items' status, sprint or estimate are now
 * different, and writes down what changed, when by its own clock, and who
 * sent it. Nobody can add to that record or change what it says. The one
 * thing a person adds is the reason an item joined a sprint that had
 * already begun.
 *
 * The record is a log of its own beside the work
 * (`work-history:workspace-work:<workspace id>`, no catalog row), read by anyone in the
 * workspace. An item that arrives carrying a history - one promoted from a
 * document, with what the document recorded - is not given a second
 * beginning: the store records only what happens to it from then on.
 *
 * The store's copy is kept in memory and brought up to date from the log
 * before each comparison, so several store processes each record exactly
 * the change they were sent.
 */
import { randomUUID } from 'crypto';
import * as Y from 'yjs';
import { positiveInt } from '../httpService.ts';
import { workHistoryLogId, workspaceWorkLogId } from '../documentCatalog.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { createEventLog, isMissing } from './eventLog.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';
import { tellAboutWork, workStateOf } from './workNotices.ts';

/** Entries kept for one item: its beginning, and the most recent. */
export const MAX_ENTRIES_PER_ITEM = 200;
/** Workspaces whose work is kept in memory at once. */
const MAX_COPIES = 50;
const COMPACT_AFTER_EVENTS = 300;
const REASONS = ['bug', 'dependency', 'new-request', 'carried-over', 'other'] as const;
type Reason = (typeof REASONS)[number];
type Field = 'created' | 'status' | 'sprint' | 'points' | 'scope';

interface Entry {
  id: string;
  itemId: string;
  at: string;
  field: Field;
  from?: string | number;
  to?: string | number;
  reason?: Reason;
  by: { userId: string; name: string | null };
}

type Event =
  | { t: 'add'; entries: Entry[] }
  | { t: 'reason'; id: string; reason: Reason | null }
  | { t: 'snapshot'; entries: Entry[] };

/** Each item's entries, bounded: its beginning is kept, then the newest. */
function bounded(entries: Entry[]): Entry[] {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.itemId, (counts.get(entry.itemId) ?? 0) + 1);
  if (![...counts.values()].some((count) => count > MAX_ENTRIES_PER_ITEM)) return entries;
  const dropping = new Map(
    [...counts].map(([itemId, count]) => [itemId, Math.max(0, count - MAX_ENTRIES_PER_ITEM)]),
  );
  return entries.filter((entry) => {
    const left = dropping.get(entry.itemId) ?? 0;
    if (left === 0 || entry.field === 'created') return true;
    dropping.set(entry.itemId, left - 1);
    return false;
  });
}

function fold(events: Event[]): Entry[] {
  let entries: Entry[] = [];
  for (const event of events) {
    if (event.t === 'snapshot') entries = [...event.entries];
    else if (event.t === 'add') entries.push(...event.entries);
    else {
      entries = entries.map((entry) => {
        if (entry.id !== event.id) return entry;
        const { reason: _was, ...rest } = entry;
        void _was;
        return event.reason ? { ...rest, reason: event.reason } : rest;
      });
    }
  }
  return bounded(entries);
}

const historyLog = createEventLog<Event, Entry[]>({
  kind: 'work-history',
  fold,
  snapshot: (entries) => ({ t: 'snapshot', entries }),
  compactAfter: COMPACT_AFTER_EVENTS,
});

const waiters = createChangeWaiters();

/** What of an item is recorded. */
interface Recorded {
  id: string;
  status?: string;
  sprintId?: string;
  points?: number;
  /** Deprioritized, or kept in scope. */
  scope?: string;
  /** It carries a record of its own, from the document it came from. */
  begun: boolean;
}

/** The items in a copy of the work, by where each is kept. */
function itemsOf(doc: Y.Doc): Map<string, Recorded> {
  const found = new Map<string, Recorded>();
  for (const [key, value] of doc.getMap<unknown>('items')) {
    if (!(value instanceof Y.Map)) continue;
    const id = value.get('id');
    if (typeof id !== 'string' || id === '') continue;
    const status = value.get('status');
    const sprintId = value.get('sprintId');
    const points = value.get('points');
    const scope = value.get('scope');
    const history = value.get('history');
    // Any record of its own: it came from a document, which kept one.
    const begun = history instanceof Y.Array && history.length > 0;
    found.set(key, {
      id,
      ...(typeof status === 'string' && status !== '' ? { status } : {}),
      ...(typeof sprintId === 'string' && sprintId !== '' ? { sprintId } : {}),
      ...(typeof points === 'number' && Number.isFinite(points) ? { points } : {}),
      ...(scope === 'deprioritized' || scope === 'kept' ? { scope } : {}),
      begun,
    });
  }
  return found;
}

const WATCHED: readonly { field: Field; key: 'status' | 'sprintId' | 'points' | 'scope' }[] = [
  { field: 'status', key: 'status' },
  { field: 'sprint', key: 'sprintId' },
  { field: 'points', key: 'points' },
  { field: 'scope', key: 'scope' },
];

/** What is different about the items between two moments. */
export function changesBetween(
  before: Map<string, Recorded>,
  after: Map<string, Recorded>,
): Omit<Entry, 'id' | 'at' | 'by'>[] {
  const changes: Omit<Entry, 'id' | 'at' | 'by'>[] = [];
  for (const [key, now] of after) {
    const was = before.get(key);
    if (!was) {
      // One that brings its own beginning keeps it.
      if (!now.begun) changes.push({ itemId: now.id, field: 'created' });
      continue;
    }
    for (const { field, key: name } of WATCHED) {
      const from = was[name];
      const to = now[name];
      if (from === to) continue;
      changes.push({
        itemId: now.id,
        field,
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
      });
    }
  }
  return changes;
}

interface Copy {
  doc: Y.Doc;
  /** The version of the work's log the copy is at. */
  version: number;
}

/** The store's copies of workspaces' work, most recently used last. */
const copies = new Map<string, Copy>();
/** One change to a workspace's work at a time, in this process. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Runs `work` after whatever else is changing this workspace's work here
 * has finished, so that changes are compared in the order they were stored.
 */
export function inTurn<T>(workspaceId: string, work: () => Promise<T>): Promise<T> {
  const before = queues.get(workspaceId) ?? Promise.resolve();
  const mine = before.then(work, work);
  const settled = mine.catch(() => {});
  queues.set(workspaceId, settled);
  void settled.then(() => {
    if (queues.get(workspaceId) === settled) queues.delete(workspaceId);
  });
  return mine;
}

function apply(doc: Y.Doc, bytes: Uint8Array): void {
  try {
    Y.applyUpdate(doc, bytes);
  } catch {
    // Not an update the store can read: it changes nothing here.
  }
}

/**
 * Brings the store's copy of a workspace's work up to date. Called, inside
 * inTurn, before the log is replaced by a snapshot: a store that has just
 * started has no copy, and could not tell afterwards what was there before
 * from what the snapshot added.
 */
export async function holdWorkCopy(context: V2Context, workspaceId: string): Promise<void> {
  const copy = copies.get(workspaceId) ?? { doc: new Y.Doc(), version: 0 };
  const { record, blobs } = await context.deps.documents.updatesSince(
    workspaceWorkLogId(workspaceId),
    copy.version,
  );
  for (const blob of blobs) apply(copy.doc, blob.bytes);
  copy.version = record.version;
  copies.set(workspaceId, copy);
}

/**
 * Records what a change to a workspace's work did to its items, and tells
 * the people it matters to (workNotices.ts). Call it
 * once the change is stored, with the version the log is then at, inside
 * inTurn. It never fails the request it follows: a change that could not be
 * recorded is still stored.
 */
export async function recordWorkChange(
  context: V2Context,
  workspaceId: string,
  version: number,
): Promise<void> {
  try {
    const logId = workspaceWorkLogId(workspaceId);
    let copy = copies.get(workspaceId);
    copies.delete(workspaceId);
    if (!copy || copy.version >= version) copy = { doc: new Y.Doc(), version: 0 };
    const { blobs } = await context.deps.documents.updatesSince(logId, copy.version);
    const versionOf = (blob: { meta: unknown }) => (blob.meta as { version: number }).version;
    for (const blob of blobs) if (versionOf(blob) < version) apply(copy.doc, blob.bytes);
    const before = itemsOf(copy.doc);
    const stateBefore = workStateOf(copy.doc);
    for (const blob of blobs) if (versionOf(blob) === version) apply(copy.doc, blob.bytes);
    copy.version = version;
    copies.set(workspaceId, copy);
    if (copies.size > MAX_COPIES) {
      const oldest = copies.keys().next().value;
      if (oldest !== undefined) copies.delete(oldest);
    }

    const at = new Date().toISOString();
    // Neither waits on the other going well: a notification that could not
    // be made leaves the record whole.
    await tellAboutWork(context, workspaceId, stateBefore, workStateOf(copy.doc), at).catch(
      (error: unknown) => console.error('Nobody was told about a change to work:', error),
    );
    const changes = changesBetween(before, itemsOf(copy.doc));
    if (changes.length === 0) return;
    const by = { userId: context.caller.principal.userId, name: context.caller.displayName };
    const historyId = workHistoryLogId(workspaceId);
    await historyLog.append(context, historyId, {
      t: 'add',
      entries: changes.map((change) => ({ ...change, id: randomUUID(), at, by })),
    });
    waiters.changed(historyId);
  } catch (error) {
    if (!isMissing(error)) console.error('Work history was not recorded:', error);
  }
}

/** Forgets the store's copies: for tests, which start many stores. */
export function forgetWorkCopies(): void {
  copies.clear();
}

const entryJson = (entry: Entry) => ({
  id: entry.id,
  itemId: entry.itemId,
  at: entry.at,
  field: entry.field,
  ...(entry.from !== undefined ? { from: entry.from } : {}),
  ...(entry.to !== undefined ? { to: entry.to } : {}),
  ...(entry.reason ? { reason: entry.reason } : {}),
  by: { id: entry.by.userId, name: entry.by.name },
});

/** Everything under /v2/workspaces/:id/work/history. */
export async function workspaceWorkHistory(context: V2Context, workspaceId: string): Promise<void> {
  const { method } = context;
  const entryId = context.parts[4];
  if (context.parts.length > 5) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const logId = workHistoryLogId(workspaceId);
  const answer = async (status: number) => {
    const log = await historyLog.read(context, logId);
    return context.send(status, {
      history: { workspaceId, version: log.version, items: log.state.map(entryJson) },
    });
  };

  if (entryId === undefined) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('work.history.read');
    await workspaceFor(context, workspaceId, 'document.read');
    const since = positiveInt(context.url.searchParams.get('since'), 'since');
    const wait = Math.min(
      positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
      MAX_WAIT_SECONDS,
    );
    if (wait > 0 && since !== undefined) {
      await waiters.wait(
        context.request,
        logId,
        async () => (await historyLog.version(context, logId)) !== since,
        wait,
      );
    }
    const log = await historyLog.read(context, logId);
    // Asked with the version already held, and nothing has changed.
    if (since !== undefined && since === log.version) {
      return context.send(200, { history: { workspaceId, version: log.version, items: null } });
    }
    return context.send(200, {
      history: { workspaceId, version: log.version, items: log.state.map(entryJson) },
    });
  }

  if (method !== 'PATCH') methodNotAllowed(context);
  context.describeForAudit('work.history.reason');
  const access = await workspaceFor(context, workspaceId, 'document.write');
  if (access.workspace.archivedAt) {
    fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
  }
  const body = await context.readJson();
  const reason = body.reason === null || body.reason === undefined ? null : body.reason;
  if (reason !== null && !REASONS.includes(reason as Reason)) {
    fail(400, 'bad-request', `reason is one of ${REASONS.join(', ')}, or null for none.`);
  }
  const log = await historyLog.read(context, logId);
  const entry = log.state.find((candidate) => candidate.id === entryId);
  if (!entry) fail(404, 'not-found', 'There is no such history entry.');
  if (entry.field !== 'sprint' || entry.to === undefined) {
    fail(409, 'conflict', 'Only an entry for joining a sprint has a reason.');
  }
  await historyLog.append(context, logId, { t: 'reason', id: entryId, reason: reason as Reason });
  waiters.changed(logId);
  await context.record({
    operation: 'work.history.reason',
    outcome: 'ok',
    subject: context.caller.subject,
    docId: null,
    detail: { workspaceId, entryId, reason },
  });
  return answer(200);
}
