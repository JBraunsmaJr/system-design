/**
 * /v2 feedback: what the people watching a document's demos said about them.
 *
 *   GET    /v2/documents/:docId/feedback?since=        every item
 *   POST   /v2/documents/:docId/feedback               leave one
 *   PATCH  /v2/documents/:docId/feedback/:itemId       resolve, reopen, or link a requirement
 *   DELETE /v2/documents/:docId/feedback/:itemId       remove one
 *
 * Feedback is the one thing someone who may only read a document may add
 * to it, so it is not in the document: it is a log of its own beside it,
 * and a viewer who leaves feedback has still changed nothing else. Who may
 * do what:
 *
 *   - read it: anyone who may read the document (viewer);
 *   - leave an item: the same people (viewer);
 *   - resolve, reopen or link one: anyone who may change the document
 *     (editor);
 *   - remove one: an editor, or whoever wrote it.
 *
 * An item's author and time are the caller's and the store's, never taken
 * from the request, and so is its id. What the caller does send - the text
 * and where in the demo it was raised - is bounded, and the number of items
 * a document and a person may have is capped, since this is storage that a
 * viewer can write to.
 *
 * It is kept as a log of events in the document service, like a workspace's
 * team (`feedback:<document id>`, no catalog row), and read back by folding
 * them. A log that has grown long is replaced by one snapshot of where it
 * stands.
 */
import { randomUUID } from 'crypto';
import { StoreError } from '../documentService.ts';
import { positiveInt } from '../httpService.ts';
import { feedbackLogId } from '../documentCatalog.ts';
import { documentFor, fail, methodNotAllowed, type V2Context } from './context.ts';

export const MAX_FEEDBACK_TEXT = 2000;
/** Items a document may hold, resolved ones included. */
export const MAX_FEEDBACK_ITEMS = 1000;
/** Of which one person's. */
export const MAX_FEEDBACK_ITEMS_EACH = 200;
/** Events after which the log is rewritten as one snapshot. */
const COMPACT_AFTER_EVENTS = 400;
const MAX_ID = 200;
const MAX_LABEL = 200;
const MAX_QUOTE = 500;
const MAX_NODES = 50;
const MAX_BEAT_INDEX = 100_000;

type Subject =
  | { kind: 'scenario'; scenarioId: string; stepId: string; nodeIds: string[] }
  | { kind: 'code'; segmentId: string; stateId: string }
  | { kind: 'slide' | 'image'; segmentId: string };

interface Place {
  demoId: string;
  beatKey: string;
  beatIndex: number;
  demoTitle: string;
  segmentTitle: string;
  beatTitle: string;
  subject: Subject | null;
  /** The text on the beat that the feedback is about, if any was selected. */
  quote?: string;
}

interface Item {
  id: string;
  text: string;
  author: { userId: string; name: string | null };
  createdAt: string;
  place: Place;
  status: 'open' | 'resolved';
  requirementId: string | null;
}

type Event =
  | { t: 'add'; item: Item }
  | { t: 'status'; id: string; status: 'open' | 'resolved' }
  | { t: 'link'; id: string; requirementId: string | null }
  | { t: 'remove'; id: string }
  | { t: 'snapshot'; items: Item[] };

const isMissing = (error: unknown) => error instanceof StoreError && error.reason === 'not-found';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
const label = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_LABEL) : '');

function subjectOf(raw: unknown): Subject | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'scenario' && isId(raw.scenarioId) && isId(raw.stepId)) {
    const nodeIds = Array.isArray(raw.nodeIds) ? raw.nodeIds.filter(isId).slice(0, MAX_NODES) : [];
    return { kind: 'scenario', scenarioId: raw.scenarioId, stepId: raw.stepId, nodeIds };
  }
  if (raw.kind === 'code' && isId(raw.segmentId) && isId(raw.stateId)) {
    return { kind: 'code', segmentId: raw.segmentId, stateId: raw.stateId };
  }
  if ((raw.kind === 'slide' || raw.kind === 'image') && isId(raw.segmentId)) {
    return { kind: raw.kind, segmentId: raw.segmentId };
  }
  return null;
}

/** What a caller may say about an item: its text and its place. Everything
 * else about an item is decided here. Only known fields are kept. */
