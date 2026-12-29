/**
 * /v2 live presentation: where the person presenting a document's demo is.
 *
 *   GET    /v2/documents/:docId/presentation?since=  who is presenting, and where
 *   PUT    /v2/documents/:docId/presentation         present, or move to another beat
 *   DELETE /v2/documents/:docId/presentation         stop presenting
 *
 * and the same for a workspace's scrum, so that people who are not looking
 * at the presenter's screen see whose turn it is on their own:
 *
 *   GET    /v2/workspaces/:id/scrum?since=           who is presenting it, and where
 *   PUT    /v2/workspaces/:id/scrum                  present it, or move
 *   DELETE /v2/workspaces/:id/scrum                  stop presenting
 *
 * An audience follows a demo by reading this, so that people who may only
 * read a document can follow one too. They are deliberately not in the
 * document's live session: a peer there can send changes straight to the
 * others, and "read-only" would be a promise made by the viewer's own
 * browser. Here the roles are the store's to enforce: anyone who may read
 * the document may read the position (viewer), and only someone who may
 * change the document may set it (editor).
 *
 * The position says which demo and which beat, by id; a scrum's says whose
 * turn it is, what is shown of them and which ticket is open. It carries none of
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
import { presentationLogId, workspaceScrumLogId } from '../documentCatalog.ts';
import type { WorkspaceAction } from '../permissions.ts';
import { documentFor, fail, methodNotAllowed, type V2Context, workspaceFor } from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';

/** How long after its last write a position still counts as live. The
 * editor rewrites it well inside this. */
export const PRESENTATION_LIVE_SECONDS = 45;
const MAX_ID_LENGTH = 200;
const MAX_BEAT_INDEX = 100_000;

interface DemoPosition {
  demoId: string;
  beatKey: string;
  beatIndex: number;
}

const SCRUM_MODES = ['status', 'stuck'] as const;

interface ScrumPosition {
  /** A team member's id, or the wrap-up, as the editor names it. */
  at: string;
  mode: (typeof SCRUM_MODES)[number];
  /** The ticket the presenter has open. */
  itemId: string | null;
}

type Position = DemoPosition | ScrumPosition;

/** What is presented, and how the store knows who may do what with it. */
interface Place {
  logId: string;
  /** What a reply calls it. */
  name: 'presentation' | 'scrum';
  /** Named in every reply. */
  ident: { docId: string } | { workspaceId: string };
  requirePosition(body: Record<string, unknown>): Position;
  allow(action: WorkspaceAction): Promise<unknown>;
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

function requireDemoPosition(body: Record<string, unknown>): DemoPosition {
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

function requireScrumPosition(body: Record<string, unknown>): ScrumPosition {
  const { at, mode, itemId } = body;
  if (!boundedId(at)) fail(400, 'bad-request', `at is 1 to ${MAX_ID_LENGTH} characters.`);
  if (!SCRUM_MODES.includes(mode as ScrumPosition['mode'])) {
    fail(400, 'bad-request', `mode is one of: ${SCRUM_MODES.join(', ')}.`);
  }
  if (itemId !== null && !boundedId(itemId)) {
    fail(400, 'bad-request', `itemId is 1 to ${MAX_ID_LENGTH} characters, or null.`);
  }
  return { at, mode: mode as ScrumPosition['mode'], itemId };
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
  place: Place,
  { version, stored }: { version: number; stored: Stored | null },
) {
  const live = isLive(stored);
  return {
    ...place.ident,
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
export function documentPresentation(context: V2Context, docId: string): Promise<void> {
  return presentation(context, {
    logId: presentationLogId(docId),
    name: 'presentation',
    ident: { docId },
    requirePosition: requireDemoPosition,
    allow: (action) => documentFor(context, docId, action),
  });
}

/** Everything under /v2/workspaces/:id/scrum. */
export function workspaceScrum(context: V2Context, workspaceId: string): Promise<void> {
  return presentation(context, {
    logId: workspaceScrumLogId(workspaceId),
    name: 'scrum',
    ident: { workspaceId },
    requirePosition: requireScrumPosition,
    allow: (action) => workspaceFor(context, workspaceId, action),
  });
}

async function presentation(context: V2Context, place: Place): Promise<void> {
  const { caller, method } = context;
  const { logId, name, ident } = place;
  const docId = 'docId' in ident ? ident.docId : null;
  const send = (current: { version: number; stored: Stored | null }) =>
    context.send(200, { [name]: presentationJson(context, place, current) });
  const me = { userId: caller.principal.userId, name: caller.displayName };
  const audit = (operation: string) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId,
      ...('workspaceId' in ident ? { detail: ident } : {}),
    });

  if (method === 'GET') {
    context.describeForAudit(`${name}.read`, docId ?? undefined);
    // Allowed to read before being allowed to wait.
    await place.allow('document.read');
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
    return send(await readStored(context, logId));
  }

  if (method === 'PUT') {
    context.describeForAudit(`${name}.present`, docId ?? undefined);
    await place.allow('document.write');
    const position = place.requirePosition(await context.readJson());
    const before = await readStored(context, logId);
    const stored: Stored = { position, presenter: me, at: new Date().toISOString() };
    const version = await write(context, logId, stored);
    // Starting, or taking over from someone, is recorded; each beat is not.
    if (!isLive(before.stored) || before.stored.presenter.userId !== me.userId) {
      await audit(`${name}.start`);
    }
    return send({ version, stored });
  }

  if (method === 'DELETE') {
    context.describeForAudit(`${name}.end`, docId ?? undefined);
    await place.allow('document.write');
    const before = await readStored(context, logId);
    // Only the presenter's own: someone who stopped a moment after another
    // person took over must not end theirs.
    if (!isLive(before.stored) || before.stored.presenter.userId !== me.userId) {
      return send(before);
    }
    const stored: Stored = { position: null, presenter: me, at: new Date().toISOString() };
    const version = await write(context, logId, stored);
    await audit(`${name}.end`);
    return send({ version, stored });
  }

  methodNotAllowed(context);
}
