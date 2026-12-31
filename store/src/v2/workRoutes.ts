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
 * workspace's to choose (PLAT, OPS), as long as no other workspace has or
 * had it (workIds.ts); changing it renames nothing that already has an id.
 */
import { workspaceWorkIdsLogId, workspaceWorkLogId } from '../documentCatalog.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { moveCommentsToWorkspace, workspaceComments, workspacePeople } from './commentRoutes.ts';
import { workspaceWorkImages } from './imageRoutes.ts';
import { workspaceLog } from './teamRoutes.ts';
import { changeIds, ownPrefixes, readIds, requirePrefix, setPrefix } from './workIds.ts';
import { holdWorkCopy, inTurn, recordWorkChange, workspaceWorkHistory } from './workHistory.ts';

/** The most ids taken in one request. A document is promoted in one, with
 * everything it has; MAX_COMMENT_MOVES goes with it. */
export const MAX_IDS_PER_REQUEST = 5000;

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
    // From before prefixes were kept apart.
    const shared = !(await ownPrefixes(context, workspaceId)).has(state.prefix);
    return context.send(200, { ids: { ...state, shared } });
  }

  if (method === 'PUT') {
    context.describeForAudit('work.ids.prefix');
    await workspaceFor(context, workspaceId, 'workspace.manage');
    const body = await context.readJson();
    const prefix = requirePrefix(body.prefix);
    const state = await setPrefix(context, workspaceId, prefix);
    await audit('work.ids.prefix', { prefix });
    return context.send(200, { ids: { ...state, shared: false } });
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