function requireDraft(body: Record<string, unknown>): { text: string; place: Place } {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text === '' || text.length > MAX_FEEDBACK_TEXT) {
    fail(400, 'bad-request', `Feedback is 1 to ${MAX_FEEDBACK_TEXT} characters.`);
  }
  const place = body.place;
  if (!isRecord(place) || !isId(place.demoId) || !isId(place.beatKey)) {
    fail(400, 'bad-request', 'Feedback says where it was raised: place.demoId and place.beatKey.');
  }
  const { beatIndex } = place;
  if (
    typeof beatIndex !== 'number' ||
    !Number.isInteger(beatIndex) ||
    beatIndex < 0 ||
    beatIndex > MAX_BEAT_INDEX
  ) {
    fail(400, 'bad-request', 'place.beatIndex is a whole number, counted from 0.');
  }
  const quote =
    typeof place.quote === 'string' ? place.quote.trim().slice(0, MAX_QUOTE).trimEnd() : '';
  return {
    text,
    place: {
      demoId: place.demoId,
      beatKey: place.beatKey,
      beatIndex,
      demoTitle: label(place.demoTitle),
      segmentTitle: label(place.segmentTitle),
      beatTitle: label(place.beatTitle),
      subject: subjectOf(place.subject),
      ...(quote ? { quote } : {}),
    },
  };
}

/** Where the log stands: its events applied in order. */
function fold(blobs: { bytes: Uint8Array }[]): Item[] {
  const items = new Map<string, Item>();
  for (const blob of blobs) {
    let event: Event;
    try {
      event = JSON.parse(decoder.decode(blob.bytes)) as Event;
    } catch {
      continue;
    }
    if (event.t === 'snapshot') {
      items.clear();
      for (const item of event.items) items.set(item.id, item);
    } else if (event.t === 'add') {
      items.set(event.item.id, event.item);
    } else if (event.t === 'remove') {
      items.delete(event.id);
    } else {
      const item = items.get(event.id);
      if (!item) continue;
      if (event.t === 'status') items.set(item.id, { ...item, status: event.status });
      else items.set(item.id, { ...item, requirementId: event.requirementId });
    }
  }
  return [...items.values()];
}

async function readLog(
  context: V2Context,
  logId: string,
): Promise<{ version: number; items: Item[]; events: number }> {
  try {
    const { record, blobs } = await context.deps.documents.read(logId);
    return { version: record.version, items: fold(blobs), events: blobs.length };
  } catch (error) {
    if (!isMissing(error)) throw error;
    return { version: 0, items: [], events: 0 };
  }
}

