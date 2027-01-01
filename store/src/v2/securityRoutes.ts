/**
 * /v2 workspace security: the services a workspace tracks, the vulnerability
 * scans imported for them, and what was decided about what the scans found.
 *
 *   GET    /v2/workspaces/:id/security                 the record and every update
 *   GET    /v2/workspaces/:id/security/updates?since=  updates after a version
 *   POST   /v2/workspaces/:id/security/updates         append one
 *   POST   /v2/workspaces/:id/security/compact         replace the log with a snapshot
 *   GET    /v2/workspaces/:id/security/scans/:scanId   what one scan found
 *   PUT    /v2/workspaces/:id/security/scans/:scanId   keep it, once
 *
 * Kept as the team is (teamRoutes.ts): a log of CRDT updates with the
 * workspace's roles deciding who may read it (viewer) and change it
 * (editor). It is a log of its own, apart from the workspace's work, so that
 * scan results are never part of what a document copies or exports.
 *
 * What each scan found is not in that log but in one of its own. It is nearly
 * all there is to store, and a log is compacted into a single piece, which
 * may only be so large. It is never changed: a scan taken back is only
 * removed from the record, so that taking it back can be undone.
 */
import { workspaceSecurityLogId, workspaceSecurityScanLogId } from '../documentCatalog.ts';
import { StoreError } from '../documentService.ts';
import { fromBase64, toBase64 } from '../httpService.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { ensureLog, workspaceLog } from './teamRoutes.ts';

/** /v2/workspaces/:id/security/scans/:scanId */
async function scanFindings(context: V2Context, workspaceId: string): Promise<void> {
  const { deps, method } = context;
  const scanId = context.parts[4];
  if (context.parts.length !== 5) {
    fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  }
  if (method !== 'GET' && method !== 'PUT') methodNotAllowed(context);
  context.describeForAudit(method === 'GET' ? 'security.scan.read' : 'security.scan.keep');
  await workspaceFor(context, workspaceId, method === 'GET' ? 'document.read' : 'document.write');
  if (!/^[A-Za-z0-9-]{1,80}$/.test(scanId)) {
    fail(400, 'invalid', 'A scan id is up to 80 letters, digits and hyphens.');
  }
  const logId = workspaceSecurityScanLogId(workspaceId, scanId);

  if (method === 'GET') {
    try {
      const { blobs } = await deps.documents.read(logId);
      if (blobs.length > 0) {
        return context.send(200, { scanId, bytes: toBase64(blobs[0].bytes) });
      }
    } catch (error) {
      if (!(error instanceof StoreError && error.reason === 'not-found')) throw error;
    }
    fail(404, 'not-found', 'There are no findings for that scan.');
  }

  const body = await context.readJson();
  const bytes = fromBase64(body.bytes, 'bytes');
  await ensureLog(context, logId);
  // A new log is at version 1, so a second write is a conflict.
  await deps.documents.append({ docId: logId, kind: 'update', bytes, expectedVersion: 1 });
  await context.record({
    operation: 'security.scan.keep',
    outcome: 'ok',
    subject: context.caller.subject,
    docId: null,
    detail: { workspaceId, scanId },
  });
  return context.send(201, { scanId });
}

/** Everything under /v2/workspaces/:id/security. */
export function workspaceSecurity(context: V2Context, workspaceId: string): Promise<void> {
  if (context.parts[3] === 'scans') return scanFindings(context, workspaceId);
  return workspaceLog(context, workspaceId, {
    name: 'security',
    logId: workspaceSecurityLogId(workspaceId),
  });
}
