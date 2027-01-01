/**
 * /v2 workspace team: the roster every document in a workspace shares.
 *
 *   GET    /v2/workspaces/:id/team                 the team and every update
 *   GET    /v2/workspaces/:id/team/updates?since=  updates after a version
 *   POST   /v2/workspaces/:id/team/updates         append one
 *   POST   /v2/workspaces/:id/team/compact         replace the log with a snapshot
 *
 * A team - its members, their time off, and the working-day settings - used
 * to be part of each document, so a workspace with ten documents had ten
 * rosters to keep in step. It is now one per workspace, which every document
 * there reads.
 *
 * It is stored exactly as a document's content is: an append-only log of
 * CRDT updates in the document service, so two people changing the roster at
 * once merge rather than overwrite, and the editor follows it with the same
 * code it follows a document with. What differs is how it is reached. The
 * log has no catalog row, so it is not a document: it is not listed, cannot
 * be opened, moved, deleted or held, and is addressed only through its
 * workspace, whose roles decide who may read it (viewer) and change it
 * (editor).
 *
 * The log is made the first time someone who may change it asks for it.
 * Until then a reader is told it is empty, at version 0.
 */
import { StoreError, type DocumentRecord } from '../documentService.ts';
import { fromBase64, positiveInt, positiveIntHeader, toBase64 } from '../httpService.ts';
import { workspaceTeamLogId } from '../documentCatalog.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';

const teamJson = (workspaceId: string, record: { version: number; updatedAt: string | null }) => ({
  workspaceId,
  version: record.version,
  updatedAt: record.updatedAt,
});

const blobsJson = (blobs: { meta: unknown; bytes: Uint8Array }[]) =>
  blobs.map((blob) => ({ ...(blob.meta as object), bytes: toBase64(blob.bytes) }));

const isMissing = (error: unknown) => error instanceof StoreError && error.reason === 'not-found';

const waiters = createChangeWaiters();
const teamChanged = (logId: string) => waiters.changed(logId);

/** Wakes the reads held open on one of a workspace's logs: for a change
 * made to it from somewhere other than its own routes. */
export const workspaceLogChanged = teamChanged;

/**
 * Holds a read open until the team has a version after `since`, the wait
 * runs out, or the caller goes away. This is what lets a change reach other
 * people at once without each browser asking every few seconds.
 */
function waitForChange(
  context: V2Context,
  logId: string,
  since: number,
  seconds: number,
): Promise<void> {
  return waiters.wait(
    context.request,
    logId,
    async () => {
      try {
        return (await context.deps.documents.head(logId)).version > since;
      } catch (error) {
        if (!isMissing(error)) throw error;
        return false;
      }
    },
    seconds,
  );
}

/** Makes the workspace's team log if it has none. Two people asking at once
 * both succeed: the second finds the first one's. */