async function ensureLog(context: V2Context, logId: string): Promise<void> {
  try {
    await context.deps.documents.head(logId);
    return;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  try {
    await context.deps.documents.create({ docId: logId });
  } catch (error) {
    if (!(error instanceof StoreError && error.reason === 'conflict')) throw error;
  }
}

async function append(context: V2Context, logId: string, event: Event): Promise<void> {
  await context.deps.documents.append({
    docId: logId,
    kind: 'feedback',
    bytes: encoder.encode(JSON.stringify(event)),
  });
}

/** Rewrites a long log as one snapshot. Only if nothing was appended since
 * it was read: otherwise the next write tries again. */
async function tidy(context: V2Context, logId: string): Promise<void> {
  const log = await readLog(context, logId);
  if (log.events <= COMPACT_AFTER_EVENTS) return;
  const snapshot: Event = { t: 'snapshot', items: log.items };
  await context.deps.documents
    .compact(logId, {
      kind: 'feedback',
      bytes: encoder.encode(JSON.stringify(snapshot)),
      expectedVersion: log.version,
    })
    .catch(() => {});
}

function itemJson(context: V2Context, item: Item) {
  return {
    id: item.id,
    text: item.text,
    author: { id: item.author.userId, name: item.author.name },
    createdAt: item.createdAt,
    place: item.place,
    status: item.status,
    requirementId: item.requirementId,
    /** Whether the caller wrote it. */
    mine: item.author.userId === context.caller.principal.userId,
  };
}

/** Oldest first. Items of the same millisecond stay in the order they were
 * written (the sort is stable, and the log is in that order). */
const byTime = (a: Item, b: Item) => a.createdAt.localeCompare(b.createdAt);

/** Everything under /v2/documents/:docId/feedback. */
export async function documentFeedback(context: V2Context, docId: string): Promise<void> {
  const { caller, method } = context;
  const itemId = context.parts[3];
  if (context.parts.length > 4) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const logId = feedbackLogId(docId);
  const audit = (operation: string, detail?: Record<string, unknown>) =>
    context.record({ operation, outcome: 'ok', subject: caller.subject, docId, detail });
  const reply = async (status: number) => {
    const log = await readLog(context, logId);
    return context.send(status, {
      feedback: {
        docId,
        version: log.version,
        items: log.items.sort(byTime).map((item) => itemJson(context, item)),
      },
    });
  };
  /** Nothing in an archived workspace changes, feedback included. */
  const writable = (access: { workspace: { archivedAt?: unknown } }) => {
    if (access.workspace.archivedAt) {
      fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
    }
  };

  if (itemId === undefined) {
    if (method === 'GET') {
      context.describeForAudit('feedback.read', docId);
      await documentFor(context, docId, 'document.read');
      const since = positiveInt(context.url.searchParams.get('since'), 'since');
      const log = await readLog(context, logId);
      // Asked with the version already held, and nothing has changed: say
      // so, rather than send every item again.
      if (since !== undefined && since === log.version) {
        return context.send(200, { feedback: { docId, version: log.version, items: null } });
      }
      return context.send(200, {
        feedback: {
          docId,
          version: log.version,
          items: log.items.sort(byTime).map((item) => itemJson(context, item)),
        },
      });
    }

    if (method === 'POST') {
      context.describeForAudit('feedback.add', docId);
      // Reading the document is enough to say something about it.
      const { access } = await documentFor(context, docId, 'document.read');
      writable(access);
      const draft = requireDraft(await context.readJson());
      const log = await readLog(context, logId);
      const mine = log.items.filter((item) => item.author.userId === caller.principal.userId);
      if (log.items.length >= MAX_FEEDBACK_ITEMS || mine.length >= MAX_FEEDBACK_ITEMS_EACH) {
        fail(
          409,
          'quota',
          'This document has as much feedback as it can hold. Remove items that are no longer needed.',
        );
      }
      const item: Item = {
        id: randomUUID(),
        text: draft.text,
        author: { userId: caller.principal.userId, name: caller.displayName },
        createdAt: new Date().toISOString(),
        place: draft.place,
        status: 'open',
        requirementId: null,
      };
      await ensureLog(context, logId);
      await append(context, logId, { t: 'add', item });
      await audit('feedback.add', { itemId: item.id });
      await tidy(context, logId);
      return reply(201);
    }

    methodNotAllowed(context);
  }

  if (method === 'PATCH') {
    context.describeForAudit('feedback.update', docId);
    const { access } = await documentFor(context, docId, 'document.write');
    writable(access);
    const body = await context.readJson();
    const changesStatus = body.status !== undefined;
    const changesLink = body.requirementId !== undefined;
    if (changesStatus === changesLink) {
      fail(
        400,
        'bad-request',
        'Send either a status or a requirementId, not both and not neither.',
      );
    }
    if (changesStatus && body.status !== 'open' && body.status !== 'resolved') {
      fail(400, 'bad-request', 'status is "open" or "resolved".');
    }
    if (changesLink && body.requirementId !== null && !isId(body.requirementId)) {
      fail(400, 'bad-request', `requirementId is 1 to ${MAX_ID} characters, or null.`);
    }
    const log = await readLog(context, logId);
    if (!log.items.some((item) => item.id === itemId)) {
      fail(404, 'not-found', 'There is no such feedback.');
    }
    await append(
      context,
      logId,
      changesStatus
        ? { t: 'status', id: itemId, status: body.status as 'open' | 'resolved' }
        : { t: 'link', id: itemId, requirementId: body.requirementId as string | null },
    );
    await audit('feedback.update', {
      itemId,
      ...(changesStatus ? { status: body.status } : { requirementId: body.requirementId }),
    });
    await tidy(context, logId);
    return reply(200);
  }

  if (method === 'DELETE') {
    context.describeForAudit('feedback.remove', docId);
    const { access } = await documentFor(context, docId, 'document.read');
    writable(access);
    const log = await readLog(context, logId);
    const item = log.items.find((candidate) => candidate.id === itemId);
    if (!item) fail(404, 'not-found', 'There is no such feedback.');
    // Their own, or with the right to change the document.
    if (item.author.userId !== caller.principal.userId && access.role === 'viewer') {
      fail(403, 'forbidden', 'Only its author or an editor can remove feedback.');
    }
    await append(context, logId, { t: 'remove', id: itemId });
    await audit('feedback.remove', { itemId });
    await tidy(context, logId);
    return reply(200);
  }

  methodNotAllowed(context);
}
