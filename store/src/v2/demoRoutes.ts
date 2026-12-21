/**
 * /v2 workspace demos: the demos that belong to a workspace, not to one
 * document.
 *
 *   GET    /v2/workspaces/:id/demos                 the demos and every update
 *   GET    /v2/workspaces/:id/demos/updates?since=  updates after a version
 *   POST   /v2/workspaces/:id/demos/updates         append one
 *   POST   /v2/workspaces/:id/demos/compact         replace the log with a snapshot
 *
 * A demo made in the workspace's own view shows the workspace's plan and
 * scenarios from any of its documents, so it is no one document's to keep.
 * It is kept as the team is (teamRoutes.ts): a log of CRDT updates the
 * editor follows, with the same roles deciding who may read it (viewer) and
 * change it (editor). The images a demo shows travel in the same log, which
 * is why it is one of its own and not part of the workspace's work.
 */
import { workspaceDemosLogId } from '../documentCatalog.ts';
import type { V2Context } from './context.ts';
import { workspaceLog } from './teamRoutes.ts';

/** Everything under /v2/workspaces/:id/demos. */
export function workspaceDemos(context: V2Context, workspaceId: string): Promise<void> {
  return workspaceLog(context, workspaceId, {
    name: 'demos',
    logId: workspaceDemosLogId(workspaceId),
  });
}
