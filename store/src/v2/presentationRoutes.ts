/**
 * /v2 live presentation: where the person presenting a document's demo is.
 *
 *   GET    /v2/documents/:docId/presentation?since=  who is presenting, and where
 *   PUT    /v2/documents/:docId/presentation         present, or move to another beat
 *   DELETE /v2/documents/:docId/presentation         stop presenting
 *
 * An audience follows a demo by reading this, so that people who may only
 * read a document can follow one too. They are deliberately not in the
 * document's live session: a peer there can send changes straight to the
 * others, and "read-only" would be a promise made by the viewer's own
 * browser. Here the roles are the store's to enforce: anyone who may read
 * the document may read the position (viewer), and only someone who may
 * change the document may set it (editor).
 *
 * The position says which demo and which beat, by id. It carries none of
 * the document's content: a follower shows the beat from their own copy,
 * which they were allowed to read or they would not have one. The
 * presenter's name is the caller's, from their sign-in, never taken from
 * the request.
 *
 * It is kept the way a workspace's team is: a log in the document service
 * with no catalog row, here holding one small snapshot that each write
 * replaces. That gives it a version to wait on and makes it work the same
 * through every instance of the store. It is not part of the document: it
 * is not in its history and setting it does not change the document's
 * version.
 *
 * A presenter whose browser closes says nothing, so a position is only
 * live for a while after it was last written; the presenter's browser
 * writes it again every few seconds.
 */
import { StoreError } from '../documentService.ts';
import { positiveInt } from '../httpService.ts';
import { presentationLogId } from '../documentCatalog.ts';
import { documentFor, fail, methodNotAllowed, type V2Context } from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';

/** How long after its last write a position still counts as live. The
 * editor rewrites it well inside this. */
export const PRESENTATION_LIVE_SECONDS = 45;
const MAX_ID_LENGTH = 200;
const MAX_BEAT_INDEX = 100_000;

interface Position {
  demoId: string;
  beatKey: string;
  beatIndex: number;
}

interface Stored {
  position: Position | null;
  presenter: { userId: string; name: string | null };
  at: string;
}

const waiters = createChangeWaiters();
const isMissing = (error: unknown) => error instanceof StoreError && error.reason === 'not-found';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const boundedId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH;

function requirePosition(body: Record<string, unknown>): Position {
  const { demoId, beatKey, beatIndex } = body;
  if (!boundedId(demoId) || !boundedId(beatKey)) {
    fail(400, 'bad-request', `demoId and beatKey are 1 to ${MAX_ID_LENGTH} characters.`);
  }
  if (
    typeof beatIndex !== 'number' ||
    !Number.isInteger(beatIndex) ||
    beatIndex < 0 ||
    beatIndex > MAX_BEAT_INDEX
  ) {
    fail(400, 'bad-request', 'beatIndex is a whole number, counted from 0.');
  }
  return { demoId, beatKey, beatIndex };
}

/** What is stored, or nothing: a snapshot this code did not write is
 * treated as no presentation rather than trusted. */
function parseStored(bytes: Uint8Array | undefined): Stored | null {
  if (!bytes) return null;
  try {
    const value = JSON.parse(decoder.decode(bytes)) as Partial<Stored>;
    if (!value || typeof value.at !== 'string' || typeof value.presenter?.userId !== 'string') {
      return null;
    }
    return {
      position: value.position ?? null,
      presenter: { userId: value.presenter.userId, name: value.presenter.name ?? null },
      at: value.at,
    };
  } catch {
    return null;
  }
}

async function readStored(
  context: V2Context,
  logId: string,
): Promise<{ version: number; stored: Stored | null }> {
  try {
    const { record, blobs } = await context.deps.documents.read(logId);
    return { version: record.version, stored: parseStored(blobs[blobs.length - 1]?.bytes) };
  } catch (error) {
    if (!isMissing(error)) throw error;
    return { version: 0, stored: null };
  }
}

const isLive = (stored: Stored | null): stored is Stored & { position: Position } =>
  !!stored?.position && Date.now() - Date.parse(stored.at) < PRESENTATION_LIVE_SECONDS * 1000;

function presentationJson(
  context: V2Context,
  docId: string,
  { version, stored }: { version: number; stored: Stored | null },
) {
  const live = isLive(stored);
  return {
    docId,
    version,
    live,
    position: live ? stored.position : null,
    presenter: live ? stored.presenter : null,
    /** Whether the caller is the one presenting. */
    mine: live && stored.presenter.userId === context.caller.principal.userId,
    updatedAt: stored?.at ?? null,
  };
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

async function write(context: V2Context, logId: string, stored: Stored): Promise<number> {
  await ensureLog(context, logId);
  const written = await context.deps.documents.compact(logId, {
    kind: 'presentation',
    bytes: encoder.encode(JSON.stringify(stored)),
  });
  waiters.changed(logId);
  return written.version;
}

/** Everything under /v2/documents/:docId/presentation. */
export async function documentPresentation(context: V2Context, docId: string): Promise<void> {
  const { caller, method } = context;
  const logId = presentationLogId(docId);
  const me = { userId: caller.principal.userId, name: caller.displayName };
  const audit = (operation: string) =>
    context.record({ operation, outcome: 'ok', subject: caller.subject, docId });

  if (method === 'GET') {
    context.describeForAudit('presentation.read', docId);
    // Allowed to read before being allowed to wait.
    await documentFor(context, docId, 'document.read');
    const since = positiveInt(context.url.searchParams.get('since'), 'since') ?? 0;
    const wait = Math.min(
      positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
      MAX_WAIT_SECONDS,
    );
    if (wait > 0) {
      await waiters.wait(
        context.request,
        logId,
        async () => (await readStored(context, logId)).version > since,
        wait,
      );
    }
    const current = await readStored(context, logId);
    return context.send(200, { presentation: presentationJson(context, docId, current) });
  }

  if (method === 'PUT') {
    context.describeForAudit('presentation.present', docId);
    await documentFor(context, docId, 'document.write');
    const position = requirePosition(await context.readJson());
    const before = await readStored(context, logId);
    const stored: Stored = { position, presenter: me, at: new Date().toISOString() };
    const version = await write(context, logId, stored);
    // Starting, or taking over from someone, is recorded; each beat is not.
    if (!isLive(before.stored) || before.stored.presenter.userId !== me.userId) {
      await audit('presentation.start');
    }
    return context.send(200, {
      presentation: presentationJson(context, docId, { version, stored }),
    });
  }

  if (method === 'DELETE') {
    context.describeForAudit('presentation.end', docId);
    await documentFor(context, docId, 'document.write');
    const before = await readStored(context, logId);
    // Only the presenter's own: someone who stopped a moment after another
    // person took over must not end theirs.
    if (!isLive(before.stored) || before.stored.presenter.userId !== me.userId) {
      return context.send(200, { presentation: presentationJson(context, docId, before) });
    }
    const stored: Stored = { position: null, presenter: me, at: new Date().toISOString() };
    const version = await write(context, logId, stored);
    await audit('presentation.end');
    return context.send(200, {
      presentation: presentationJson(context, docId, { version, stored }),
    });
  }

  methodNotAllowed(context);
}