export async function ensureLog(context: V2Context, logId: string): Promise<void> {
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

/**
 * Everything under /v2/workspaces/:id/team.
 *
 * The editor reads the team whenever someone opens the workspace or one of
 * its documents, and nothing else does, so a read is what counts as a visit
 * (WorkspaceStore.noteVisit).
 */
export function workspaceTeam(context: V2Context, workspaceId: string): Promise<void> {
  return workspaceLog(context, workspaceId, {
    name: 'team',
    logId: workspaceTeamLogId(workspaceId),
    onRead: () => context.deps.workspaces.noteVisit(workspaceId, context.caller.principal.userId),
  });
}

/**
 * A log of CRDT updates that belongs to a workspace: read it, follow it,
 * append to it, compact it. The team is one; the workspace's work
 * (workRoutes.ts) is another, kept and reached in exactly the same way.
 * `name` is the path segment, the key the log's version is answered under,
 * and the prefix of what is written to the audit trail.
 */
export async function workspaceLog(
  context: V2Context,
  workspaceId: string,
  {
    name,
    logId,
    inTurn = (work) => work(),
    onRead,
    onChanged,
    beforeCompact,
  }: {
    name: string;
    logId: string;
    /** Runs a change so that changes are made one at a time. */
    inTurn?: <T>(work: () => Promise<T>) => Promise<T>;
    /** Called when someone who may read the log does. */
    onRead?: () => Promise<void>;
    /** Told, in its turn, the version the log is at after a change. */
    onChanged?: (version: number) => Promise<void>;
    /** Called, in its turn, before the log is replaced by a snapshot. */
    beforeCompact?: () => Promise<void>;
  },
): Promise<void> {
  const { deps, caller, method } = context;
  const tail = context.parts[3];
  if (context.parts.length > 4) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const seenVersion = positiveIntHeader(context.request, 'if-document-version');
  const audit = (operation: string) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId },
    });

  /** A read: by anyone in the workspace. Someone who may also write gets a
   * log to write to; someone who may not is shown an empty one. */
  const reading = async (
    read: () => Promise<{
      record: { version: number };
      blobs: { meta: unknown; bytes: Uint8Array }[];
    }>,
  ) => {
    const access = await workspaceFor(context, workspaceId, 'document.read');
    await onRead?.();
    const mayWrite = access.role !== 'viewer' && !access.workspace.archivedAt;
    if (mayWrite) await ensureLog(context, logId);
    try {
      const result = await read();
      const record = result.record as DocumentRecord;
      return context.send(
        200,
        { [name]: teamJson(workspaceId, record), blobs: blobsJson(result.blobs) },
        record.version,
      );
    } catch (error) {
      if (!isMissing(error)) throw error;
      return context.send(
        200,
        { [name]: teamJson(workspaceId, { version: 0, updatedAt: null }), blobs: [] },
        0,
      );
    }
  };

  if (tail === undefined) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit(`${name}.read`);
    return reading(() => deps.documents.read(logId, { seenVersion }));
  }

  if (tail === 'updates') {
    if (method === 'GET') {
      context.describeForAudit(`${name}.updates`);
      const since = positiveInt(context.url.searchParams.get('since'), 'since') ?? 0;
      const wait = Math.min(
        positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
        MAX_WAIT_SECONDS,
      );
      if (wait > 0) {
        // Allowed to read before being allowed to wait.
        await workspaceFor(context, workspaceId, 'document.read');
        await waitForChange(context, logId, since, wait);
      }
      return reading(() => deps.documents.updatesSince(logId, since, { seenVersion }));
    }
    if (method === 'POST') {
      context.describeForAudit(`${name}.append`);
      await workspaceFor(context, workspaceId, 'document.write');
      const body = await context.readJson();
      await ensureLog(context, logId);
      const bytes = fromBase64(body.bytes, 'bytes');
      const appended = await inTurn(async () => {
        const stored = await deps.documents.append({
          docId: logId,
          kind: typeof body.kind === 'string' ? body.kind : 'update',
          bytes,
          expectedVersion:
            typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined,
        });
        await onChanged?.(stored.version);
        return stored;
      });
      teamChanged(logId);
      await audit(`${name}.append`);
      return context.send(201, { [name]: teamJson(workspaceId, appended) }, appended.version);
    }
    methodNotAllowed(context);
  }

  if (tail === 'compact') {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit(`${name}.compact`);
    await workspaceFor(context, workspaceId, 'document.write');
    const body = await context.readJson();
    await ensureLog(context, logId);
    const snapshot = fromBase64(body.bytes, 'bytes');
    const compacted = await inTurn(async () => {
      await beforeCompact?.();
      const stored = await deps.documents.compact(logId, {
        kind: typeof body.kind === 'string' ? body.kind : 'snapshot',
        bytes: snapshot,
        // As for a document: without this a snapshot made a moment ago would
        // erase an update someone else appended since.
        expectedVersion:
          typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined,
      });
      await onChanged?.(stored.version);
      return stored;
    });
    teamChanged(logId);
    await audit(`${name}.compact`);
    return context.send(200, { [name]: teamJson(workspaceId, compacted) }, compacted.version);
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}
