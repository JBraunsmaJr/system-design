/**
 * /v2 workspace work: the tickets and epics that belong to a workspace, not
 * to one document, with the workspace's schedule.
 *
 *   GET    /v2/workspaces/:id/work                 the work and every update
 *   GET    /v2/workspaces/:id/work/updates?since=  updates after a version
 *   POST   /v2/workspaces/:id/work/updates         append one
 *   POST   /v2/workspaces/:id/work/compact         replace the log with a snapshot
 *   GET    /v2/workspaces/:id/work/ids             the prefix, and the next number
 *   PUT    /v2/workspaces/:id/work/ids             set the prefix
 *   POST   /v2/workspaces/:id/work/ids             take the next ids
 *   ...    /v2/workspaces/:id/work/comments        what is said about them: see commentRoutes.ts
 *   GET    /v2/workspaces/:id/work/people          who can be mentioned in a comment on them
 *   POST   /v2/workspaces/:id/work/comment-moves   take a promoted item's comments from a document
 *   ...    /v2/workspaces/:id/work/images, /files  what is shown in and attached to them: see imageRoutes.ts
 *   ...    /v2/workspaces/:id/work/history         what happened to them: see workHistory.ts
 *
 * The work is kept as the team is (teamRoutes.ts): a log of CRDT updates
 * the editor follows, so two people changing one ticket merge. The same
 * roles decide who may read it (viewer) and change it (editor).
 *
 * What a log like that cannot give is an id. Two browsers each choosing
 * "the next number" while apart would both choose 12. So the numbers are
 * handed out here, one writer at a time: an id is `PREFIX-number`, the
 * number never goes back, and none is ever given twice - not after an item
 * is deleted, and not after the prefix changes. The prefix is the
 * workspace's to choose (PLAT, OPS); changing it renames nothing that
 * already has an id.
 */
import { StoreError } from '../documentService.ts';
import { workspaceWorkIdsLogId, workspaceWorkLogId } from '../documentCatalog.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { moveCommentsToWorkspace, workspaceComments, workspacePeople } from './commentRoutes.ts';
import { workspaceWorkImages } from './imageRoutes.ts';
import { workspaceLog } from './teamRoutes.ts';
import { holdWorkCopy, inTurn, recordWorkChange, workspaceWorkHistory } from './workHistory.ts';

/** What ids start with until a workspace chooses. */
export const DEFAULT_ID_PREFIX = 'WORK';
/** A letter, then letters and digits: 2 to 10 in all, upper case. */
const PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;
/** The most ids taken in one request. */
export const MAX_IDS_PER_REQUEST = 100;
const KIND = 'work-ids';
/** Entries after which the log is rewritten as one. */
const COMPACT_AFTER = 200;
const ATTEMPTS = 12;
/** The longest wait before trying again. */
const MAX_BACKOFF_MS = 400;

interface IdState {
  prefix: string;
  /** The next number to give out. */
  next: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const isReason = (error: unknown, reason: string) =>
  error instanceof StoreError && error.reason === reason;

/** Where the numbering stands: each entry is the whole state after it, so
 * the last readable one is the answer. */
async function readIds(
  context: V2Context,
  logId: string,
): Promise<{ version: number; count: number; state: IdState }> {
  let state: IdState = { prefix: DEFAULT_ID_PREFIX, next: 1 };
  try {
    const { record, blobs } = await context.deps.documents.read(logId);
    for (const blob of blobs) {
      try {
        const value = JSON.parse(decoder.decode(blob.bytes)) as Partial<IdState>;
        if (
          typeof value.prefix === 'string' &&
          PREFIX_PATTERN.test(value.prefix) &&
          Number.isInteger(value.next) &&
          // Never backward, whatever an entry says.
          (value.next as number) >= state.next
        ) {
          state = { prefix: value.prefix, next: value.next as number };
        }
      } catch {
        // Not an entry: skipped.
      }
    }
    return { version: record.version, count: blobs.length, state };
  } catch (error) {
    if (!isReason(error, 'not-found')) throw error;
    return { version: 0, count: 0, state };
  }
}

async function ensureLog(context: V2Context, logId: string): Promise<void> {
  try {
    await context.deps.documents.head(logId);
    return;
  } catch (error) {
    if (!isReason(error, 'not-found')) throw error;
  }
  try {
    await context.deps.documents.create({ docId: logId });
  } catch (error) {
    if (!isReason(error, 'conflict')) throw error;
  }
}

/**
 * Reads where the numbering stands, decides what it becomes, and writes
 * that only if nobody else wrote in between - trying again when somebody
 * did. This is what makes two requests at once take different numbers.
 */
async function changeIds<T>(
  context: V2Context,
  logId: string,
  change: (state: IdState) => { state: IdState; result: T },
): Promise<T> {
  await ensureLog(context, logId);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = await readIds(context, logId);
    const { state, result } = change(current.state);
    const bytes = encoder.encode(JSON.stringify(state));
    try {
      if (current.count >= COMPACT_AFTER) {
        await context.deps.documents.compact(logId, {
          kind: KIND,
          bytes,
          expectedVersion: current.version,
        });
      } else {
        await context.deps.documents.append({
          docId: logId,
          kind: KIND,
          bytes,
          expectedVersion: current.version,
        });
      }
      return result;
    } catch (error) {
      if (!isReason(error, 'conflict')) throw error;
      // A different wait for each, or everyone who collided does so again.
      const longest = Math.min(MAX_BACKOFF_MS, 10 * 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * longest));
    }
  }
  return fail(409, 'conflict', 'Too many people are taking ids at once. Try again.');
}

/** Everything under /v2/workspaces/:id/work. */
export async function workspaceWork(context: V2Context, workspaceId: string): Promise<void> {
  if (context.parts[3] === 'comments') return workspaceComments(context, workspaceId);
  if (context.parts[3] === 'people' && context.parts.length === 4) {
    return workspacePeople(context, workspaceId);
  }
  if (context.parts[3] === 'comment-moves' && context.parts.length === 4) {
    return moveCommentsToWorkspace(context, workspaceId);
  }
  const kept = context.parts[3];
  if (kept === 'images' || kept === 'files') {
    return workspaceWorkImages(context, workspaceId, kept);
  }
  if (context.parts[3] === 'history') return workspaceWorkHistory(context, workspaceId);
  if (context.parts[3] !== 'ids') {
    return workspaceLog(context, workspaceId, {
      name: 'work',
      logId: workspaceWorkLogId(workspaceId),
      // What each change does to the items is recorded (workHistory.ts).
      inTurn: (work) => inTurn(workspaceId, work),
      onChanged: (version) => recordWorkChange(context, workspaceId, version),
      beforeCompact: () => holdWorkCopy(context, workspaceId),
    });
  }
  if (context.parts.length > 4) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const { method, caller } = context;
  const logId = workspaceWorkIdsLogId(workspaceId);
  const audit = (operation: string, detail: Record<string, unknown>) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });

  if (method === 'GET') {
    context.describeForAudit('work.ids.read');
    await workspaceFor(context, workspaceId, 'document.read');
    const { state } = await readIds(context, logId);
    return context.send(200, { ids: state });
  }

  if (method === 'PUT') {
    context.describeForAudit('work.ids.prefix');
    await workspaceFor(context, workspaceId, 'workspace.manage');
    const body = await context.readJson();
    const prefix = typeof body.prefix === 'string' ? body.prefix.trim().toUpperCase() : '';
    if (!PREFIX_PATTERN.test(prefix)) {
      fail(
        400,
        'invalid',
        'A prefix is 2 to 10 letters and digits, starting with a letter: PLAT, OPS2.',
      );
    }
    const state = await changeIds(context, logId, (current) => {
      const next = { ...current, prefix };
      return { state: next, result: next };
    });
    await audit('work.ids.prefix', { prefix });
    return context.send(200, { ids: state });
  }

  if (method === 'POST') {
    context.describeForAudit('work.ids.take');
    await workspaceFor(context, workspaceId, 'document.write');
    const body = await context.readJson();
    const count = body.count === undefined ? 1 : body.count;
    if (
      typeof count !== 'number' ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_IDS_PER_REQUEST
    ) {
      fail(400, 'invalid', `count is a whole number from 1 to ${MAX_IDS_PER_REQUEST}.`);
    }
    const taken = await changeIds(context, logId, (current) => {
      const ids = Array.from(
        { length: count },
        (_, index) => `${current.prefix}-${current.next + index}`,
      );
      const state = { ...current, next: current.next + count };
      return { state, result: { taken: ids, ids: state } };
    });
    await audit('work.ids.take', { first: taken.taken[0], count });
    return context.send(201, taken);
  }

  methodNotAllowed(context);
}
