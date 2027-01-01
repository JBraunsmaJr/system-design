/**
 * The workspace API (/v2), over HTTP, against both backends.
 *
 * The server decides access in this API, so the most important thing to
 * check is refusal. The first half is a table of every route with the least
 * a caller needs for it; each route is then called by everyone who has less
 * than that, and must refuse them - without changing anything. The second
 * half checks that each route does its job for someone who is allowed.
 *
 * Refusals come in two kinds, deliberately:
 *   404 for someone with no role in the workspace - the same reply as for a
 *       workspace or document that does not exist;
 *   403 for someone who is in the workspace but whose role is not enough.
 *
 * Memory always; PostgreSQL when DATABASE_URL is set.
 */
import * as Y from 'yjs';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore.ts';
import { createDocumentService } from '../store/src/documentService.ts';
import {
  createHttpService,
  createMemoryAuditSink,
  type StoreBackend,
} from '../store/src/httpService.ts';
import { createMemoryUserDirectory, type UserDirectory } from '../store/src/userDirectory.ts';
import { createSessionStore, SESSION_COOKIE } from '../store/src/auth/sessions.ts';
import type { Provider } from '../store/src/auth/providers.ts';
import { createMemoryWorkspaceStore, type WorkspaceStore } from '../store/src/workspaces.ts';
import { createMemoryDocumentCatalog, type DocumentCatalog } from '../store/src/documentCatalog.ts';
import { createPostgresStore } from '../store/src/postgresStore.ts';
import { createPostgresUserDirectory } from '../store/src/postgresUserDirectory.ts';
import { createPostgresWorkspaceStore } from '../store/src/postgresWorkspaces.ts';
import { createPostgresDocumentCatalog } from '../store/src/postgresDocumentCatalog.ts';
import { createV2Api } from '../store/src/v2/api.ts';
import { createImageStore, createMemoryImageRows } from '../store/src/images/imageStore.ts';
import { forgetWorkCopies } from '../store/src/v2/workHistory.ts';
import { verifyRoomToken } from '../store/src/auth/roomTokens.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const DATABASE_URL = process.env.DATABASE_URL ?? '';
const ISSUER = 'https://store-v2.test';
const RELAY_SECRET = 'verify-store-v2-relay-secret-0123456789abcdef';
const ADMIN_GROUP = 'notebook-admin';
const EDITOR_ORIGIN = 'https://editor.example';

/** Sign-in is not under test here; sessions are made directly. */
const noProvider: Provider = {
  id: 'test',
  begin: async () => {
    throw new Error('not used');
  },
  complete: async () => {
    throw new Error('not used');
  },
  describe: () => ({ kind: 'oidc', clientId: 'test' }),
};

interface Backend {
  documents: StoreBackend;
  directory: UserDirectory;
  workspaces: WorkspaceStore;
  catalog: DocumentCatalog;
  dispose(): Promise<void>;
}

function memoryBackend(): Backend {
  const blobs = createMemoryBlobStore();
  const documents = createDocumentService<MemoryTx>({
    blobs,
    begin: () => blobs.begin(),
    commit: (tx) => blobs.commit(tx),
    rollback: (tx) => blobs.rollback(tx),
  }) as unknown as StoreBackend;
  const directory = createMemoryUserDirectory();
  const workspaces = createMemoryWorkspaceStore({
    userExists: (userId) =>
      directory.getUser(userId).then(
        () => true,
        () => false,
      ),
  });
  const catalog = createMemoryDocumentCatalog({
    workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
  });
  return { documents, directory, workspaces, catalog, dispose: async () => {} };
}

async function postgresBackend(): Promise<Backend> {
  const store = createPostgresStore({ connectionString: DATABASE_URL });
  await store.migrate();
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const cleanUp = async () => {
    await pool.query(`UPDATE documents SET legal_hold = FALSE WHERE doc_id LIKE 'v2t-%'`);
    await pool.query(`DELETE FROM documents WHERE doc_id LIKE 'v2t-%'`);
    await pool.query(
      `DELETE FROM workspace_documents WHERE workspace_id IN
         (SELECT workspace_id FROM workspaces WHERE name LIKE 'V2T %')`,
    );
    await pool.query(
      `DELETE FROM documents WHERE doc_id IN
         (SELECT 'workspace-team:' || workspace_id FROM workspaces WHERE name LIKE 'V2T %')`,
    );
    await pool.query(`DELETE FROM workspaces WHERE name LIKE 'V2T %'`);
    await pool.query('DELETE FROM users WHERE issuer = $1', [ISSUER]);
  };
  await cleanUp();
  return {
    documents: store as unknown as StoreBackend,
    directory: createPostgresUserDirectory(pool),
    workspaces: createPostgresWorkspaceStore(pool),
    catalog: createPostgresDocumentCatalog(pool),
    async dispose() {
      await cleanUp();
      await pool.end();
      await store.close();
    },
  };
}

interface Actor {
  name: string;
  userId: string;
  cookie: string;
}

interface Reply {
  status: number;
  body: Record<string, unknown>;
  version: string | null;
  reason: string;
  message: string;
}

const b64 = (text: string) => Buffer.from(text).toString('base64');

async function run(label: string, backend: Backend) {
  console.log(`\n=== ${label} ===`);
  const sessions = createSessionStore();
  const audit = createMemoryAuditSink();
  let origin = '';
  const server: Server = createHttpService({
    audit,
    providers: [noProvider],
    sessions,
    directory: backend.directory,
    publicUrl: () => origin,
    allowedOrigins: [EDITOR_ORIGIN],
    relayTokenSecret: RELAY_SECRET,
    v2: createV2Api({
      relayTokenSecret: RELAY_SECRET,
      workspaces: backend.workspaces,
      catalog: backend.catalog,
      documents: backend.documents,
      // Who may is what is tested here; the rest is verify-store-images.ts.
      images: createImageStore({ rows: createMemoryImageRows(async () => true), bucket: null }),
      directory: backend.directory,
      isAdmin: ({ groups }) => groups.includes(ADMIN_GROUP),
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [EDITOR_ORIGIN],
    }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function signIn(name: string, groups: string[] = []): Promise<Actor> {
    const user = await backend.directory.upsertUser({
      issuer: ISSUER,
      subject: name,
      displayName: name[0].toUpperCase() + name.slice(1),
    });
    const session = await sessions.create({
      issuer: ISSUER,
      subject: name,
      displayName: user.displayName,
      groups,
    });
    await sessions.setUserId(session.id, user.userId);
    return { name, userId: user.userId, cookie: `${SESSION_COOKIE}=${session.id}` };
  }

  async function call(
    actor: Actor | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    const response = await fetch(`${origin}/v2${path}`, {
      method,
      headers: {
        ...(actor ? { cookie: actor.cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    const error = (parsed.error ?? {}) as { reason?: string; message?: string };
    return {
      status: response.status,
      body: parsed,
      version: response.headers.get('x-document-version'),
      reason: error.reason ?? '',
      message: error.message ?? '',
    };
  }

  try {
    // --- The cast --------------------------------------------------------------
    const admin = await signIn('admin', [ADMIN_GROUP]);
    // A second administrator who creates nothing, so is in no workspace.
    const root = await signIn('root', [ADMIN_GROUP]);
    const olive = await signIn('olive'); // owner of A
    const ed = await signIn('ed'); // editor of A
    const vic = await signIn('vic'); // viewer of A
    const gil = await signIn('gil', ['platform-eng']); // editor of A through a group
    const mo = await signIn('mo'); // editor of A and of B
    const out = await signIn('out'); // editor of B only: an outsider to A

    // --- No sign-in needed -----------------------------------------------------
    const health = await call(null, 'GET', '/health');
    check(
      health.status === 200 && health.body.mode === 'trusted',
      'health needs no sign-in and says the server can read documents',
    );

    // --- Setting up: also the first checks that allowed things work ------------
    const createdA = await call(admin, 'POST', '/workspaces', { name: 'V2T Platform' });
    const A = (createdA.body.workspace as { workspaceId: string }).workspaceId;
    check(createdA.status === 201 && !!A, 'an administrator creates a workspace');
    const createdB = await call(admin, 'POST', '/workspaces', { name: 'V2T Payments' });
    const B = (createdB.body.workspace as { workspaceId: string }).workspaceId;

    const member = (workspace: string, who: Actor, role: string) =>
      call(admin, 'PUT', `/workspaces/${workspace}/members/${who.userId}`, { role });
    check((await member(A, olive, 'owner')).status === 200, 'and adds an owner');
    await member(A, ed, 'editor');
    await member(A, vic, 'viewer');
    await member(A, mo, 'editor');
    await member(B, mo, 'editor');
    await member(B, out, 'editor');
    check(
      (
        await call(olive, 'PUT', `/workspaces/${A}/groups`, {
          group: 'platform-eng',
          role: 'editor',
        })
      ).status === 200,
      'an owner maps a group to a role',
    );

    const D1 = 'v2t-d1';
    const createdDoc = await call(ed, 'POST', `/workspaces/${A}/documents`, {
      docId: D1,
      title: 'Northwind',
    });
    check(
      createdDoc.status === 201 && createdDoc.version === '1',
      'an editor creates a document, and the reply carries its version',
    );
    check(
      (await call(ed, 'POST', `/documents/${D1}/updates`, { bytes: b64('first') })).status === 201,
      'and appends an update to it',
    );

    // --- The refusal table -----------------------------------------------------
    // `needs` is the least a caller must be. Everyone below that is refused.
    type Needs = 'viewer' | 'editor' | 'owner' | 'admin' | 'signed-in';
    interface Route {
      method: string;
      path: string;
      body?: unknown;
      needs: Needs;
    }
    const routes: Route[] = [
      { method: 'GET', path: '/me', needs: 'signed-in' },
      { method: 'GET', path: '/me/notifications', needs: 'signed-in' },
      { method: 'GET', path: '/workspaces', needs: 'signed-in' },
      { method: 'POST', path: '/workspaces', body: { name: 'V2T Sneaky' }, needs: 'admin' },
      { method: 'GET', path: `/workspaces/${A}`, needs: 'viewer' },
      { method: 'PATCH', path: `/workspaces/${A}`, body: { name: 'V2T Renamed' }, needs: 'owner' },
      { method: 'POST', path: `/workspaces/${A}/archive`, needs: 'admin' },
      { method: 'POST', path: `/workspaces/${A}/restore`, needs: 'admin' },
      { method: 'GET', path: `/workspaces/${A}/members`, needs: 'viewer' },
      {
        method: 'PUT',
        path: `/workspaces/${A}/members/${vic.userId}`,
        body: { role: 'owner' },
        needs: 'owner',
      },
      { method: 'DELETE', path: `/workspaces/${A}/members/${ed.userId}`, needs: 'owner' },
      {
        method: 'PUT',
        path: `/workspaces/${A}/groups`,
        body: { group: 'everyone', role: 'owner' },
        needs: 'owner',
      },
      { method: 'DELETE', path: `/workspaces/${A}/groups?group=platform-eng`, needs: 'owner' },
      { method: 'GET', path: `/workspaces/${A}/people?query=ol`, needs: 'owner' },
      { method: 'GET', path: `/workspaces/${A}/documents`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/documents?deleted=true`, needs: 'editor' },
      {
        method: 'POST',
        path: `/workspaces/${A}/documents`,
        body: { docId: 'v2t-sneaky', title: 'Sneaky' },
        needs: 'editor',
      },
      { method: 'GET', path: `/documents/${D1}`, needs: 'viewer' },
      { method: 'PATCH', path: `/documents/${D1}`, body: { title: 'Defaced' }, needs: 'editor' },
      { method: 'PATCH', path: `/documents/${D1}`, body: { workspaceId: B }, needs: 'editor' },
      { method: 'DELETE', path: `/documents/${D1}`, needs: 'editor' },
      { method: 'POST', path: `/documents/${D1}/restore`, needs: 'editor' },
      { method: 'GET', path: `/documents/${D1}/updates?since=0`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/documents/${D1}/updates`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/documents/${D1}/compact`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      { method: 'GET', path: `/documents/${D1}/session`, needs: 'editor' },
      { method: 'GET', path: `/documents/${D1}/presentation`, needs: 'viewer' },
      { method: 'GET', path: `/documents/${D1}/presentation?since=0&wait=5`, needs: 'viewer' },
      {
        method: 'PUT',
        path: `/documents/${D1}/presentation`,
        body: { demoId: 'demo-x', beatKey: 'beat-x', beatIndex: 0 },
        needs: 'editor',
      },
      { method: 'DELETE', path: `/documents/${D1}/presentation`, needs: 'editor' },
      { method: 'GET', path: `/documents/${D1}/poker`, needs: 'viewer' },
      { method: 'GET', path: `/documents/${D1}/poker?since=0&wait=5`, needs: 'viewer' },
      { method: 'PUT', path: `/documents/${D1}/poker`, body: { action: 'join' }, needs: 'editor' },
      { method: 'DELETE', path: `/documents/${D1}/poker`, needs: 'editor' },
      { method: 'GET', path: `/workspaces/${A}/poker`, needs: 'viewer' },
      { method: 'PUT', path: `/workspaces/${A}/poker`, body: { action: 'join' }, needs: 'editor' },
      { method: 'DELETE', path: `/workspaces/${A}/poker`, needs: 'editor' },
      { method: 'GET', path: `/documents/${D1}/feedback`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/documents/${D1}/feedback`,
        body: { text: 'Hello', place: { demoId: 'demo-x', beatKey: 'beat-x', beatIndex: 0 } },
        needs: 'viewer',
      },
      {
        method: 'PATCH',
        path: `/documents/${D1}/feedback/no-such-item`,
        body: { status: 'resolved' },
        needs: 'editor',
      },
      { method: 'DELETE', path: `/documents/${D1}/feedback/no-such-item`, needs: 'viewer' },
      { method: 'GET', path: `/documents/${D1}/comments`, needs: 'viewer' },
      { method: 'GET', path: `/documents/${D1}/people`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/documents/${D1}/comments`,
        body: { itemId: 'REQ-1', text: 'Hello' },
        needs: 'viewer',
      },
      {
        method: 'PATCH',
        path: `/documents/${D1}/comments/no-such-comment`,
        body: { status: 'resolved' },
        needs: 'viewer',
      },
      { method: 'DELETE', path: `/documents/${D1}/comments/no-such-comment`, needs: 'editor' },
      { method: 'DELETE', path: `/documents/${D1}/comments?itemId=REQ-1`, needs: 'editor' },
      {
        method: 'PUT',
        path: `/documents/${D1}/comments?itemId=REQ-1`,
        body: { itemId: 'TICKET-1' },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/team`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/team/updates?since=0`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/team/updates`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/workspaces/${A}/team/compact`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/demos`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/demos/updates?since=0`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/demos/updates`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/workspaces/${A}/demos/compact`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/security`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/security/updates?since=0`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/security/updates`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/workspaces/${A}/security/compact`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      {
        method: 'PUT',
        path: `/workspaces/${A}/security/scans/scan-1`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      { method: 'GET', path: `/documents/${D1}/images/${'0'.repeat(64)}`, needs: 'viewer' },
      { method: 'PUT', path: `/documents/${D1}/images/${'0'.repeat(64)}`, needs: 'editor' },
      {
        method: 'POST',
        path: `/documents/${D1}/images`,
        body: { hash: '0'.repeat(64), from: { docId: D1 } },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/work/images/${'0'.repeat(64)}`, needs: 'viewer' },
      { method: 'PUT', path: `/workspaces/${A}/work/images/${'0'.repeat(64)}`, needs: 'editor' },
      {
        method: 'POST',
        path: `/workspaces/${A}/work/images`,
        body: { hash: '0'.repeat(64), from: { docId: D1 } },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/work`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/work/updates?since=0`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/work/updates`,
        body: { bytes: b64('tamper') },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/work/ids`, needs: 'viewer' },
      { method: 'POST', path: `/workspaces/${A}/work/ids`, body: {}, needs: 'editor' },
      { method: 'GET', path: `/workspaces/${A}/work/history`, needs: 'viewer' },
      {
        method: 'PATCH',
        path: `/workspaces/${A}/work/history/no-such-entry`,
        body: { reason: 'bug' },
        needs: 'editor',
      },
      { method: 'GET', path: `/workspaces/${A}/work/comments`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/work/people`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/scrum`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/scrum?since=0&wait=5`, needs: 'viewer' },
      {
        method: 'PUT',
        path: `/workspaces/${A}/scrum`,
        body: { at: 'm-x', mode: 'status', itemId: null },
        needs: 'editor',
      },
      { method: 'DELETE', path: `/workspaces/${A}/scrum`, needs: 'editor' },
      {
        method: 'POST',
        path: `/workspaces/${A}/work/comments`,
        body: { itemId: 'WORK-1', text: 'tamper' },
        needs: 'viewer',
      },
      {
        method: 'DELETE',
        path: `/workspaces/${A}/work/comments/no-such-comment`,
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/workspaces/${A}/work/comment-moves`,
        body: { docId: D1, moves: [{ from: 'REQ-1', to: 'WORK-1' }] },
        needs: 'editor',
      },
      { method: 'PUT', path: `/documents/${D1}/hold`, body: { reason: 'x' }, needs: 'admin' },
      { method: 'DELETE', path: `/documents/${D1}/hold`, needs: 'admin' },
      { method: 'POST', path: `/documents/${D1}/purge`, needs: 'admin' },
    ];

    const RANK: Record<Needs, number> = {
      'signed-in': 0,
      viewer: 1,
      editor: 2,
      owner: 3,
      admin: 4,
    };
    // Each caller's standing in workspace A.
    const callers: { actor: Actor | null; label: string; rank: number; inA: boolean }[] = [
      { actor: null, label: 'nobody signed in', rank: -1, inA: false },
      { actor: out, label: 'an outsider', rank: 0, inA: false },
      { actor: vic, label: 'a viewer', rank: 1, inA: true },
      { actor: ed, label: 'an editor', rank: 2, inA: true },
      { actor: gil, label: 'an editor through a group', rank: 2, inA: true },
      { actor: olive, label: 'an owner', rank: 3, inA: true },
    ];

    console.log(`\n  -- refusals: ${routes.length} routes --`);
    for (const route of routes) {
      for (const caller of callers) {
        if (caller.rank >= RANK[route.needs]) continue;
        const reply = await call(caller.actor, route.method, route.path, route.body);
        // Not signed in: 401. Store-wide actions: 403 for everyone else.
        // Otherwise an outsider sees nothing (404) and a member whose role
        // is too low is told so (403).
        const expected =
          caller.actor === null ? 401 : route.needs === 'admin' || caller.inA ? 403 : 404;
        check(
          reply.status === expected,
          `${route.method} ${route.path
            .replace(A, 'A')
            .replace(B, 'B')
            .replace(
              /\/members\/[^/?]+/,
              '/members/:user',
            )} refuses ${caller.label} with ${expected}${reply.status === expected ? '' : ` (got ${reply.status} ${reply.reason})`}`,
        );
      }
    }

    // None of that changed anything.
    const afterRefusals = await call(admin, 'GET', `/workspaces/${A}`);
    check(
      (afterRefusals.body.workspace as { name: string; archivedAt: unknown }).name ===
        'V2T Platform' &&
        (afterRefusals.body.workspace as { archivedAt: unknown }).archivedAt === null,
      'after every refusal the workspace has its name and is not archived',
    );
    const membersAfter = await call(admin, 'GET', `/workspaces/${A}/members`);
    const roleOf = (reply: Reply, userId: string) =>
      (reply.body.members as { userId: string; role: string }[]).find((m) => m.userId === userId)
        ?.role;
    check(
      roleOf(membersAfter, vic.userId) === 'viewer' &&
        roleOf(membersAfter, ed.userId) === 'editor' &&
        (membersAfter.body.groups as { group: string }[]).map((g) => g.group).join(',') ===
          'platform-eng',
      'members and group mappings are as they were',
    );
    const docAfter = await call(admin, 'GET', `/documents/${D1}`);
    const docOf = (reply: Reply) =>
      reply.body.document as {
        title: string;
        version: number;
        workspaceId: string;
        deletedAt: string | null;
        legalHold: unknown;
      };
    check(
      docOf(docAfter).title === 'Northwind' &&
        docOf(docAfter).version === 2 &&
        docOf(docAfter).workspaceId === A &&
        docOf(docAfter).deletedAt === null &&
        docOf(docAfter).legalHold === null &&
        (docAfter.body.blobs as unknown[]).length === 1,
      'the document has its title, version, workspace and single update',
    );
    check(
      (await call(admin, 'GET', '/workspaces')).body.workspaces !== undefined &&
        ((await call(admin, 'GET', '/workspaces')).body.workspaces as { name: string }[]).every(
          (w) => w.name !== 'V2T Sneaky',
        ),
      'and no workspace was created',
    );
    const scan = `/workspaces/${A}/security/scans/scan-once`;
    const noScan = await call(vic, 'GET', scan);
    const kept = await call(ed, 'PUT', scan, { bytes: b64('found') });
    const rewritten = await call(ed, 'PUT', scan, { bytes: b64('changed') });
    check(
      noScan.status === 404 &&
        kept.status === 201 &&
        rewritten.status === 409 &&
        (await call(vic, 'GET', scan)).body.bytes === b64('found'),
      'what a scan found is kept once, and never changed',
    );
    const denied = audit.all().filter((entry) => entry.outcome === 'denied');
    check(
      denied.some((e) => e.operation === 'document.append' && e.docId === D1) &&
        denied.some((e) => e.operation === 'workspace.rename'),
      'refusals are in the audit trail, named by what was attempted',
    );

    // An outsider cannot tell a real workspace or document from a missing one.
    const realWs = await call(out, 'GET', `/workspaces/${A}`);
    const fakeWs = await call(out, 'GET', '/workspaces/ws_does-not-exist');
    check(
      realWs.status === 404 && fakeWs.status === 404 && realWs.message === fakeWs.message,
      'to an outsider a real workspace and a missing one give the same reply',
    );
    const realDoc = await call(out, 'GET', `/documents/${D1}`);
    const fakeDoc = await call(out, 'GET', '/documents/v2t-does-not-exist');
    check(
      realDoc.status === 404 && fakeDoc.status === 404 && realDoc.message === fakeDoc.message,
      'and so do a real document and a missing one',
    );

    // --- Who am I, and what can I see -------------------------------------------
    console.log('\n  -- allowed --');
    const meAdmin = await call(admin, 'GET', '/me');
    const meEd = await call(ed, 'GET', '/me');
    check(
      meAdmin.body.isAdmin === true &&
        meAdmin.body.canCreateWorkspaces === true &&
        meEd.body.isAdmin === false &&
        meEd.body.canCreateWorkspaces === false &&
        (meEd.body.user as { displayName: string }).displayName === 'Ed',
      '/me says who the caller is and what they may do store-wide',
    );
    const listFor = async (actor: Actor, query = '') =>
      ((await call(actor, 'GET', `/workspaces${query}`)).body.workspaces as {
        name: string;
        role: string;
        via: { kind: string; group?: string };
      }[]) ?? [];
    const summary = async (actor: Actor, query = '') =>
      (await listFor(actor, query))
        .filter((w) => w.name.startsWith('V2T '))
        .map((w) => `${w.name.slice(4)}:${w.role}:${w.via.kind}`)
        .join(' | ');
    check((await summary(vic)) === 'Platform:viewer:member', 'a viewer lists their one workspace');
    check(
      (await summary(mo)) === 'Payments:editor:member | Platform:editor:member',
      'a member of two lists both, in name order',
    );
    check((await summary(gil)) === 'Platform:editor:group', 'someone in a mapped group is in');
    check(
      (await summary(admin)) === 'Payments:owner:member | Platform:owner:member',
      'whoever creates a workspace is its first owner, as a member',
    );
    check(
      (await summary(root)) === 'Payments:owner:admin | Platform:owner:admin',
      'an administrator who was added to nothing still lists every workspace, as an owner',
    );

    // --- Workspaces --------------------------------------------------------------
    check(
      (await call(admin, 'POST', '/workspaces', { name: 'v2t platform' })).status === 409,
      'a workspace name already taken is refused with 409',
    );
    check(
      (await call(admin, 'POST', '/workspaces', { name: '  ' })).status === 400,
      'a blank name is refused with 400',
    );
    const renamed = await call(olive, 'PATCH', `/workspaces/${A}`, { name: 'V2T Platform Team' });
    check(
      renamed.status === 200 &&
        (renamed.body.workspace as { name: string }).name === 'V2T Platform Team',
      'an owner renames their workspace',
    );
    await call(olive, 'PATCH', `/workspaces/${A}`, { name: 'V2T Platform' });
    check(
      (await call(vic, 'PATCH', `/workspaces/${A}`, { classification: 'SECRET' })).status === 403,
      'someone who does not own the workspace cannot change its marking',
    );
    const marking = await call(olive, 'PATCH', `/workspaces/${A}`, { classification: 'cui' });
    const seen = await call(vic, 'GET', `/workspaces/${A}`);
    check(
      marking.status === 200 &&
        (seen.body.workspace as { classification: string }).classification === 'CUI' &&
        (seen.body.workspace as { name: string }).name === 'V2T Platform',
      'an owner marks the workspace, and everyone in it is told the marking',
    );
    check(
      (await call(olive, 'PATCH', `/workspaces/${A}`, { classification: 7 })).status === 400 &&
        (await call(olive, 'PATCH', `/workspaces/${A}`, { classification: 'CUI', name: 'X' }))
          .status === 400,
      'a marking that is not text, or one sent with a name, is refused',
    );
    await call(olive, 'PATCH', `/workspaces/${A}`, { classification: null });

    // --- Members and groups --------------------------------------------------------
    const promoted = await call(olive, 'PUT', `/workspaces/${A}/members/${vic.userId}`, {
      role: 'editor',
    });
    check(
      promoted.status === 200 && (promoted.body.member as { role: string }).role === 'editor',
      "an owner changes someone's role",
    );
    check(
      (await call(vic, 'POST', `/documents/${D1}/updates`, { bytes: b64('now allowed') }))
        .status === 201,
      'and the new role applies on their very next request',
    );
    await call(olive, 'PUT', `/workspaces/${A}/members/${vic.userId}`, { role: 'viewer' });
    check(
      (await call(olive, 'PUT', `/workspaces/${A}/members/u-nobody`, { role: 'viewer' })).status ===
        404,
      'adding a user who does not exist is 404',
    );
    check(
      (await call(olive, 'PUT', `/workspaces/${A}/members/${vic.userId}`, { role: 'admin' }))
        .status === 400,
      'a role that is not viewer, editor or owner is 400',
    );
    const people = await call(olive, 'GET', `/workspaces/${A}/people?query=ol`);
    check(
      people.status === 200 &&
        (people.body.people as { displayName: string }[]).some((p) => p.displayName === 'Olive'),
      'an owner can search for people to add, by name',
    );
    check(
      (await call(olive, 'GET', `/workspaces/${A}/people?query=o`)).status === 400,
      'but not with a single character',
    );

    // Someone in only through a group is known once they have opened it.
    const mentionable = async () =>
      (
        (await call(olive, 'GET', `/workspaces/${A}/work/people`)).body.people as {
          displayName: string;
        }[]
      ).map((p) => p.displayName);
    // Every kind of access has been tried by now, the team included.
    check(
      (await call(gil, 'GET', `/workspaces/${A}/team`)).status === 200 &&
        (await mentionable()).includes('Gil'),
      'someone who has opened the workspace through a group can be mentioned there',
    );
    check(
      (await call(out, 'GET', `/workspaces/${A}/team`)).status === 404 &&
        !(await mentionable()).includes('Out'),
      'someone who tried to and was not let in cannot',
    );
    const gilNoGroup = await signIn('gil', []);
    check(
      (await call(gilNoGroup, 'GET', `/workspaces/${A}`)).status === 404,
      'signing in without the group means no access: membership is read from the sign-in, not stored',
    );
    check(
      (await call(olive, 'DELETE', `/workspaces/${A}/groups?group=platform-eng`)).status === 200 &&
        (await call(gil, 'GET', `/documents/${D1}`)).status === 404,
      'removing a group mapping removes access for people who came in through it, at once',
    );
    check(!(await mentionable()).includes('Gil'), 'and they can no longer be mentioned');
    check(
      (await call(olive, 'DELETE', `/workspaces/${A}/groups?group=platform-eng`)).status === 404,
      'removing a mapping that is not there is 404',
    );
    check(
      (await call(olive, 'DELETE', `/workspaces/${A}/groups`)).status === 400,
      'and removing without naming a group is refused',
    );

    // A group is called whatever the identity provider calls it. Keycloak's
    // full paths start with a slash and may contain more, so the name is
    // never part of the address, where a proxy could rewrite it.
    const PATHED = '/engineering/platform eng';
    const mapped = await call(olive, 'PUT', `/workspaces/${A}/groups`, {
      group: PATHED,
      role: 'viewer',
    });
    const pat = await signIn('pat', [PATHED]);
    const lookalike = await signIn('lou', ['engineering/platform eng']);
    check(
      mapped.status === 200 &&
        (mapped.body.group as { group: string }).group === PATHED &&
        (await call(pat, 'GET', `/workspaces/${A}`)).status === 200,
      'a group whose name is a path with slashes and a space is mapped as it is, and gives its members the role',
    );
    check(
      (await call(lookalike, 'GET', `/workspaces/${A}`)).status === 404,
      'a group that differs only by its leading slash is another group',
    );
    check(
      (
        await call(olive, 'PUT', `/workspaces/${A}/groups/${encodeURIComponent(PATHED)}`, {
          role: 'owner',
        })
      ).status === 404,
      'the name is not accepted in the address',
    );
    check(
      (await call(olive, 'DELETE', `/workspaces/${A}/groups?group=${encodeURIComponent(PATHED)}`))
        .status === 200 && (await call(pat, 'GET', `/workspaces/${A}`)).status === 404,
      'and it is removed by the same name',
    );
    const removedEd = await call(olive, 'DELETE', `/workspaces/${A}/members/${ed.userId}`);
    check(
      removedEd.status === 200 && (await call(ed, 'GET', `/documents/${D1}`)).status === 404,
      'a removed member loses access at once',
    );
    await call(olive, 'PUT', `/workspaces/${A}/members/${ed.userId}`, { role: 'editor' });

    // --- Documents -------------------------------------------------------------------
    check(
      (await call(out, 'POST', `/workspaces/${B}/documents`, { docId: D1, title: 'Mine now' }))
        .status === 409,
      'a document id cannot be reused, even in another workspace by someone who cannot see the original',
    );
    check(
      (await call(admin, 'GET', `/documents/${D1}`)).body.document !== undefined &&
        docOf(await call(admin, 'GET', `/documents/${D1}`)).workspaceId === A,
      'and the original stays where it was',
    );
    for (const bad of ['has space', '../etc', '']) {
      check(
        (await call(ed, 'POST', `/workspaces/${A}/documents`, { docId: bad, title: 'x' }))
          .status === 400,
        `the document id ${JSON.stringify(bad)} is 400`,
      );
    }
    const read = await call(vic, 'GET', `/documents/${D1}`);
    check(
      read.status === 200 &&
        (read.body.blobs as { bytes: string }[]).map((b) => b.bytes).join(',') ===
          [b64('first'), b64('now allowed')].join(',') &&
        read.version === '3',
      'a viewer reads a document: every update, in order, with the version header',
    );
    const since = await call(vic, 'GET', `/documents/${D1}/updates?since=2`);
    check(
      (since.body.blobs as { bytes: string }[]).map((b) => b.bytes).join(',') ===
        b64('now allowed'),
      'and can ask for only the updates after a version',
    );
    check(
      (
        await call(ed, 'POST', `/documents/${D1}/updates`, {
          bytes: b64('stale'),
          expectedVersion: 1,
        })
      ).status === 409,
      'an append against a version that has moved on is 409',
    );
    const staleCompact = await call(ed, 'POST', `/documents/${D1}/compact`, {
      bytes: b64('made from an old state'),
      expectedVersion: 2,
    });
    check(
      staleCompact.status === 409 &&
        ((await call(vic, 'GET', `/documents/${D1}`)).body.blobs as unknown[]).length === 2,
      'a snapshot made from a version that has moved on is 409, and erases nothing',
    );
    const compacted = await call(ed, 'POST', `/documents/${D1}/compact`, {
      bytes: b64('snapshot'),
      expectedVersion: 3,
    });
    const afterCompact = await call(vic, 'GET', `/documents/${D1}`);
    check(
      compacted.status === 200 &&
        (afterCompact.body.blobs as { bytes: string }[]).map((b) => b.bytes).join(',') ===
          b64('snapshot'),
      'an editor compacts the log into one snapshot',
    );
    const retitled = await call(ed, 'PATCH', `/documents/${D1}`, { title: '  Northwind  v2 ' });
    check(
      retitled.status === 200 && docOf(retitled).title === 'Northwind v2',
      'an editor retitles a document',
    );
    check(
      (await call(ed, 'PATCH', `/documents/${D1}`, { title: 'x', workspaceId: B })).status ===
        400 && (await call(ed, 'PATCH', `/documents/${D1}`, {})).status === 400,
      'a change must be a title or a move, one at a time',
    );
    const listed = await call(vic, 'GET', `/workspaces/${A}/documents`);
    check(
      (listed.body.documents as { docId: string; title: string }[])
        .map((d) => `${d.docId}:${d.title}`)
        .join(',') === `${D1}:Northwind v2`,
      'a workspace lists its documents with their titles',
    );

    // Delete and restore.
    const deleted = await call(ed, 'DELETE', `/documents/${D1}`);
    check(
      deleted.status === 200 && docOf(deleted).deletedAt !== null,
      'an editor deletes a document',
    );
    check(
      ((await call(vic, 'GET', `/workspaces/${A}/documents`)).body.documents as unknown[])
        .length === 0,
      'it leaves the list',
    );
    check(
      (
        (await call(ed, 'GET', `/workspaces/${A}/documents?deleted=true`)).body
          .documents as unknown[]
      ).length === 1,
      'but an editor can still list it among the deleted',
    );
    check((await call(vic, 'GET', `/documents/${D1}`)).status === 410, 'reading it is 410, gone');
    check(
      (await call(ed, 'POST', `/documents/${D1}/restore`)).status === 200 &&
        (await call(vic, 'GET', `/documents/${D1}`)).status === 200,
      'and an editor restores it',
    );
    check(
      (await call(ed, 'POST', `/documents/${D1}/restore`)).status === 409,
      'restoring a document that is not deleted is 409',
    );

    // Moving.
    check(
      (await call(ed, 'PATCH', `/documents/${D1}`, { workspaceId: B })).status === 404,
      'an editor cannot move a document into a workspace they cannot see: 404, as if it did not exist',
    );
    check(
      (await call(olive, 'PUT', `/workspaces/${A}/members/${out.userId}`, { role: 'viewer' }))
        .status === 200 &&
        (await call(out, 'PATCH', `/documents/${D1}`, { workspaceId: B })).status === 403,
      'a viewer of the source cannot move a document out, even into a workspace they can edit',
    );
    await call(olive, 'DELETE', `/workspaces/${A}/members/${out.userId}`);
    const moved = await call(mo, 'PATCH', `/documents/${D1}`, { workspaceId: B });
    check(
      moved.status === 200 && docOf(moved).workspaceId === B,
      'an editor of both workspaces moves it',
    );
    check(
      (await call(vic, 'GET', `/documents/${D1}`)).status === 404 &&
        (await call(out, 'GET', `/documents/${D1}`)).status === 200,
      "access follows the document: the old workspace's viewer loses it, the new workspace's editor gains it",
    );
    await call(mo, 'PATCH', `/documents/${D1}`, { workspaceId: A });

    // Holds and purging.
    const held = await call(admin, 'PUT', `/documents/${D1}/hold`, { reason: 'litigation' });
    check(
      held.status === 200 &&
        (docOf(held).legalHold as { reason: string } | null)?.reason === 'litigation',
      'an administrator places a legal hold',
    );
    check(
      (await call(admin, 'PUT', `/documents/${D1}/hold`, { reason: ' ' })).status === 400,
      'a hold needs a reason',
    );
    check(
      (await call(admin, 'POST', `/documents/${D1}/purge`)).status === 409,
      'a held document cannot be purged',
    );
    check(
      (await call(admin, 'DELETE', `/documents/${D1}/hold`)).status === 200 &&
        (await call(admin, 'POST', `/documents/${D1}/purge`)).status === 200,
      'once released, an administrator purges it',
    );
    check(
      (await call(admin, 'GET', `/documents/${D1}`)).status === 404 &&
        (
          (await call(admin, 'GET', `/workspaces/${A}/documents?deleted=true`)).body
            .documents as unknown[]
        ).length === 0,
      'and it is gone from the store and from the workspace',
    );

    // --- Archiving ---------------------------------------------------------------------
    const D2 = 'v2t-d2';
    await call(ed, 'POST', `/workspaces/${A}/documents`, { docId: D2, title: 'Kept' });
    check(
      (await call(admin, 'POST', `/workspaces/${A}/archive`)).status === 200,
      'an administrator archives a workspace',
    );
    check(
      (await call(olive, 'GET', `/workspaces/${A}`)).status === 404 &&
        (await call(ed, 'GET', `/documents/${D2}`)).status === 404 &&
        (await summary(olive)) === '',
      'it and its documents disappear for its members, the owner included',
    );
    check(
      (await call(root, 'GET', `/documents/${D2}`)).status === 200 &&
        (await summary(root)) === 'Payments:owner:admin' &&
        (await summary(root, '?archived=true')) === 'Payments:owner:admin | Platform:owner:admin',
      'an administrator can still read it, and lists it only when asking for archived workspaces',
    );
    const archivedWrite = await call(root, 'POST', `/documents/${D2}/updates`, {
      bytes: b64('no'),
    });
    check(
      archivedWrite.status === 403 && /archived/i.test(archivedWrite.message),
      'nothing in it can be changed, even by an administrator, and the reply says why',
    );
    check(
      (await call(olive, 'GET', `/workspaces?archived=true`)).status === 200 &&
        (await summary(olive, '?archived=true')) === '',
      'asking for archived workspaces shows a non-administrator none',
    );
    check(
      (await call(admin, 'POST', `/workspaces/${A}/restore`)).status === 200 &&
        (await call(ed, 'GET', `/documents/${D2}`)).status === 200,
      'restoring brings it back for its members',
    );

    // --- Where a request may come from ---------------------------------------------------
    console.log('\n  -- request origin --');
    const foreign = await call(
      ed,
      'POST',
      `/documents/${D2}/updates`,
      { bytes: b64('forged') },
      { origin: 'https://evil.example' },
    );
    check(
      foreign.status === 403 && foreign.reason === 'forbidden-origin',
      "a change sent from another site's page is refused, session cookie or not",
    );
    check(
      (
        await call(
          ed,
          'POST',
          `/documents/${D2}/updates`,
          { bytes: b64('from the editor') },
          { origin: EDITOR_ORIGIN },
        )
      ).status === 201,
      "a change sent from the editor's origin is accepted",
    );
    check(
      (
        await call(
          ed,
          'POST',
          `/documents/${D2}/updates`,
          { bytes: b64('same origin') },
          { origin },
        )
      ).status === 201,
      "and so is one from the store's own origin",
    );
    check(
      (await call(ed, 'GET', `/documents/${D2}`, undefined, { origin: 'https://evil.example' }))
        .status === 200,
      'reads are not origin-checked here: the browser withholds the reply from a site CORS does not allow',
    );
    const form = await call(
      ed,
      'POST',
      `/documents/${D2}/updates`,
      JSON.stringify({ bytes: b64('form') }),
      { 'content-type': 'text/plain' },
    );
    check(
      form.status === 415,
      'a body that is not JSON is refused, which is what a cross-site form would send',
    );
    check(
      ((await call(ed, 'GET', `/documents/${D2}`)).body.blobs as unknown[]).length === 2,
      'and neither refused request added anything',
    );

    // --- The rest of the service is untouched ------------------------------------------------
    const v1 = await fetch(`${origin}/v1/health`);
    check(v1.status === 200, 'the existing /v1 API still answers');

    // --- Live sessions ---------------------------------------------------------------------
    type Session = { room: string; key: string; relayToken: string | null };
    const sessionOf = async (actor: Actor, docId: string) =>
      (await call(actor, 'GET', `/documents/${docId}/session`)).body.session as Session;
    const edSession = await sessionOf(ed, D2);
    const gilSession = await sessionOf(olive, D2);
    check(
      edSession.room === gilSession.room && edSession.key === gilSession.key,
      'two people who can edit a document are given the same room and key',
    );
    check(
      /^wsdoc-[0-9a-f]{32}$/.test(edSession.room) &&
        edSession.key.length >= 43 &&
        !edSession.key.includes(edSession.room.slice(6)),
      'the room is marked as a document room, and its name does not give the key away',
    );
    const again = await sessionOf(ed, D2);
    check(
      again.room === edSession.room && again.key === edSession.key,
      'and the same ones every time, so people arriving later join the same session',
    );
    const D3 = 'v2t-d3';
    await call(ed, 'POST', `/workspaces/${A}/documents`, { docId: D3, title: 'Another' });
    const admins = await sessionOf(admin, D3);
    check(
      admins.room !== edSession.room && admins.key !== edSession.key,
      'another document has another room and another key',
    );
    const claims = verifyRoomToken(edSession.relayToken ?? '', {
      room: edSession.room,
      secret: RELAY_SECRET,
    });
    check(
      claims.room === edSession.room && claims.subject.endsWith('#ed'),
      'where the relay requires tokens, the session comes with one for that room and that person',
    );
    let wrongRoom = false;
    try {
      verifyRoomToken(edSession.relayToken ?? '', { room: admins.room, secret: RELAY_SECRET });
    } catch {
      wrongRoom = true;
    }
    check(wrongRoom, 'which admits them to no other room');
    const viaGeneralRoute = await fetch(
      `${origin}/v1/rooms/${encodeURIComponent(edSession.room)}/token`,
      { method: 'POST', headers: { cookie: out.cookie } },
    );
    check(
      viaGeneralRoute.status === 403,
      'the general room-token route refuses a document room, so knowing its name is not a way in',
    );
    const adHoc = await fetch(`${origin}/v1/rooms/session-abc123/token`, {
      method: 'POST',
      headers: { cookie: out.cookie },
    });
    check(adHoc.ok, 'and still issues tokens for sessions people start themselves');
    check(
      !JSON.stringify((await call(ed, 'GET', `/documents/${D2}`)).body).includes(edSession.key) &&
        !JSON.stringify((await call(vic, 'GET', `/workspaces/${A}/documents`)).body).includes(
          edSession.key,
        ),
      'nothing a viewer can read contains the key',
    );

    // --- The team a workspace's documents share ------------------------------------------------
    {
      const createdT = await call(admin, 'POST', '/workspaces', { name: 'V2T Team' });
      const T = (createdT.body.workspace as { workspaceId: string }).workspaceId;
      await member(T, ed, 'editor');
      await member(T, vic, 'viewer');
      const team = `/workspaces/${T}/team`;

      const before = await call(vic, 'GET', team);
      check(
        before.status === 200 &&
          (before.body.team as { version: number }).version === 0 &&
          (before.body.blobs as unknown[]).length === 0,
        'a viewer is shown an empty team, at version 0, before anyone has written one',
      );
      check(
        (await call(vic, 'POST', `${team}/updates`, { bytes: b64('nope') })).status === 403,
        'and cannot write one',
      );

      const opened = await call(ed, 'GET', team);
      check(
        opened.status === 200 && opened.version === '1',
        'an editor asking for the team is given a log to write to',
      );
      const appended = await call(ed, 'POST', `${team}/updates`, {
        bytes: b64('roster'),
        expectedVersion: 1,
      });
      check(
        appended.status === 201 && appended.version === '2',
        'and appends an update to it, which moves its version on',
      );
      check(
        (await call(ed, 'POST', `${team}/updates`, { bytes: b64('late'), expectedVersion: 1 }))
          .status === 409,
        'an update against a version someone has moved past is refused',
      );

      const followed = await call(vic, 'GET', `${team}/updates?since=1`);
      const followedBlobs = followed.body.blobs as { bytes: string }[];
      check(
        followed.status === 200 &&
          followedBlobs.length === 1 &&
          followedBlobs[0].bytes === b64('roster'),
        'a viewer follows the updates as they are appended',
      );

      const compacted = await call(ed, 'POST', `${team}/compact`, {
        bytes: b64('whole'),
        expectedVersion: 2,
      });
      const afterCompact = await call(vic, 'GET', team);
      const compactBlobs = afterCompact.body.blobs as { kind: string; bytes: string }[];
      check(
        compacted.status === 200 &&
          compactBlobs.length === 1 &&
          compactBlobs[0].kind === 'snapshot' &&
          compactBlobs[0].bytes === b64('whole'),
        'compacting replaces the log with one snapshot',
      );

      // A held read: answered when something changes, not before.
      const headNow = Number(afterCompact.version);
      const startedWaiting = Date.now();
      const held = call(vic, 'GET', `${team}/updates?since=${headNow}&wait=10`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await call(ed, 'POST', `${team}/updates`, { bytes: b64('later'), expectedVersion: headNow });
      const woken = await held;
      const wokenBlobs = woken.body.blobs as { bytes: string }[];
      const heldFor = Date.now() - startedWaiting;
      check(
        woken.status === 200 &&
          wokenBlobs.length === 1 &&
          wokenBlobs[0].bytes === b64('later') &&
          heldFor >= 250 &&
          heldFor < 5000,
        `a read asked to wait is held until someone changes the team, then answered at once (${heldFor} ms)`,
      );
      const quiet = Date.now();
      const timedOut = await call(vic, 'GET', `${team}/updates?since=${headNow + 1}&wait=1`);
      check(
        timedOut.status === 200 &&
          (timedOut.body.blobs as unknown[]).length === 0 &&
          Date.now() - quiet >= 900,
        'and is answered empty when the wait runs out with nothing new',
      );
      check(
        (await call(out, 'GET', `${team}/updates?since=0&wait=5`)).status === 404,
        'an outsider is refused before any waiting',
      );

      check((await call(out, 'GET', team)).status === 404, 'to an outsider there is no team');
      const otherTeam = await call(mo, 'GET', `/workspaces/${B}/team`);
      check(
        otherTeam.status === 200 && (otherTeam.body.blobs as unknown[]).length === 0,
        "another workspace's team is its own",
      );

      const listed = await call(ed, 'GET', `/workspaces/${T}/documents`);
      check(
        listed.status === 200 && (listed.body.documents as unknown[]).length === 0,
        "the team is not one of the workspace's documents",
      );
      const logId = `workspace-team:${T}`;
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}`)).status === 404,
        'and cannot be reached as a document',
      );
      const claimed = await call(ed, 'POST', `/workspaces/${T}/documents`, {
        docId: `workspace-team:${B}`,
        title: 'Not a team',
      });
      check(claimed.status === 400, "nor can a document be given a team's id");
    }

    // --- The work that belongs to a workspace ---------------------------------------------------
    {
      const createdW = await call(admin, 'POST', '/workspaces', {
        name: 'V2W Work',
        prefix: 'v2w',
      });
      const W = (createdW.body.workspace as { workspaceId: string }).workspaceId;
      await member(W, ed, 'editor');
      await member(W, vic, 'viewer');
      const work = `/workspaces/${W}/work`;

      const before = await call(vic, 'GET', work);
      check(
        before.status === 200 &&
          (before.body.work as { version: number }).version === 0 &&
          (before.body.blobs as unknown[]).length === 0,
        'a viewer is shown empty work, at version 0, before anyone has written any',
      );
      check(
        (await call(vic, 'POST', `${work}/updates`, { bytes: b64('nope') })).status === 403,
        'and cannot write any',
      );
      const opened = await call(ed, 'GET', work);
      const appended = await call(ed, 'POST', `${work}/updates`, {
        bytes: b64('ticket'),
        expectedVersion: Number(opened.version),
      });
      const followed = await call(vic, 'GET', `${work}/updates?since=${opened.version}`);
      check(
        appended.status === 201 &&
          (followed.body.blobs as { bytes: string }[])[0]?.bytes === b64('ticket'),
        'an editor appends to the work, and a viewer follows it',
      );
      check(
        ((await call(ed, 'GET', `/workspaces/${W}/team`)).body.blobs as unknown[]).length === 0,
        "the work is not the workspace's team",
      );

      const ids = `${work}/ids`;
      const start = await call(vic, 'GET', ids);
      const startIds = start.body.ids as { prefix: string; next: number };
      check(
        start.status === 200 && startIds.prefix === 'V2W' && startIds.next === 1,
        'ids start at 1, with the prefix the workspace was made with',
      );
      check((await call(vic, 'POST', ids, {})).status === 403, 'a viewer cannot take an id');
      const first = await call(ed, 'POST', ids, {});
      check(
        first.status === 201 && (first.body.taken as string[]).join() === 'V2W-1',
        'an editor takes the next id',
      );
      check(
        (await call(ed, 'PUT', ids, { prefix: 'PLAT' })).status === 403,
        'an editor cannot change the prefix',
      );
      check(
        (await call(admin, 'PUT', ids, { prefix: 'no good' })).status === 400 &&
          (await call(admin, 'PUT', ids, { prefix: '9X' })).status === 400,
        'a prefix has to be letters and digits, starting with a letter',
      );
      const renamed = await call(admin, 'PUT', ids, { prefix: 'plat' });
      check(
        renamed.status === 200 && (renamed.body.ids as { prefix: string }).prefix === 'PLAT',
        'an owner sets the prefix',
      );
      const several = await call(ed, 'POST', ids, { count: 3 });
      check(
        (several.body.taken as string[]).join() === 'PLAT-2,PLAT-3,PLAT-4',
        'the numbers carry on under the new prefix: none is given twice',
      );
      check(
        (await call(ed, 'POST', ids, { count: 0 })).status === 400 &&
          (await call(ed, 'POST', ids, { count: 5001 })).status === 400,
        'a request takes a sensible number of ids',
      );
      // Twenty requests at once: twenty different ids.
      const together = await Promise.all(
        Array.from({ length: 20 }, () => call(ed, 'POST', ids, {})),
      );
      const all = together.flatMap((reply) => (reply.body.taken as string[] | undefined) ?? []);
      check(
        together.every((reply) => reply.status === 201) && new Set(all).size === 20,
        `requests made at the same moment each get an id of their own (${new Set(all).size} of 20)`,
      );
      const after = (await call(vic, 'GET', ids)).body.ids as { next: number };
      check(after.next === 25, `and the next number is past all of them (${after.next})`);
      const many = (await call(ed, 'POST', ids, { count: 600 })).body.taken as string[];
      check(
        many?.length === 600 && many[599] === 'PLAT-624',
        'a big document can be promoted in one go',
      );

      check((await call(out, 'GET', work)).status === 404, 'to an outsider there is no work');
      check((await call(out, 'POST', ids, {})).status === 404, 'nor ids to take');
      const claimed = await call(ed, 'POST', `/workspaces/${W}/documents`, {
        docId: `workspace-work:${W}`,
        title: 'Not work',
      });
      check(claimed.status === 400, "a document cannot be given the work's id");
    }

    // --- What happened to a workspace's items, recorded by the store ----------------------------
    {
      const createdH = await call(admin, 'POST', '/workspaces', { name: 'V2W History' });
      const H = (createdH.body.workspace as { workspaceId: string }).workspaceId;
      await member(H, ed, 'editor');
      await member(H, vic, 'viewer');
      const updates = `/workspaces/${H}/work/updates`;
      const history = `/workspaces/${H}/work/history`;
      interface Entry {
        id: string;
        itemId: string;
        at: string;
        field: string;
        from?: string | number;
        to?: string | number;
        reason?: string;
        by: { id: string; name: string | null };
      }
      type History = { version: number; items: Entry[] | null };
      const recorded = async (actor: Actor = vic) =>
        ((await call(actor, 'GET', history)).body.history as History).items!;

      // The work as an editor's browser holds it, sent as that browser would.
      const browser = new Y.Doc();
      const items = browser.getMap<Y.Map<unknown>>('items');
      let sent = Y.encodeStateVector(new Y.Doc());
      const send = async (actor: Actor) => {
        const update = Y.encodeStateAsUpdate(browser, sent);
        sent = Y.encodeStateVector(browser);
        return call(actor, 'POST', updates, { bytes: Buffer.from(update).toString('base64') });
      };
      const item = (key: string, fields: Record<string, unknown>) => {
        const map = new Y.Map<unknown>();
        for (const [name, value] of Object.entries(fields)) map.set(name, value);
        items.set(key, map);
        return map;
      };

      check(
        (await recorded()).length === 0,
        'before anything has happened to its items a workspace has no history',
      );
      const started = Date.now();
      const first = item('k1', {
        id: 'PLAT-1',
        typeId: 'ticket',
        title: 'Cart API',
        status: 'todo',
      });
      const made = await send(ed);
      const [created] = await recorded();
      check(
        made.status === 201 &&
          created.itemId === 'PLAT-1' &&
          created.field === 'created' &&
          created.by.id === ed.userId &&
          created.by.name === 'Ed' &&
          Date.parse(created.at) >= started - 1000,
        'an item made in the workspace is recorded: when by the store’s clock, and who sent it',
      );

      browser.transact(() => {
        first.set('status', 'in-progress');
        first.set('points', 3);
        first.set('sprintId', 's1');
        first.set('title', 'Cart API v2');
      });
      await send(ed);
      const afterEdit = (await recorded()).slice(1);
      const say = (entry: Entry) => `${entry.field}:${entry.from ?? ''}>${entry.to ?? ''}`;
      check(
        afterEdit.map(say).sort().join() === 'points:>3,sprint:>s1,status:todo>in-progress',
        `a change of status, sprint and estimate is recorded, and a change of title is not (${afterEdit.map(say).join()})`,
      );
      first.set('status', 'done');
      await send(admin);
      const finished = (await recorded()).at(-1)!;
      check(
        say(finished) === 'status:in-progress>done' && finished.by.name === 'Admin',
        'each change is put down to whoever sent it',
      );
      first.set('status', 'done');
      first.set('title', 'Cart API v3');
      const count = (await recorded()).length;
      await send(ed);
      check((await recorded()).length === count, 'a change that changes none of them adds nothing');

      // One promoted from a document brings what the document recorded.
      const promoted = item('k2', {
        id: 'PLAT-2',
        typeId: 'ticket',
        title: 'Promoted',
        status: 'done',
      });
      const own = new Y.Array<unknown>();
      promoted.set('history', own);
      own.push([
        { id: 'h1', at: '2026-03-02T09:00:00.000Z', field: 'created' },
        {
          id: 'h2',
          at: '2026-03-03T09:00:00.000Z',
          field: 'promoted',
          from: 'TICKET-1',
          to: 'PLAT-2',
        },
      ]);
      await send(ed);
      check(
        !(await recorded()).some((entry) => entry.itemId === 'PLAT-2'),
        'an item that arrives with a history of its own is not given a second beginning',
      );
      promoted.set('sprintId', 's2');
      await send(ed);
      const joined = (await recorded()).find((entry) => entry.itemId === 'PLAT-2')!;
      check(say(joined) === 'sprint:>s2', 'what happens to it from then on is recorded');

      const garbage = await call(ed, 'POST', updates, { bytes: b64('not an update') });
      check(
        garbage.status === 201 && (await recorded()).length === count + 1,
        'something that is not a change the store can read is stored and records nothing',
      );

      // The reason an item joined a sprint late is the one thing a person adds.
      const reasoned = await call(ed, 'PATCH', `${history}/${joined.id}`, { reason: 'bug' });
      check(
        reasoned.status === 200 &&
          (reasoned.body.history as History).items!.find((e) => e.id === joined.id)?.reason ===
            'bug',
        'an editor says why an item joined a sprint',
      );
      const cleared = await call(ed, 'PATCH', `${history}/${joined.id}`, { reason: null });
      check(
        (cleared.body.history as History).items!.find((e) => e.id === joined.id)?.reason ===
          undefined,
        'or takes the reason back',
      );
      check(
        (await call(vic, 'PATCH', `${history}/${joined.id}`, { reason: 'bug' })).status === 403 &&
          (await call(ed, 'PATCH', `${history}/${joined.id}`, { reason: 'because' })).status ===
            400 &&
          (await call(ed, 'PATCH', `${history}/${finished.id}`, { reason: 'bug' })).status ===
            409 &&
          (await call(ed, 'PATCH', `${history}/no-such-entry`, { reason: 'bug' })).status === 404 &&
          (await call(ed, 'POST', history, {})).status === 405 &&
          (await call(ed, 'DELETE', `${history}/${joined.id}`)).status === 405,
        'a viewer does not, a reason is one of those offered, only joining a sprint has one, and nothing else about the record can be changed',
      );

      const held = (await call(vic, 'GET', history)).body.history as History;
      const unchanged = (await call(vic, 'GET', `${history}?since=${held.version}`)).body
        .history as History;
      check(unchanged.items === null, 'asked with the version held, nothing is sent again');
      const waiting = call(vic, 'GET', `${history}?since=${held.version}&wait=10`);
      first.set('points', 5);
      await send(ed);
      const woken = (await waiting).body.history as History;
      check(
        woken.items !== null && say(woken.items.at(-1)!) === 'points:3>5',
        'a read held open is answered as soon as something happens',
      );

      // Compacting the work is a change like any other.
      first.set('status', 'in-progress');
      const snapshot = Y.encodeStateAsUpdate(browser);
      sent = Y.encodeStateVector(browser);
      const version = (
        (await call(ed, 'GET', `/workspaces/${H}/work`)).body.work as { version: number }
      ).version;
      const compacted = await call(ed, 'POST', `/workspaces/${H}/work/compact`, {
        bytes: Buffer.from(snapshot).toString('base64'),
        expectedVersion: version,
      });
      check(
        compacted.status === 200 && say((await recorded()).at(-1)!) === 'status:done>in-progress',
        'what a snapshot of the work changes is recorded too, going backward included',
      );

      check(
        (await call(out, 'GET', history)).status === 404 &&
          (await call(null, 'GET', history)).status === 401,
        'to an outsider there is no history, and none to someone not signed in',
      );
      const claimed = await call(ed, 'POST', `/workspaces/${H}/documents`, {
        docId: `work-history:workspace-work:${H}`,
        title: 'Not history',
      });
      check(claimed.status === 400, "a document cannot be given the history's id");
      const trail = audit.all().filter((entry) => entry.operation === 'work.history.reason');
      check(
        trail.some((entry) => entry.outcome === 'ok'),
        'saying why is in the audit trail',
      );
    }

    // --- Telling people about a workspace's items ------------------------------------------------
    {
      const createdN = await call(admin, 'POST', '/workspaces', { name: 'V2W Notices' });
      const N = (createdN.body.workspace as { workspaceId: string }).workspaceId;
      await member(N, ed, 'editor');
      await member(N, vic, 'viewer');
      const post = (what: string, doc: Y.Doc, from: Uint8Array) =>
        call(admin, 'POST', `/workspaces/${N}/${what}/updates`, {
          bytes: Buffer.from(Y.encodeStateAsUpdate(doc, from)).toString('base64'),
        });
      const nothing = Y.encodeStateVector(new Y.Doc());
      // The team as the editor writes it: who each person is on it.
      const team = new Y.Doc();
      team.getMap('workspacePeople').set(ed.userId, 'm-ed');
      team.getMap('workspacePeople').set(vic.userId, true);
      team.getMap('workspacePeople').set(admin.userId, 'm-admin');
      const statuses = team.getMap<Y.Map<unknown>>('workflowStatuses');
      for (const [id, category] of [
        ['todo', 'not-started'],
        ['shipped', 'done'],
        ['wont-do', 'dropped'],
      ]) {
        statuses.set(id, new Y.Map<unknown>([['category', category]]));
      }
      await post('team', team, nothing);

      const work = new Y.Doc();
      const items = work.getMap<Y.Map<unknown>>('items');
      const links = work.getMap<unknown>('relationships');
      work.getMap('relationshipTypes').set('blocks', { id: 'blocks', isBlocking: true });
      work.getMap('relationshipTypes').set('depends-on', { id: 'depends-on', isBlocking: true });
      work.getMap('relationshipTypes').set('relates-to', { id: 'relates-to', isBlocking: false });
      let sent = nothing;
      const change = async (actor: Actor, make: () => void) => {
        work.transact(make);
        const update = Y.encodeStateAsUpdate(work, sent);
        sent = Y.encodeStateVector(work);
        return call(actor, 'POST', `/workspaces/${N}/work/updates`, {
          bytes: Buffer.from(update).toString('base64'),
        });
      };
      const add = (id: string, fields: Record<string, unknown> = {}) =>
        items.set(
          id,
          new Y.Map<unknown>(
            Object.entries({ id, title: `About ${id}`, status: 'todo', ...fields }),
          ),
        );
      const set = (id: string, field: string, value: unknown) => items.get(id)!.set(field, value);
      const link = (key: string, typeId: string, fromItemId: string, toItemId: string) =>
        links.set(key, { id: key, typeId, fromItemId, toItemId });
      interface Told {
        kind: string;
        workspaceId: string;
        workspaceName: string;
        itemId: string;
        from: { name: string | null };
        excerpt: string;
        docId?: string;
      }
      const toldItems = async (actor: Actor) =>
        (
          (await call(actor, 'GET', '/me/notifications')).body.notifications as { items: Told[] }
        ).items.filter((n) => n.workspaceId === N);
      const told = async (actor: Actor) =>
        (await toldItems(actor))
          .map((n) => `${n.kind}:${n.itemId}`)
          .sort()
          .join();

      await change(admin, () => {
        for (const id of ['N-1', 'N-2', 'N-3', 'N-4']) add(id);
        link('l1', 'blocks', 'N-2', 'N-1');
        link('l2', 'depends-on', 'N-1', 'N-3');
        link('l3', 'relates-to', 'N-1', 'N-4');
      });
      check((await told(ed)) === '', 'work given to nobody tells nobody');
      await change(admin, () => set('N-1', 'assigneeId', 'm-ed'));
      const [given] = await toldItems(ed);
      check(
        (await told(ed)) === 'assigned:N-1' &&
          given.from.name === 'Admin' &&
          given.excerpt === 'About N-1' &&
          given.workspaceName === 'V2W Notices' &&
          given.docId === undefined,
        'someone given a ticket is told, with who gave it to them and what it is',
      );
      check((await told(admin)) === '' && (await told(vic)) === '', 'and nobody else is');
      await change(admin, () => set('N-2', 'status', 'shipped'));
      check(
        (await told(ed)) === 'assigned:N-1',
        'with one of two blockers finished it is still blocked',
      );
      await change(admin, () => set('N-3', 'status', 'wont-do'));
      check(
        (await told(ed)) === 'assigned:N-1,unblocked:N-1',
        "with both closed, by the team's own statuses, they are told it no longer is",
      );
      await change(admin, () => set('N-3', 'status', 'todo'));
      check((await told(ed)) === 'assigned:N-1', 'and that is taken back when one is reopened');
      await change(ed, () => set('N-3', 'status', 'shipped'));
      check((await told(ed)) === 'assigned:N-1', 'nobody is told what they did themselves');
      await change(admin, () => set('N-1', 'assigneeId', 'user:' + vic.userId));
      check(
        (await told(ed)) === '' && (await told(vic)) === 'assigned:N-1',
        'given to someone else, it is they who are told, and the first no longer is',
      );
      // The member Vic was given of their own turns out to be one already there.
      await call(vic, 'DELETE', '/me/notifications');
      const before = Y.encodeStateVector(team);
      team.getMap('workspacePeople').set(vic.userId, 'm-vic');
      team.getMap('mergedMembers').set('user:' + vic.userId, 'm-vic');
      await post('team', team, before);
      await change(admin, () => set('N-1', 'assigneeId', 'm-vic'));
      check(
        (await told(vic)) === '',
        'their tickets moving to the member they were merged into is not news',
      );
      await change(admin, () => set('N-4', 'assigneeId', 'user:' + vic.userId));
      check(
        (await told(vic)) === 'assigned:N-4',
        'and one still given to the old member reaches them',
      );
      await change(admin, () => set('N-4', 'assigneeId', undefined));
      await change(admin, () => items.delete('N-1'));
      check((await told(vic)) === '', 'nobody is still told about a ticket that was deleted');
      await change(admin, () => {
        add('N-5', { assigneeId: 'm-ed' });
        add('N-6', { assigneeId: 'm-ed', status: 'shipped' });
        add('N-7', { assigneeId: 'm-ed' });
        // Made in the workspace's view, which writes a beginning; and promoted.
        for (const [id, field] of [
          ['N-5', 'created'],
          ['N-7', 'promoted'],
        ]) {
          const own = new Y.Array<unknown>();
          items.get(id)!.set('history', own);
          own.push([{ id: `h-${id}`, at: '2026-03-02T09:00:00.000Z', field }]);
        }
        add('N-8', { assigneeId: 'm-nobody' });
      });
      check(
        (await told(ed)) === 'assigned:N-5',
        'one made for them is told; one already closed, or moved here from a document, is not',
      );

      // A store that has just started, and a snapshot of the whole work.
      const historyOf = async () =>
        (
          (await call(admin, 'GET', `/workspaces/${N}/work/history`)).body.history as {
            items: unknown[];
          }
        ).items.length;
      const entries = await historyOf();
      await call(ed, 'DELETE', '/me/notifications');
      forgetWorkCopies();
      const at = (
        (await call(admin, 'GET', `/workspaces/${N}/work`)).body.work as { version: number }
      ).version;
      const tidied = await call(admin, 'POST', `/workspaces/${N}/work/compact`, {
        bytes: Buffer.from(Y.encodeStateAsUpdate(work)).toString('base64'),
        expectedVersion: at,
      });
      check(
        tidied.status === 200 && (await historyOf()) === entries && (await told(ed)) === '',
        'a snapshot that changes nothing records nothing and tells nobody, even just after a restart',
      );

      await change(admin, () => set('N-4', 'assigneeId', 'm-ed'));
      await call(admin, 'DELETE', `/workspaces/${N}/members/${ed.userId}`);
      const shutOut = await told(ed);
      await member(N, ed, 'editor');
      check(
        shutOut === '' && (await told(ed)) === 'assigned:N-4',
        'and it is shown only while the workspace can be read',
      );
      await call(ed, 'DELETE', '/me/notifications');
    }

    // --- Service accounts, and what they may do to a workspace's items -------------------------
    {
      const createdS = await call(admin, 'POST', '/workspaces', { name: 'V2W Automation' });
      const S = (createdS.body.workspace as { workspaceId: string }).workspaceId;
      const createdO = await call(admin, 'POST', '/workspaces', { name: 'V2W Automation Other' });
      const O = (createdO.body.workspace as { workspaceId: string }).workspaceId;
      await member(S, ed, 'editor');
      await member(S, vic, 'viewer');
      const automation = `/workspaces/${S}/automation`;
      interface Account {
        id: string;
        name: string;
        actions: string[];
        revokedAt: string | null;
        createdBy: { id: string; name: string | null };
      }
      type Automation = { accounts: Account[]; statuses: string[] };
      type Item = {
        id: string;
        title: string;
        status: string | null;
        links: { id: string; url: string; title?: string }[];
      };
      const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
      const as = (token: string, method: string, path: string, body?: unknown) =>
        call(null, method, `${automation}/items/${path}`, body, bearer(token));

      // Work for it to act on, as an editor's browser would have sent it.
      const browser = new Y.Doc();
      const ticket = new Y.Map<unknown>();
      browser.getMap<Y.Map<unknown>>('items').set('k1', ticket);
      ticket.set('id', 'PLAT-1');
      ticket.set('title', 'Cart API');
      ticket.set('status', 'in-progress');
      await call(ed, 'POST', `/workspaces/${S}/work/updates`, {
        bytes: Buffer.from(Y.encodeStateAsUpdate(browser)).toString('base64'),
      });

      const empty = await call(admin, 'GET', automation);
      check(
        empty.status === 200 &&
          (empty.body.automation as Automation).accounts.length === 0 &&
          (empty.body.automation as Automation).statuses.length === 0,
        'a workspace starts with no service accounts, and no status automation may set',
      );
      check(
        (await call(ed, 'GET', automation)).status === 403 &&
          (await call(ed, 'POST', `${automation}/accounts`, { name: 'CI', actions: ['links'] }))
            .status === 403 &&
          (await call(out, 'GET', automation)).status === 404,
        'only its owners see or make them: not an editor, and to an outsider there is nothing',
      );
      check(
        (await call(admin, 'POST', `${automation}/accounts`, { name: '', actions: ['links'] }))
          .status === 400 &&
          (await call(admin, 'POST', `${automation}/accounts`, { name: 'CI', actions: [] }))
            .status === 400 &&
          (await call(admin, 'POST', `${automation}/accounts`, { name: 'CI', actions: ['delete'] }))
            .status === 400,
        'one needs a name and at least one action the store knows',
      );
      const made = await call(admin, 'POST', `${automation}/accounts`, {
        name: 'CI',
        actions: ['links'],
      });
      const ci = made.body.account as Account;
      const token = made.body.token as string;
      check(
        made.status === 201 &&
          /^nbk_[0-9a-f]{12}_[\w-]{40,}$/.test(token) &&
          ci.name === 'CI' &&
          ci.actions.join() === 'links' &&
          ci.createdBy.name === 'Admin',
        'an owner makes one, and is given its token',
      );
      const listed = await call(admin, 'GET', automation);
      check(
        !JSON.stringify(listed.body).includes(token.split('_').slice(2).join('_')) &&
          !/tokenHash/.test(JSON.stringify(listed.body)),
        'the token is never sent again, nor anything it could be worked out from',
      );
      check(
        (await call(admin, 'POST', `${automation}/accounts`, { name: 'ci', actions: ['links'] }))
          .status === 409,
        'two of them cannot have the same name',
      );

      const seen = await as(token, 'GET', 'PLAT-1');
      check(
        seen.status === 200 &&
          (seen.body.item as Item).title === 'Cart API' &&
          (seen.body.item as Item).status === 'in-progress' &&
          (seen.body.item as Item).links.length === 0,
        'carrying its token, it reads an item of the workspace',
      );
      const linked = await as(token, 'POST', 'PLAT-1/links', {
        url: 'github.com/acme/api/pull/7',
        title: 'Cart endpoints',
      });
      check(
        linked.status === 201 &&
          (linked.body.item as Item).links[0].url === 'https://github.com/acme/api/pull/7' &&
          (linked.body.item as Item).links[0].title === 'Cart endpoints' &&
          (linked.body.item as Item).status === 'in-progress',
        'and adds a link to it, which moves no status',
      );
      const again = await as(token, 'POST', 'PLAT-1/links', {
        url: 'https://github.com/acme/api/pull/7',
      });
      check(
        again.status === 200 && (again.body.item as Item).links.length === 1,
        'the same link sent again is not added twice',
      );
      // What the editor then reads is the work with the link in it.
      const work = await call(ed, 'GET', `/workspaces/${S}/work`);
      const reader = new Y.Doc();
      for (const blob of work.body.blobs as { bytes: string }[]) {
        Y.applyUpdate(reader, Buffer.from(blob.bytes, 'base64'));
      }
      const read = [...reader.getMap<Y.Map<unknown>>('items').values()][0];
      check(
        (read.get('links') as { url: string }[])[0].url === 'https://github.com/acme/api/pull/7' &&
          read.get('title') === 'Cart API',
        'the link is in the work everyone reads, beside what was already there',
      );
      check(
        (await as(token, 'POST', 'PLAT-1/links', { url: 'javascript:alert(1)' })).status === 400 &&
          (await as(token, 'POST', 'PLAT-1/links', { url: 'https://a.example', title: 5 }))
            .status === 400 &&
          (await as(token, 'GET', 'PLAT-99')).status === 404,
        'a link is an http or https address, on an item the workspace has',
      );

      // Setting a status: only with the action, and only one the owners listed.
      check(
        (await as(token, 'PUT', 'PLAT-1/status', { status: 'done' })).status === 403,
        'an account without the status action sets none',
      );
      const widened = await call(admin, 'PATCH', `${automation}/accounts/${ci.id}`, {
        actions: ['links', 'status'],
      });
      check(
        widened.status === 200 &&
          (widened.body.automation as Automation).accounts[0].actions.join() === 'links,status',
        'an owner changes what an account may do',
      );
      const refused = await as(token, 'PUT', 'PLAT-1/status', { status: 'done' });
      check(
        refused.status === 403 && /does not let automation set/.test(refused.message),
        'with the action, it still sets only a status the workspace allows',
      );
      check(
        (await call(ed, 'PUT', `${automation}/statuses`, { statuses: ['in-review'] })).status ===
          403 &&
          (await call(admin, 'PUT', `${automation}/statuses`, { statuses: 'in-review' })).status ===
            400,
        'which statuses is the owners’ to say',
      );
      const allowed = await call(admin, 'PUT', `${automation}/statuses`, {
        statuses: ['in-review', 'in-review'],
      });
      check(
        (allowed.body.automation as Automation).statuses.join() === 'in-review',
        'an owner lists the statuses automation may set',
      );
      const moved = await as(token, 'PUT', 'PLAT-1/status', { status: 'in-review' });
      check(
        moved.status === 200 && (moved.body.item as Item).status === 'in-review',
        'and the account sets one of them, when told which',
      );
      check(
        (await as(token, 'PUT', 'PLAT-1/status', { status: 'done' })).status === 403 &&
          (await as(token, 'PUT', 'PLAT-1/status', {})).status === 400,
        'and no other',
      );
      const history = (
        (await call(vic, 'GET', `/workspaces/${S}/work/history`)).body.history as {
          items: { itemId: string; field: string; to?: string; by: { id: string; name: string } }[];
        }
      ).items;
      const entry = history.find((candidate) => candidate.to === 'in-review');
      check(
        entry?.by.name === 'CI (automation)' && entry.by.id === `service:${ci.id}`,
        'the change is in the item’s history under the account’s own name',
      );
      check(
        history.filter((candidate) => candidate.field === 'status').length === 1,
        'and a link added no history of its own',
      );

      const unlinked = await as(
        token,
        'DELETE',
        `PLAT-1/links?url=${encodeURIComponent('https://github.com/acme/api/pull/7')}`,
      );
      check(
        unlinked.status === 200 && (unlinked.body.item as Item).links.length === 0,
        'it removes a link by its address',
      );

      // Whose token, and for where.
      check(
        (await call(null, 'GET', `${automation}/items/PLAT-1`)).status === 401 &&
          (await call(admin, 'GET', `${automation}/items/PLAT-1`)).status === 401 &&
          (await as(`${token}x`, 'GET', 'PLAT-1')).status === 401 &&
          (await as('nbk_000000000000_nothing', 'GET', 'PLAT-1')).status === 401 &&
          (
            await call(
              null,
              'GET',
              `/workspaces/${O}/automation/items/PLAT-1`,
              undefined,
              bearer(token),
            )
          ).status === 401,
        'no token, a session, a wrong token or another workspace’s is refused, all alike',
      );
      check(
        (await call(null, 'GET', `/workspaces/${S}/work`, undefined, bearer(token))).status ===
          401 &&
          (await call(null, 'GET', automation, undefined, bearer(token))).status === 401 &&
          (await call(null, 'GET', '/me', undefined, bearer(token))).status === 401,
        'a token opens nothing but the items: not the work, the accounts, or anything else',
      );
      check(
        (await as(token, 'POST', 'PLAT-1', {})).status === 405 &&
          (await as(token, 'GET', 'PLAT-1/links')).status === 405 &&
          (await as(token, 'GET', 'PLAT-1/elsewhere')).status === 404,
        'and only the routes there are',
      );

      const renamed = await call(admin, 'PATCH', `${automation}/accounts/${ci.id}`, {
        name: 'Pipeline',
      });
      check(
        (renamed.body.automation as Automation).accounts[0].name === 'Pipeline' &&
          (await as(token, 'GET', 'PLAT-1')).status === 200,
        'renaming an account leaves its token working',
      );
      const revoked = await call(admin, 'DELETE', `${automation}/accounts/${ci.id}`);
      check(
        revoked.status === 200 &&
          (revoked.body.automation as Automation).accounts[0].revokedAt !== null &&
          (await as(token, 'GET', 'PLAT-1')).status === 401 &&
          (await as(token, 'POST', 'PLAT-1/links', { url: 'https://a.example/1' })).status === 401,
        'revoking it ends its token at once, and it stays listed as revoked',
      );
      check(
        (await call(admin, 'PATCH', `${automation}/accounts/${ci.id}`, { name: 'Back' })).status ===
          409 &&
          (await call(admin, 'DELETE', `${automation}/accounts/no-such`)).status === 404 &&
          (
            await call(admin, 'POST', `${automation}/accounts`, {
              name: 'Pipeline',
              actions: ['links'],
            })
          ).status === 201,
        'a revoked account cannot be changed, and its name is free again',
      );
      const claimed = await call(ed, 'POST', `/workspaces/${S}/documents`, {
        docId: `workspace-automation:${S}`,
        title: 'Not accounts',
      });
      check(claimed.status === 400, "a document cannot be given the accounts' id");
      const trail = audit.all().filter((entry) => entry.operation.startsWith('automation.'));
      check(
        trail.some(
          (entry) =>
            entry.operation === 'automation.status' &&
            entry.subject === `service:${S}/${ci.id}` &&
            entry.outcome === 'ok',
        ) &&
          trail.some((entry) => entry.operation === 'automation.account.revoke') &&
          trail.some(
            (entry) => entry.operation === 'automation.item' && entry.outcome === 'denied',
          ),
        'what an account did, who made and revoked it, and each refusal are in the audit trail',
      );
    }

    // --- Following a presentation ------------------------------------------------------------
    {
      const createdP = await call(admin, 'POST', '/workspaces', { name: 'V2T Presenting' });
      const P = (createdP.body.workspace as { workspaceId: string }).workspaceId;
      await member(P, ed, 'editor');
      await member(P, mo, 'editor');
      await member(P, vic, 'viewer');
      const DP = 'v2t-presented';
      await call(ed, 'POST', `/workspaces/${P}/documents`, { docId: DP, title: 'Presented' });
      await call(ed, 'POST', `/documents/${DP}/updates`, { bytes: b64('content') });
      const at = `/documents/${DP}/presentation`;
      interface Presentation {
        version: number;
        live: boolean;
        position: { demoId: string; beatKey: string; beatIndex: number } | null;
        presenter: { userId: string; name: string | null } | null;
        mine: boolean;
      }
      const seen = async (actor: Actor, query = '') =>
        (await call(actor, 'GET', `${at}${query}`)).body.presentation as Presentation;
      const documentVersion = async () =>
        ((await call(ed, 'GET', `/documents/${DP}`)).body.document as { version: number }).version;
      const versionBefore = await documentVersion();

      const idle = await seen(vic);
      check(
        idle.version === 0 && !idle.live && idle.position === null && idle.presenter === null,
        'before anyone presents, a viewer is told nobody is',
      );
      check(
        (await call(vic, 'PUT', at, { demoId: 'd', beatKey: 'b', beatIndex: 0 })).status === 403 &&
          !(await seen(vic)).live,
        'a viewer cannot present',
      );

      const first = { demoId: 'demo-1', beatKey: 'seg-1:0', beatIndex: 0 };
      const started = await call(ed, 'PUT', at, { ...first, presenter: { userId: 'forged' } });
      const mine = started.body.presentation as Presentation;
      check(
        started.status === 200 && mine.live && mine.mine && mine.version > 0,
        'an editor starts presenting',
      );
      const followed = await seen(vic);
      check(
        followed.live &&
          !followed.mine &&
          JSON.stringify(followed.position) === JSON.stringify(first) &&
          followed.presenter?.userId === ed.userId,
        'and a viewer sees where they are, and who they are - from their sign-in, not the request',
      );
      check(
        (await documentVersion()) === versionBefore,
        'presenting does not change the document or its version',
      );

      // A held read: answered when the presenter moves, not before.
      const startedWaiting = Date.now();
      const held = seen(vic, `?since=${followed.version}&wait=10`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await call(ed, 'PUT', at, { demoId: 'demo-1', beatKey: 'seg-1:1', beatIndex: 1 });
      const moved = await held;
      const heldFor = Date.now() - startedWaiting;
      check(
        moved.position?.beatIndex === 1 && heldFor >= 250 && heldFor < 5000,
        `a follower asked to wait is answered the moment the presenter moves (${heldFor} ms)`,
      );
      const quiet = Date.now();
      const unmoved = await seen(vic, `?since=${moved.version}&wait=1`);
      check(
        unmoved.version === moved.version && Date.now() - quiet >= 900,
        'and is told the same again when the wait runs out with no move',
      );

      for (const [body, why] of [
        [{ demoId: '', beatKey: 'b', beatIndex: 0 }, 'an empty demo id'],
        [{ demoId: 'd', beatKey: 'x'.repeat(201), beatIndex: 0 }, 'an overlong beat key'],
        [{ demoId: 'd', beatKey: 'b', beatIndex: -1 }, 'a negative beat'],
        [{ demoId: 'd', beatKey: 'b', beatIndex: 1.5 }, 'a fractional beat'],
        [{ demoId: 'd', beatKey: 'b' }, 'no beat at all'],
      ] as const) {
        check((await call(ed, 'PUT', at, body)).status === 400, `${why} is refused`);
      }
      check((await seen(vic)).position?.beatIndex === 1, 'and none of those moved anything');

      // Someone else takes over; the first presenter stopping does not end theirs.
      await call(mo, 'PUT', at, { demoId: 'demo-2', beatKey: 'seg-9:0', beatIndex: 4 });
      const stale = await call(ed, 'DELETE', at);
      const afterStale = await seen(vic);
      check(
        stale.status === 200 &&
          afterStale.live &&
          afterStale.presenter?.userId === mo.userId &&
          afterStale.position?.demoId === 'demo-2',
        'another editor can take over, and the first one stopping afterward does not end it',
      );
      check(
        (await call(vic, 'DELETE', at)).status === 403 && (await seen(vic)).live,
        'a viewer cannot end it',
      );
      const ended = await call(mo, 'DELETE', at);
      const afterEnd = await seen(vic);
      check(
        ended.status === 200 && !afterEnd.live && afterEnd.position === null && !afterEnd.presenter,
        'the presenter ends it, and followers are told nobody is presenting',
      );

      check(
        (await call(out, 'GET', at)).status === 404 &&
          (await call(out, 'GET', `${at}?since=0&wait=5`)).status === 404 &&
          (await call(out, 'PUT', at, first)).status === 404,
        'to an outsider there is no presentation, and they are refused before any waiting',
      );
      check((await call(null, 'GET', at)).status === 401, 'nor to someone not signed in');
      const logId = `presentation:${DP}`;
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}`)).status === 404 &&
          (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}/updates?since=0`))
            .status === 404,
        'where it is kept cannot be reached as a document',
      );
      check(
        (
          await call(ed, 'POST', `/workspaces/${P}/documents`, {
            docId: `presentation:${D2}`,
            title: 'Not a presentation',
          })
        ).status === 400,
        "nor can a document be given a presentation's id",
      );
      const listedP = await call(vic, 'GET', `/workspaces/${P}/documents`);
      check(
        (listedP.body.documents as unknown[]).length === 1,
        "and it is not one of the workspace's documents",
      );
      const started2 = await call(ed, 'PUT', at, first);
      const recorded = audit
        .all()
        .filter((entry) => entry.docId === DP && entry.operation.startsWith('presentation.'))
        .map((entry) => `${entry.operation}:${entry.outcome}`);
      check(
        started2.status === 200 &&
          recorded.filter((entry) => entry === 'presentation.start:ok').length === 3 &&
          recorded.filter((entry) => entry === 'presentation.end:ok').length === 1,
        `starting, taking over and ending are in the audit trail; each beat is not (${recorded.filter((e) => e.endsWith(':ok')).length} entries)`,
      );
      await call(ed, 'DELETE', at);

      // A workspace's scrum is presented the same way.
      const scrumAt = `/workspaces/${P}/scrum`;
      const scrum = async (actor: Actor, query = '') =>
        (await call(actor, 'GET', `${scrumAt}${query}`)).body.scrum as {
          version: number;
          live: boolean;
          position: unknown;
          workspaceId: string;
          presenter: { userId: string } | null;
          mine: boolean;
        };
      const turn = { at: 'm-1', mode: 'stuck', itemId: 'PLAT-1' };
      const notYet = await scrum(vic);
      const going = await call(ed, 'PUT', scrumAt, { ...turn, extra: 'dropped' });
      const watched = await scrum(vic);
      check(
        !notYet.live &&
          going.status === 200 &&
          watched.live &&
          !watched.mine &&
          watched.workspaceId === P &&
          watched.presenter?.userId === ed.userId &&
          JSON.stringify(watched.position) === JSON.stringify(turn),
        "a viewer sees who is presenting the workspace's scrum, and where they are",
      );
      const nextTurn = scrum(vic, `?since=${watched.version}&wait=10`);
      await call(ed, 'PUT', scrumAt, { at: 'wrap-up', mode: 'status', itemId: null });
      check(
        JSON.stringify((await nextTurn).position) ===
          JSON.stringify({ at: 'wrap-up', mode: 'status', itemId: null }),
        'and is told when they move',
      );
      const badTurns = await Promise.all(
        [
          { mode: 'status', itemId: null },
          { ...turn, mode: 'other' },
          { ...turn, itemId: '' },
          { at: 'm-1', mode: 'status' },
          first,
        ].map((body) => call(ed, 'PUT', scrumAt, body)),
      );
      check(
        badTurns.every((reply) => reply.status === 400) && !(await seen(vic)).live,
        "what is not a scrum's position is refused, and no demo is live because a scrum is",
      );
      await call(ed, 'DELETE', scrumAt);
      check(!(await scrum(vic)).live, 'until they stop');
    }

    // --- Planning poker ----------------------------------------------------------------------
    {
      const createdK = await call(admin, 'POST', '/workspaces', { name: 'V2T Estimating' });
      const K = (createdK.body.workspace as { workspaceId: string }).workspaceId;
      await member(K, ed, 'editor');
      await member(K, mo, 'editor');
      await member(K, vic, 'viewer');
      const DK = 'v2t-estimated';
      await call(ed, 'POST', `/workspaces/${K}/documents`, { docId: DK, title: 'Estimated' });
      await call(ed, 'POST', `/documents/${DK}/updates`, { bytes: b64('content') });
      const at = `/documents/${DK}/poker`;
      interface Person {
        userId: string;
        name: string | null;
        me: boolean;
        host: boolean;
        voted: boolean;
        value: number | '?' | null;
      }
      interface Poker {
        hosting: boolean;
        scopeId: string | null;
        version: number;
        live: boolean;
        itemId: string | null;
        round: number;
        revealed: boolean;
        decided: number | null;
        people: Person[];
        joined: boolean;
      }
      const seen = async (actor: Actor, query = '') =>
        (await call(actor, 'GET', `${at}${query}`)).body.poker as Poker;
      const act = (actor: Actor | null, body: Record<string, unknown>) =>
        call(actor, 'PUT', at, body);
      const done = async (actor: Actor, body: Record<string, unknown>) =>
        (await act(actor, body)).body.poker as Poker;
      const of = (poker: Poker, actor: Actor) =>
        poker.people.find((p) => p.userId === actor.userId);
      const documentVersion = async () =>
        ((await call(ed, 'GET', `/documents/${DK}`)).body.document as { version: number }).version;
      const versionBefore = await documentVersion();

      const idle = await seen(vic);
      check(
        idle.version === 0 && !idle.live && idle.people.length === 0 && idle.itemId === null,
        'before anyone starts, a viewer is told there is no session',
      );
      check(
        (await act(vic, { action: 'join' })).status === 403 && !(await seen(vic)).live,
        'a viewer cannot take part',
      );

      const joined = await done(ed, { action: 'join', name: 'Forged' });
      check(
        joined.live && joined.joined && joined.people.length === 1 && joined.people[0].me,
        'an editor joining starts the session',
      );
      check(
        joined.people[0].userId === ed.userId && joined.people[0].name !== 'Forged',
        'and is named from their sign-in, not from the request',
      );
      check(
        (await act(ed, { action: 'vote', value: 3 })).status === 409,
        'there is nothing to vote on until an item is chosen',
      );

      const chosen = await done(mo, { action: 'estimate', itemId: 'TICKET-1', scopeId: 'pi:1' });
      check(
        chosen.itemId === 'TICKET-1' && chosen.round === 1 && chosen.people.length === 2,
        'a second editor chooses the item, which also joins them',
      );
      check(
        joined.hosting && !chosen.hosting && of(chosen, ed)?.host === true && !of(chosen, mo)?.host,
        'whoever started the session hosts it, and everyone is told who that is',
      );
      check(
        chosen.scopeId === 'pi:1' &&
          (await done(mo, { action: 'estimate', itemId: 'TICKET-1' })).scopeId === 'pi:1',
        'the queue the team is going through is kept, and survives choosing an item without naming it',
      );
      await done(ed, { action: 'revote' });
      await done(mo, { action: 'estimate', itemId: 'TICKET-1' });

      await done(ed, { action: 'vote', value: 5, round: 4 });
      const hidden = await seen(mo);
      check(
        of(hidden, ed)?.voted === true && of(hidden, ed)?.value === null,
        'before the reveal, another participant is told THAT someone voted, not what',
      );
      const watched = await seen(vic);
      check(
        watched.live &&
          !watched.joined &&
          watched.people.every((p) => p.value === null) &&
          of(watched, ed)?.voted === true,
        'and so is a viewer watching',
      );
      check(of(await seen(ed), ed)?.value === 5, 'the voter sees their own vote');
      check(
        !JSON.stringify(hidden).includes('"value":5') &&
          !JSON.stringify(watched).includes('"value":5'),
        'the number is nowhere in what the others were sent',
      );

      // Changing, retracting, and "can't say".
      await done(ed, { action: 'vote', value: 8 });
      check(of(await seen(ed), ed)?.value === 8, 'a vote can be changed before the reveal');
      await done(ed, { action: 'vote', value: null });
      check(of(await seen(mo), ed)?.voted === false, 'or taken back');
      await done(ed, { action: 'vote', value: 8 });
      await done(mo, { action: 'vote', value: '?' });

      // A held read: answered when someone votes, not before.
      const before = await seen(vic);
      const startedWaiting = Date.now();
      const held = seen(vic, `?since=${before.version}&wait=10`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await done(mo, { action: 'vote', value: 3 });
      const heldFor = Date.now() - startedWaiting;
      const woken = await held;
      check(
        of(woken, mo)?.voted === true && heldFor >= 250 && heldFor < 5000,
        `someone asked to wait is answered the moment a vote is cast (${heldFor} ms)`,
      );

      for (const [body, why] of [
        [{ action: 'shuffle' }, 'an unknown action'],
        [{ action: 'estimate' }, 'choosing no item'],
        [{ action: 'estimate', itemId: 'x'.repeat(201) }, 'an overlong item id'],
        [{ action: 'vote', value: -1 }, 'a negative vote'],
        [{ action: 'vote', value: 1001 }, 'an enormous vote'],
        [{ action: 'vote', value: 'five' }, 'a vote in words'],
        [{ action: 'vote', value: 5, round: 1.5 }, 'a fractional round'],
        [{ action: 'estimate', itemId: 'T', scopeId: 7 }, 'a queue that is not a name'],
        [{ action: 'decide', value: '?' }, 'deciding on "?"'],
      ] as const) {
        check((await act(ed, body)).status === 400, `${why} is refused`);
      }
      check(
        (await act(ed, { action: 'decide', value: 5 })).status === 409,
        'nothing can be decided before the reveal',
      );
      check(
        (await act(ed, { action: 'vote', value: 5, round: 99 })).status === 409,
        'a vote for another round is not counted in this one',
      );

      // Only the host turns the cards over, or clears them.
      const refusedReveal = await act(mo, { action: 'reveal' });
      check(
        refusedReveal.status === 403 && !(await seen(vic)).revealed,
        'someone who is not hosting cannot reveal the votes',
      );
      check(
        (await act(mo, { action: 'revote' })).status === 403 &&
          of(await seen(mo), mo)?.voted === true,
        'nor call for another round',
      );

      // Both at once: neither write may drop the other.
      await done(ed, { action: 'revote' });
      await Promise.all([
        act(ed, { action: 'vote', value: 5 }),
        act(mo, { action: 'vote', value: 13 }),
      ]);
      const both = await seen(vic);
      check(
        both.round === 5 && both.people.every((p) => p.voted),
        'a re-vote starts a new round, and two votes cast at the same moment both count',
      );

      const revealed = await done(ed, { action: 'reveal' });
      const shown = await seen(vic);
      check(
        revealed.revealed && of(shown, ed)?.value === 5 && of(shown, mo)?.value === 13,
        'once revealed, everyone - a viewer included - sees every vote',
      );
      check(
        (await act(ed, { action: 'vote', value: 8 })).status === 409,
        'and nobody can change theirs afterward',
      );
      const decided = await done(ed, { action: 'decide', value: 8 });
      check(
        decided.decided === 8 && (await seen(vic)).decided === 8,
        'the team settles on a number',
      );
      check(
        (await documentVersion()) === versionBefore,
        'none of which changes the document or its version',
      );

      const next = await done(ed, { action: 'estimate', itemId: 'TICKET-2' });
      check(
        next.itemId === 'TICKET-2' &&
          next.round === 6 &&
          !next.revealed &&
          next.decided === null &&
          next.people.every((p) => !p.voted),
        'the next item starts clean',
      );

      // Leaving.
      await done(mo, { action: 'vote', value: 2 });
      const left = await done(mo, { action: 'leave' });
      check(
        !left.joined && left.live && left.people.length === 1 && !of(left, mo),
        'someone who leaves is gone, with their unrevealed vote; the session goes on',
      );
      // The host leaving hands it on, rather than leaving nobody able to reveal.
      await done(mo, { action: 'join' });
      const handed = await done(ed, { action: 'leave' });
      const inherited = await seen(mo);
      check(
        handed.live && inherited.hosting && of(inherited, mo)?.host === true,
        'when the host leaves, whoever has been there longest hosts',
      );
      const back = await done(ed, { action: 'join' });
      check(
        !back.hosting && (await act(mo, { action: 'reveal' })).status === 200,
        'and keeps hosting when the first host comes back',
      );
      await done(mo, { action: 'leave' });
      check(
        (await call(vic, 'DELETE', at)).status === 403 && (await seen(vic)).live,
        'a viewer cannot end it',
      );
      const emptied = await done(ed, { action: 'leave' });
      check(!emptied.live && emptied.people.length === 0, 'when the last person leaves it is over');
      await done(ed, { action: 'estimate', itemId: 'TICKET-3' });
      await done(mo, { action: 'join' });
      const ended = await call(mo, 'DELETE', at);
      const afterEnd = await seen(vic);
      check(
        ended.status === 200 && !afterEnd.live && afterEnd.itemId === null,
        'any participant can end it for everyone',
      );
      check(
        (await call(mo, 'DELETE', at)).status === 200,
        'ending one that is over is not an error',
      );

      check(
        (await call(out, 'GET', at)).status === 404 &&
          (await call(out, 'GET', `${at}?since=0&wait=5`)).status === 404 &&
          (await act(out, { action: 'join' })).status === 404,
        'to an outsider there is no session, and they are refused before any waiting',
      );
      check((await call(null, 'GET', at)).status === 401, 'nor to someone not signed in');
      const logId = `poker:${DK}`;
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}`)).status === 404 &&
          (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}/updates?since=0`))
            .status === 404,
        'where it is kept cannot be reached as a document',
      );
      check(
        (
          await call(ed, 'POST', `/workspaces/${K}/documents`, {
            docId: `poker:${D2}`,
            title: 'Not a session',
          })
        ).status === 400,
        "nor can a document be given a session's id",
      );
      const listedK = await call(vic, 'GET', `/workspaces/${K}/documents`);
      check(
        (listedK.body.documents as unknown[]).length === 1,
        "and it is not one of the workspace's documents",
      );
      // The workspace's own session, for the work that belongs to it.
      const own = `/workspaces/${K}/poker`;
      await call(ed, 'PUT', own, { action: 'estimate', itemId: 'WORK-1' });
      await call(ed, 'PUT', own, { action: 'vote', value: 8 });
      const ownSeen = (await call(vic, 'GET', own)).body.poker as Record<string, unknown>;
      const ownVoter = (ownSeen.people as { voted: boolean; value: unknown }[])[0];
      check(
        ownSeen.live === true &&
          ownSeen.workspaceId === K &&
          ownSeen.itemId === 'WORK-1' &&
          ownVoter.voted &&
          ownVoter.value === null,
        'a workspace has a session of its own, with its votes hidden the same way',
      );
      check(
        ((await call(ed, 'GET', at)).body.poker as Record<string, unknown>).live === false,
        "which is not its document's",
      );
      await call(ed, 'DELETE', own);
      check(
        audit
          .all()
          .filter(
            (entry) =>
              entry.operation.startsWith('poker.') &&
              entry.outcome === 'ok' &&
              (entry.detail as { workspaceId?: string } | undefined)?.workspaceId === K,
          )
          .map((entry) => entry.operation)
          .join() === 'poker.start,poker.end',
        'and is in the audit trail under the workspace',
      );
      const recorded = audit
        .all()
        .filter((entry) => entry.docId === DK && entry.operation.startsWith('poker.'))
        .map((entry) => `${entry.operation}:${entry.outcome}`);
      check(
        recorded.filter((entry) => entry === 'poker.start:ok').length === 2 &&
          recorded.filter((entry) => entry === 'poker.end:ok').length === 2,
        `starting and ending are in the audit trail; each vote is not (${recorded.filter((e) => e.endsWith(':ok')).length} entries)`,
      );
    }

    // --- Feedback on a document's demos --------------------------------------------------------
    {
      const createdF = await call(admin, 'POST', '/workspaces', { name: 'V2T Feedback' });
      const F = (createdF.body.workspace as { workspaceId: string }).workspaceId;
      await member(F, ed, 'editor');
      await member(F, vic, 'viewer');
      await member(F, mo, 'viewer');
      const DF = 'v2t-feedback';
      await call(ed, 'POST', `/workspaces/${F}/documents`, { docId: DF, title: 'Reviewed' });
      await call(ed, 'POST', `/documents/${DF}/updates`, { bytes: b64('content') });
      const at = `/documents/${DF}/feedback`;
      interface FeedbackItem {
        id: string;
        text: string;
        author: { id: string; name: string | null };
        createdAt: string;
        place: Record<string, unknown>;
        status: string;
        requirementId: string | null;
        mine: boolean;
      }
      type Feedback = { version: number; items: FeedbackItem[] | null };
      const seen = async (actor: Actor, query = '') =>
        (await call(actor, 'GET', `${at}${query}`)).body.feedback as Feedback;
      const place = { demoId: 'demo-1', beatKey: 'seg-1:0', beatIndex: 0 };
      const documentVersion = async () =>
        ((await call(ed, 'GET', `/documents/${DF}`)).body.document as { version: number }).version;
      const versionBefore = await documentVersion();

      const none = await seen(vic);
      check(
        none.version === 0 && none.items?.length === 0,
        'before anyone has said anything, there is no feedback',
      );

      const left = await call(vic, 'POST', at, {
        text: '  The token step went by too fast.  ',
        place: {
          ...place,
          demoTitle: 'Sign-in review',
          segmentTitle: 'Login flow',
          beatTitle: 'Validate',
          subject: { kind: 'scenario', scenarioId: 's1', stepId: 'st1', nodeIds: ['n1', 7, 'n2'] },
          smuggled: '<script>',
        },
        // None of these are the caller's to say.
        id: 'chosen-id',
        author: { id: ed.userId, name: 'Forged' },
        createdAt: '2001-01-01T00:00:00.000Z',
        status: 'resolved',
        requirementId: 'REQ-1',
      });
      const [first] = (left.body.feedback as Feedback).items!;
      check(
        left.status === 201 && first.text === 'The token step went by too fast.',
        'a viewer leaves feedback',
      );
      check(
        first.id !== 'chosen-id' &&
          first.author.id === vic.userId &&
          first.mine &&
          first.status === 'open' &&
          first.requirementId === null &&
          Math.abs(Date.parse(first.createdAt) - Date.now()) < 60_000,
        "its id, author, time and state are the store's and the caller's own, whatever was sent",
      );
      check(
        JSON.stringify(first.place) ===
          JSON.stringify({
            ...place,
            demoTitle: 'Sign-in review',
            segmentTitle: 'Login flow',
            beatTitle: 'Validate',
            subject: { kind: 'scenario', scenarioId: 's1', stepId: 'st1', nodeIds: ['n1', 'n2'] },
          }),
        'where it was raised is kept, and only the fields that say so',
      );
      check(
        (await documentVersion()) === versionBefore,
        'leaving feedback does not change the document or its version',
      );
      const others = await seen(ed);
      check(
        others.items?.length === 1 && !others.items[0].mine,
        'everyone who can read the document can read it',
      );

      for (const [body, why] of [
        [{ text: '', place }, 'empty feedback'],
        [{ text: '   ', place }, 'feedback that is only spaces'],
        [{ text: 'x'.repeat(2001), place }, 'overlong feedback'],
        [{ text: 'Hi' }, 'feedback with no place'],
        [{ text: 'Hi', place: { ...place, beatIndex: -1 } }, 'a negative beat'],
        [{ text: 'Hi', place: { ...place, demoId: 'x'.repeat(201) } }, 'an overlong demo id'],
      ] as const) {
        check((await call(vic, 'POST', at, body)).status === 400, `${why} is refused`);
      }
      const long = await call(vic, 'POST', at, {
        text: 'ok',
        place: { ...place, beatTitle: 'y'.repeat(900), subject: { kind: 'made-up' } },
      });
      const second = (long.body.feedback as Feedback).items!.find((item) => item.text === 'ok')!;
      check(
        (second.place.beatTitle as string).length === 200 && second.place.subject === null,
        'a long name is cut short and an unknown subject dropped, rather than stored',
      );
      const quoted = await call(vic, 'POST', at, {
        text: 'Typo',
        place: { ...place, quote: `  recieve ${'q'.repeat(900)}` },
      });
      const third = (quoted.body.feedback as Feedback).items!.find((i) => i.text === 'Typo')!;
      check(
        (third.place.quote as string).startsWith('recieve q') &&
          (third.place.quote as string).length === 500 &&
          !('quote' in second.place),
        'feedback can quote what it is about, cut to size; without a quote there is none',
      );
      await call(vic, 'DELETE', `${at}/${third.id}`);

      // Asking again with the version held.
      const current = await seen(vic);
      const unchanged = await seen(vic, `?since=${current.version}`);
      check(
        unchanged.version === current.version && unchanged.items === null,
        'asked with the version already held, the store says nothing changed instead of resending',
      );
      check(
        (await seen(vic, `?since=${current.version - 1}`)).items?.length === 2,
        'and sends everything when something has',
      );

      // Resolving, reopening and linking: editors.
      const item = `${at}/${first.id}`;
      check(
        (await call(vic, 'PATCH', item, { status: 'resolved' })).status === 403 &&
          (await call(vic, 'PATCH', item, { requirementId: 'REQ-9' })).status === 403,
        'a viewer cannot resolve feedback or link it, not even their own',
      );
      const resolved = await call(ed, 'PATCH', item, { status: 'resolved' });
      check(
        resolved.status === 200 &&
          (resolved.body.feedback as Feedback).items!.find((i) => i.id === first.id)?.status ===
            'resolved',
        'an editor resolves it',
      );
      const linked = await call(ed, 'PATCH', item, { requirementId: 'REQ-12' });
      const afterLink = (linked.body.feedback as Feedback).items!.find((i) => i.id === first.id);
      check(
        afterLink?.requirementId === 'REQ-12' && afterLink.status === 'resolved',
        'and links it to a requirement, which leaves its state alone',
      );
      check(
        (await call(ed, 'PATCH', item, { status: 'open' })).status === 200 &&
          (await seen(vic)).items!.find((i) => i.id === first.id)?.status === 'open',
        'and reopens it',
      );
      for (const [body, why] of [
        [{}, 'neither a status nor a requirement'],
        [{ status: 'open', requirementId: 'REQ-1' }, 'both at once'],
        [{ status: 'done' }, 'an unknown status'],
        [{ requirementId: 12 }, 'a requirement id that is not text'],
      ] as const) {
        check((await call(ed, 'PATCH', item, body)).status === 400, `${why} is refused`);
      }
      check(
        (await call(ed, 'PATCH', `${at}/no-such-item`, { status: 'resolved' })).status === 404,
        'an item that does not exist cannot be changed',
      );

      // Removing: the author, or an editor.
      check(
        (await call(mo, 'DELETE', item)).status === 403 &&
          (await seen(vic)).items!.some((i) => i.id === first.id),
        "a viewer cannot remove someone else's feedback",
      );
      check(
        (await call(vic, 'DELETE', item)).status === 200 &&
          !(await seen(ed)).items!.some((i) => i.id === first.id),
        'but can remove their own',
      );
      check(
        (await call(ed, 'DELETE', `${at}/${second.id}`)).status === 200 &&
          (await seen(vic)).items!.length === 0,
        "and an editor can remove anyone's",
      );
      check(
        (await call(ed, 'DELETE', `${at}/${second.id}`)).status === 404,
        'once removed it is gone',
      );

      // Storage a viewer can write to is capped.
      for (let i = 0; i < 200; i++) await call(mo, 'POST', at, { text: `Note ${i}`, place });
      const full = await call(mo, 'POST', at, { text: 'One more', place });
      const afterFill = await seen(ed);
      check(
        full.status === 409 && full.reason === 'quota' && afterFill.items!.length === 200,
        'one person can leave 200 items on a document and no more',
      );
      check(
        (await call(vic, 'POST', at, { text: 'Mine still fits', place })).status === 201,
        "which does not stop anyone else's",
      );
      const ordered = (await seen(ed)).items!;
      check(
        ordered.every((entry, i) => i === 0 || ordered[i - 1].createdAt <= entry.createdAt) &&
          ordered[0].text === 'Note 0',
        'items come back oldest first, the same after the log is tidied',
      );
      await call(ed, 'DELETE', `${at}/${ordered[0].id}`);
      check(
        (await call(mo, 'POST', at, { text: 'Room again', place })).status === 201,
        'removing one makes room',
      );

      check(
        (await call(out, 'GET', at)).status === 404 &&
          (await call(out, 'POST', at, { text: 'Hi', place })).status === 404 &&
          (await call(out, 'DELETE', `${at}/${ordered[1].id}`)).status === 404,
        'to an outsider there is no feedback, to read, leave or remove',
      );
      check(
        (await call(null, 'GET', at)).status === 401 &&
          (await call(null, 'POST', at, { text: 'Hi', place })).status === 401,
        'nor to someone not signed in',
      );
      const logId = `feedback:${DF}`;
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}`)).status === 404 &&
          (
            await call(ed, 'POST', `/documents/${encodeURIComponent(logId)}/updates`, {
              bytes: b64('{"t":"remove","id":"x"}'),
            })
          ).status === 404,
        'where it is kept cannot be reached, or written to, as a document',
      );
      check(
        (
          await call(ed, 'POST', `/workspaces/${F}/documents`, {
            docId: `feedback:${D2}`,
            title: 'Not feedback',
          })
        ).status === 400,
        "nor can a document be given a feedback log's id",
      );
      const trail = audit
        .all()
        .filter((entry) => entry.docId === DF && entry.operation.startsWith('feedback.'));
      check(
        trail.some((e) => e.operation === 'feedback.add' && e.outcome === 'ok') &&
          trail.some((e) => e.operation === 'feedback.remove' && e.outcome === 'ok') &&
          !JSON.stringify(trail).includes('too fast'),
        'leaving, changing and removing feedback are in the audit trail, without what was said',
      );

      await call(admin, 'POST', `/workspaces/${F}/archive`);
      check(
        (await call(admin, 'POST', at, { text: 'Late', place })).status === 403 &&
          (await call(admin, 'GET', at)).status === 200,
        'in an archived workspace feedback can be read by an administrator and not added to',
      );
    }

    // --- Comments on a document's requirement items ----------------------------------------------
    {
      const createdC = await call(admin, 'POST', '/workspaces', { name: 'V2T Comments' });
      const C = (createdC.body.workspace as { workspaceId: string }).workspaceId;
      await member(C, ed, 'editor');
      await member(C, vic, 'viewer');
      await member(C, mo, 'viewer');
      const DC = 'v2t-comments';
      await call(ed, 'POST', `/workspaces/${C}/documents`, { docId: DC, title: 'Discussed' });
      await call(ed, 'POST', `/documents/${DC}/updates`, { bytes: b64('content') });
      const at = `/documents/${DC}/comments`;
      interface Comment {
        id: string;
        itemId: string;
        parentId: string | null;
        text: string;
        author: { id: string; name: string | null };
        kind?: string;
        status?: string;
        mine: boolean;
      }
      type Comments = { version: number; items: Comment[] | null };
      const seen = async (actor: Actor, query = '') =>
        (await call(actor, 'GET', `${at}${query}`)).body.comments as Comments;
      const itemsOf = (reply: { body: Record<string, unknown> }) =>
        (reply.body.comments as Comments).items!;
      const documentVersion = async () =>
        ((await call(ed, 'GET', `/documents/${DC}`)).body.document as { version: number }).version;
      const versionBefore = await documentVersion();

      const none = await seen(vic);
      check(
        none.version === 0 && none.items?.length === 0,
        'before anyone has said anything, there are no comments',
      );

      const started = await call(vic, 'POST', at, {
        itemId: 'REQ-1',
        text: '  Is 200 ms the p95 or the mean?  ',
        kind: 'needs-resolution',
        author: { id: 'someone-else', name: 'Forged' },
        id: 'chosen',
      });
      const [thread] = itemsOf(started);
      check(
        started.status === 201 &&
          thread.text === 'Is 200 ms the p95 or the mean?' &&
          thread.itemId === 'REQ-1' &&
          thread.parentId === null &&
          thread.kind === 'needs-resolution' &&
          thread.status === 'open' &&
          thread.id !== 'chosen' &&
          thread.author.id !== 'someone-else' &&
          thread.mine,
        'a viewer starts a thread; its id and author are the store’s, not the request’s',
      );
      check(
        (await documentVersion()) === versionBefore,
        'commenting does not change the document or its version',
      );

      const answered = await call(ed, 'POST', at, { parentId: thread.id, text: 'The p95.' });
      const answer = itemsOf(answered).find((c) => c.parentId === thread.id)!;
      check(
        answered.status === 201 &&
          answer.itemId === 'REQ-1' &&
          answer.kind === undefined &&
          answer.status === undefined,
        'a reply belongs to its thread and its item, and has no kind or status of its own',
      );
      const plain = await call(mo, 'POST', at, { itemId: 'REQ-2', text: 'Nice.' });
      const note = itemsOf(plain).find((c) => c.itemId === 'REQ-2')!;
      check(note.kind === 'comment', 'a thread is a plain comment unless it says otherwise');

      for (const [body, what] of [
        [{ itemId: 'REQ-1', text: '' }, 'an empty comment'],
        [{ itemId: 'REQ-1', text: 'x'.repeat(2001) }, 'an overlong comment'],
        [{ text: 'Hi' }, 'a comment about no item'],
        [{ itemId: 'REQ-1', text: 'Hi', kind: 'urgent' }, 'an unknown kind'],
        [{ parentId: thread.id, text: 'Hi', kind: 'needs-resolution' }, 'a reply with a kind'],
      ] as [Record<string, unknown>, string][]) {
        check((await call(vic, 'POST', at, body)).status === 400, `${what} is refused`);
      }
      check(
        (await call(vic, 'POST', at, { parentId: answer.id, text: 'Deeper' })).status === 404 &&
          (await call(vic, 'POST', at, { parentId: 'nope', text: 'Hi' })).status === 404,
        'a reply cannot be replied to, nor a thread that does not exist',
      );

      check(
        (await call(mo, 'PATCH', `${at}/${thread.id}`, { status: 'resolved' })).status === 403 &&
          (await call(mo, 'PATCH', `${at}/${thread.id}`, { kind: 'comment' })).status === 403,
        'a viewer cannot resolve or change a thread someone else started',
      );
      const resolved = await call(vic, 'PATCH', `${at}/${thread.id}`, { status: 'resolved' });
      check(
        resolved.status === 200 &&
          itemsOf(resolved).find((c) => c.id === thread.id)?.status === 'resolved',
        'whoever started a thread can resolve it',
      );
      const reopened = await call(ed, 'PATCH', `${at}/${thread.id}`, { status: 'open' });
      check(
        itemsOf(reopened).find((c) => c.id === thread.id)?.status === 'open',
        'and an editor can reopen it',
      );
      check(
        (await call(ed, 'PATCH', `${at}/${note.id}`, { status: 'resolved' })).status === 409 &&
          (await call(ed, 'PATCH', `${at}/${answer.id}`, { status: 'resolved' })).status === 400 &&
          (await call(ed, 'PATCH', `${at}/${thread.id}`, {})).status === 400 &&
          (await call(ed, 'PATCH', `${at}/${thread.id}`, { status: 'open', kind: 'comment' }))
            .status === 400,
        'a plain comment and a reply are not resolved, and a change is one thing',
      );
      await call(ed, 'PATCH', `${at}/${thread.id}`, { status: 'resolved' });
      await call(ed, 'PATCH', `${at}/${thread.id}`, { kind: 'comment' });
      const again = await call(vic, 'PATCH', `${at}/${thread.id}`, { kind: 'needs-resolution' });
      check(
        itemsOf(again).find((c) => c.id === thread.id)?.status === 'open',
        'a thread made to need resolution starts open',
      );

      const held = await seen(vic);
      const same = await seen(vic, `?since=${held.version}`);
      check(same.items === null && same.version === held.version, 'nothing new is said briefly');
      const waiting = call(vic, 'GET', `${at}?since=${held.version}&wait=20`);
      const beganAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 150));
      await call(mo, 'POST', at, { parentId: thread.id, text: 'Thanks.' });
      const woken = (await waiting).body.comments as Comments;
      check(
        Date.now() - beganAt < 5000 && woken.items?.some((c) => c.text === 'Thanks.') === true,
        'a read held open is answered as soon as someone comments',
      );

      check(
        (await call(vic, 'DELETE', `${at}/${thread.id}`)).status === 403 &&
          (await call(mo, 'DELETE', `${at}/${note.id}`)).status === 403 &&
          (await call(vic, 'DELETE', `${at}?itemId=REQ-1`)).status === 403,
        'a viewer cannot remove a comment, not even their own',
      );
      const lone = itemsOf(await call(mo, 'POST', at, { parentId: thread.id, text: 'Oops.' })).find(
        (c) => c.text === 'Oops.',
      )!;
      const withoutReply = await call(ed, 'DELETE', `${at}/${lone.id}`);
      check(
        withoutReply.status === 200 &&
          !itemsOf(withoutReply).some((c) => c.id === lone.id) &&
          itemsOf(withoutReply).some((c) => c.id === thread.id),
        'an editor removes one reply and the thread stays',
      );
      const withoutThread = await call(ed, 'DELETE', `${at}/${thread.id}`);
      check(
        !itemsOf(withoutThread).some((c) => c.id === thread.id || c.parentId === thread.id) &&
          itemsOf(withoutThread).some((c) => c.id === note.id),
        'removing a thread removes its replies with it, and nothing else',
      );
      check(
        (await call(vic, 'POST', at, { parentId: thread.id, text: 'Late' })).status === 404,
        'a removed thread cannot be replied to',
      );
      await call(vic, 'POST', at, { itemId: 'REQ-2', text: 'One more.' });
      const moved = await call(ed, 'PUT', `${at}?itemId=REQ-2`, { itemId: 'TICKET-9' });
      check(
        moved.status === 200 &&
          itemsOf(moved).length === 2 &&
          itemsOf(moved).every((c) => c.itemId === 'TICKET-9') &&
          (await call(vic, 'PUT', `${at}?itemId=TICKET-9`, { itemId: 'REQ-2' })).status === 403 &&
          (await call(ed, 'PUT', `${at}?itemId=TICKET-9`, {})).status === 400,
        'an editor points what was said about an item at its new id; a viewer cannot',
      );
      await call(ed, 'PUT', `${at}?itemId=TICKET-9`, { itemId: 'REQ-2' });
      const cleared = await call(ed, 'DELETE', `${at}?itemId=REQ-2`);
      check(
        cleared.status === 200 && itemsOf(cleared).length === 0,
        'an editor removes everything said about an item at once',
      );
      check(
        (await call(ed, 'DELETE', at)).status === 400 &&
          (await call(ed, 'DELETE', `${at}/nope`)).status === 404,
        'removing says what: an item, or a comment that exists',
      );

      // Mentions, and the notifications they make.
      interface Notice {
        id: string;
        kind: string;
        docId: string;
        docTitle: string;
        workspaceId: string;
        itemId: string;
        commentId: string;
        threadId: string;
        from: { id: string; name: string | null };
        excerpt: string;
        read: boolean;
      }
      type Notices = { unread: number; items: Notice[] };
      const noticesOf = (reply: { body: Record<string, unknown> }) =>
        reply.body.notifications as Notices;
      const notices = async (actor: Actor) =>
        noticesOf(await call(actor, 'GET', '/me/notifications'));
      const people = (await call(vic, 'GET', `/documents/${DC}/people`)).body.people as {
        userId: string;
        displayName: string;
        me: boolean;
      }[];
      check(
        people.map((p) => p.displayName).join() === 'Admin,Ed,Mo,Vic' &&
          people.find((p) => p.me)?.userId === vic.userId &&
          (await call(olive, 'GET', `/documents/${DC}/people`)).status === 404,
        'a viewer sees who can be mentioned: the people the document is shared with',
      );
      const mentioning = await call(vic, 'POST', at, {
        itemId: 'REQ-3',
        text: '@Ed and @Vic, is p95 right?',
        mentions: [ed.userId, vic.userId],
      });
      const ask = itemsOf(mentioning).find((c) => c.itemId === 'REQ-3')! as Comment & {
        mentions: { id: string; name: string }[];
      };
      check(
        mentioning.status === 201 &&
          ask.mentions.map((m) => `${m.id}:${m.name}`).join() ===
            `${ed.userId}:Ed,${vic.userId}:Vic`,
        'a comment says who it mentions, as the store names them',
      );
      check(
        (await call(vic, 'POST', at, { itemId: 'REQ-3', text: 'x', mentions: [olive.userId] }))
          .status === 400 &&
          (await call(vic, 'POST', at, { itemId: 'REQ-3', text: 'x', mentions: 'Ed' })).status ===
            400 &&
          (
            await call(vic, 'POST', at, {
              itemId: 'REQ-3',
              text: 'x',
              mentions: [ed.userId, ed.userId],
            })
          ).status === 400 &&
          itemsOf(await call(vic, 'GET', at)).length === 1,
        'someone the document is not shared with cannot be mentioned, and nothing is kept',
      );
      const told = await notices(ed);
      const notice = told.items[0];
      check(
        told.unread === 1 &&
          told.items.length === 1 &&
          notice.kind === 'mention' &&
          notice.docId === DC &&
          notice.docTitle === 'Discussed' &&
          notice.workspaceId === C &&
          notice.itemId === 'REQ-3' &&
          notice.commentId === ask.id &&
          notice.threadId === ask.id &&
          notice.from.id === vic.userId &&
          notice.from.name === 'Vic' &&
          notice.excerpt === '@Ed and @Vic, is p95 right?' &&
          notice.read === false,
        'whoever is mentioned is told: by whom, where, and how the comment begins',
      );
      check(
        (await notices(vic)).items.length === 0 && (await notices(mo)).items.length === 0,
        'nobody is told that they mentioned themselves, and nobody else is told',
      );
      const read = await call(ed, 'PATCH', `/me/notifications/${notice.id}`, { read: true });
      const unread = await call(ed, 'PATCH', `/me/notifications/${notice.id}`, { read: false });
      check(
        noticesOf(read).unread === 0 &&
          noticesOf(read).items[0].read === true &&
          noticesOf(unread).unread === 1 &&
          (await call(ed, 'PATCH', `/me/notifications/${notice.id}`, {})).status === 400 &&
          (await call(vic, 'PATCH', `/me/notifications/${notice.id}`, { read: true })).status ===
            404 &&
          (await call(vic, 'DELETE', `/me/notifications/${notice.id}`)).status === 404 &&
          (await notices(ed)).unread === 1,
        'a notification is marked read or unread by the person it is for, and nobody else',
      );
      const inThread = await call(mo, 'POST', at, {
        parentId: ask.id,
        text: '@Ed it is.',
        mentions: [ed.userId],
      });
      const mentionReply = itemsOf(inThread).find((c) => c.parentId === ask.id)!;
      const two = await notices(ed);
      check(
        two.unread === 2 &&
          two.items[0].commentId === mentionReply.id &&
          two.items[0].threadId === ask.id &&
          two.items[0].from.name === 'Mo',
        'a mention in a reply names the thread it is in; the newest is first',
      );
      check(
        noticesOf(await call(ed, 'PATCH', '/me/notifications', { read: true })).unread === 0 &&
          (await call(ed, 'PATCH', '/me/notifications', { read: false })).status === 400,
        'every notification is marked read at once',
      );
      await call(ed, 'PUT', `${at}?itemId=REQ-3`, { itemId: 'TICKET-3' });
      check(
        (await notices(ed)).items.every((n) => n.itemId === 'TICKET-3'),
        'a notification follows its item to a new id',
      );
      await call(olive, 'DELETE', `/workspaces/${C}/members/${ed.userId}`);
      await call(admin, 'DELETE', `/workspaces/${C}/members/${ed.userId}`);
      const shutOut = await notices(ed);
      await member(C, ed, 'editor');
      check(
        shutOut.items.length === 0 && (await notices(ed)).items.length === 2,
        'a notification is shown only while its document can be opened',
      );
      await call(ed, 'DELETE', `${at}/${mentionReply.id}`);
      const afterReply = await notices(ed);
      await call(ed, 'DELETE', `${at}/${ask.id}`);
      check(
        afterReply.items.length === 1 &&
          afterReply.items[0].commentId === ask.id &&
          (await notices(ed)).items.length === 0,
        'a notification goes when its comment does',
      );
      const mentionEd = async (text: string) =>
        call(vic, 'POST', at, { itemId: 'REQ-4', text, mentions: [ed.userId] });
      await mentionEd('@Ed one');
      await mentionEd('@Ed two');
      await mentionEd('@Ed three');
      const three = await notices(ed);
      const dismissed = await call(ed, 'DELETE', `/me/notifications/${three.items[0].id}`);
      check(
        three.items.length === 3 &&
          noticesOf(dismissed).items.length === 2 &&
          !noticesOf(dismissed).items.some((n) => n.id === three.items[0].id) &&
          itemsOf(await call(ed, 'GET', at)).length === 3,
        'dismissing a notification removes it and leaves the comment',
      );
      check(
        noticesOf(await call(ed, 'DELETE', '/me/notifications')).items.length === 0 &&
          (await call(null, 'GET', '/me/notifications')).status === 401 &&
          (await call(ed, 'POST', '/me/notifications', {})).status === 405,
        'every notification is dismissed at once; none are shown to someone not signed in',
      );
      await call(ed, 'DELETE', `${at}?itemId=REQ-4`);
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(`notifications:${ed.userId}`)}`))
          .status === 404 &&
          (
            await call(ed, 'POST', `/workspaces/${C}/documents`, {
              docId: `notifications:${vic.userId}`,
              title: 'Not notifications',
            })
          ).status === 400,
        'where notifications are kept is not a document, and no document can take its id',
      );

      check(
        (await call(olive, 'GET', at)).status === 404 &&
          (await call(olive, 'POST', at, { itemId: 'REQ-1', text: 'Hi' })).status === 404 &&
          (await call(null, 'GET', at)).status === 401,
        'to an outsider there are no comments, and none to someone not signed in',
      );
      const logId = `comments:${DC}`;
      check(
        (await call(ed, 'GET', `/documents/${encodeURIComponent(logId)}`)).status === 404 &&
          (
            await call(ed, 'POST', `/workspaces/${C}/documents`, {
              docId: `comments:${D2}`,
              title: 'Not comments',
            })
          ).status === 400,
        'where they are kept is not a document, and no document can take its id',
      );
      const trail = audit
        .all()
        .filter((entry) => entry.docId === DC && entry.operation.startsWith('comments.'));
      check(
        trail.some((e) => e.operation === 'comments.add' && e.outcome === 'ok') &&
          trail.some((e) => e.operation === 'comments.remove' && e.outcome === 'ok') &&
          trail.some((e) => e.operation === 'comments.remove-item' && e.outcome === 'ok') &&
          !JSON.stringify(trail).includes('p95'),
        'commenting, resolving and removing are in the audit trail, without what was said',
      );

      // What is said about the workspace's own items, and a promoted item's
      // comments following it there.
      {
        const wat = `/workspaces/${C}/work/comments`;
        // A document of another workspace, which the same people can change.
        const other = await call(admin, 'POST', '/workspaces', { name: 'V2T Elsewhere' });
        const E = (other.body.workspace as { workspaceId: string }).workspaceId;
        await member(E, ed, 'editor');
        const DE = 'v2t-elsewhere';
        await call(ed, 'POST', `/workspaces/${E}/documents`, { docId: DE, title: 'Elsewhere' });
        const moves = `/workspaces/${C}/work/comment-moves`;
        const itemsAt = async (actor: Actor, path: string) =>
          ((await call(actor, 'GET', path)).body.comments as Comments).items!;
        const empty = (await call(vic, 'GET', wat)).body.comments as Comments & {
          workspaceId?: string;
        };
        check(
          empty.items?.length === 0 && empty.workspaceId === C,
          'a workspace has comments of its own, about its own items: none to begin with',
        );
        const said = await call(vic, 'POST', wat, {
          itemId: 'PLAT-1',
          text: '@Ed should this ship first?',
          mentions: [ed.userId],
          docId: DC,
        });
        const [wsThread] = itemsOf(said);
        const edNotices = await notices(ed);
        const told = edNotices.items.find((n) => n.commentId === wsThread.id);
        check(
          said.status === 201 &&
            wsThread.itemId === 'PLAT-1' &&
            wsThread.mine &&
            told?.docId === DC &&
            told.itemId === 'PLAT-1',
          'a viewer comments on a workspace item; someone mentioned is taken to the document it was written from',
        );
        const elsewhere = await call(vic, 'POST', wat, {
          itemId: 'PLAT-1',
          text: '@Ed again',
          mentions: [ed.userId],
          docId: DE,
        });
        check(
          elsewhere.status === 201 &&
            (await notices(ed)).items.some(
              (n) =>
                n.commentId === itemsOf(elsewhere).find((c) => c.text === '@Ed again')!.id &&
                n.docId === undefined &&
                n.workspaceId === C,
            ),
          'a document of another workspace is not one a mention can open: it opens the workspace',
        );
        const wsPeople = (await call(vic, 'GET', `/workspaces/${C}/work/people`)).body.people as {
          displayName: string;
          me: boolean;
        }[];
        check(
          wsPeople.map((p) => p.displayName).join() === 'Admin,Ed,Mo,Vic' &&
            wsPeople.filter((p) => p.me).length === 1,
          "in the workspace's own view, the people it is shared with can be mentioned",
        );
        const inView = await call(vic, 'POST', wat, {
          itemId: 'PLAT-5',
          text: '@Ed can you take this?',
          mentions: [ed.userId],
        });
        const asked = itemsOf(inView).find((c) => c.itemId === 'PLAT-5')!;
        const toView = (await notices(ed)).items.find((n) => n.commentId === asked.id);
        check(
          toView?.kind === 'mention' &&
            toView.docId === undefined &&
            toView.docTitle === undefined &&
            toView.workspaceId === C &&
            toView.itemId === 'PLAT-5' &&
            toView.from.id === vic.userId,
          'and are told, with the workspace to open and no document',
        );
        check(
          (await call(vic, 'POST', wat, { itemId: 'PLAT-5', text: 'x', mentions: [olive.userId] }))
            .status === 400,
          'someone outside it cannot be',
        );
        await call(ed, 'PUT', `${wat}?itemId=PLAT-5`, { itemId: 'PLAT-6' });
        check(
          (await notices(ed)).items.find((n) => n.commentId === asked.id)?.itemId === 'PLAT-6',
          'one follows its item to a new id',
        );
        await call(ed, 'DELETE', `${wat}/${asked.id}`);
        check(
          !(await notices(ed)).items.some((n) => n.commentId === asked.id),
          'and goes when its comment does',
        );
        const wsReply = await call(ed, 'POST', wat, { parentId: wsThread.id, text: 'Yes.' });
        check(
          wsReply.status === 201 &&
            (await call(vic, 'DELETE', `${wat}/${wsThread.id}`)).status === 403 &&
            (await call(olive, 'GET', wat)).status === 404 &&
            (await call(null, 'GET', wat)).status === 401 &&
            (await itemsAt(vic, at)).every((c) => c.itemId !== 'PLAT-1'),
          'replies, roles and outsiders are as for a document, and the document has none of it',
        );

        // Promotion: TICKET-7 of the document becomes PLAT-2.
        const before = await call(vic, 'POST', at, {
          itemId: 'TICKET-7',
          text: '@Ed is this sized?',
          kind: 'needs-resolution',
          mentions: [ed.userId],
        });
        const old = itemsOf(before).find((c) => c.itemId === 'TICKET-7')!;
        await call(ed, 'POST', at, { parentId: old.id, text: 'Five points.' });
        await call(mo, 'POST', at, { itemId: 'TICKET-8', text: 'Stays here.' });
        check(
          (
            await call(vic, 'POST', moves, {
              docId: DC,
              // Along with hundreds nobody said anything about.
              moves: [
                ...Array.from({ length: 600 }, (_, n) => ({
                  from: `QUIET-${n}`,
                  to: `PLAT-${n + 1000}`,
                })),
                { from: 'TICKET-7', to: 'PLAT-2' },
              ],
            })
          ).status === 403 &&
            (await call(ed, 'POST', moves, { docId: DC, moves: [] })).status === 400 &&
            (await call(ed, 'POST', moves, { docId: DC })).status === 400 &&
            (await call(ed, 'POST', moves, { docId: DE, moves: [{ from: 'a', to: 'b' }] }))
              .status === 400 &&
            (await call(ed, 'GET', moves)).status === 405,
          'moving comments to the workspace is for its editors, and for a document of that workspace',
        );
        const moved = await call(ed, 'POST', moves, {
          docId: DC,
          moves: [{ from: 'TICKET-7', to: 'PLAT-2' }],
        });
        const there = itemsOf(moved).filter((c) => c.itemId === 'PLAT-2');
        const left = await itemsAt(vic, at);
        check(
          moved.status === 200 &&
            moved.body.moved === 2 &&
            there.length === 2 &&
            there[0].id === old.id &&
            there[0].author.id === vic.userId &&
            there[0].kind === 'needs-resolution' &&
            there[1].parentId === old.id &&
            there[1].author.id === ed.userId,
          'a promoted item’s comments arrive under its new id, each still its author’s, threads intact',
        );
        check(
          left.every((c) => c.itemId !== 'TICKET-7') && left.some((c) => c.itemId === 'TICKET-8'),
          'and are gone from the document, which keeps what was said about its other items',
        );
        check(
          (await notices(ed)).items.find((n) => n.commentId === old.id)?.itemId === 'PLAT-2',
          'what someone was told about it opens the item under its new id',
        );
        const again = await call(ed, 'POST', moves, {
          docId: DC,
          moves: [{ from: 'TICKET-7', to: 'PLAT-2' }],
        });
        check(
          again.status === 200 &&
            again.body.moved === 0 &&
            itemsOf(again).filter((c) => c.itemId === 'PLAT-2').length === 2,
          'asked twice, nothing is moved twice',
        );
        await call(ed, 'DELETE', `${wat}/${old.id}`);
        check(
          !(await itemsAt(vic, wat)).some((c) => c.itemId === 'PLAT-2') &&
            !(await notices(ed)).items.some((n) => n.commentId === old.id),
          'an editor removes a thread there, and nobody is still told about it',
        );
        const wsTrail = audit.all().filter((entry) => entry.operation === 'work.comments.move');
        check(
          wsTrail.some((e) => e.outcome === 'ok' && e.docId === DC) &&
            !JSON.stringify(wsTrail).includes('sized'),
          'the move is in the audit trail, without what was said',
        );
      }

      await call(admin, 'POST', `/workspaces/${C}/archive`);
      check(
        (
          await call(admin, 'POST', `/workspaces/${C}/work/comments`, {
            itemId: 'PLAT-1',
            text: 'Late',
          })
        ).status === 403 &&
          (await call(admin, 'POST', at, { itemId: 'REQ-1', text: 'Late' })).status === 403 &&
          (await call(admin, 'GET', at)).status === 200,
        'in an archived workspace comments can be read by an administrator and not added to',
      );
    }

    // --- Nothing is cacheable ----------------------------------------------------------------
    // A browser that kept "that document is deleted" went on showing it
    // after the document was restored. Errors are the ones that matter:
    // a 404 or 410 without this header may be reused.
    const cacheable: string[] = [];
    for (const path of [
      '/v2/health',
      '/v2/me',
      '/v2/workspaces',
      `/v2/documents/${D2}`,
      `/v2/documents/${D2}/updates?since=0`,
      '/v2/documents/no-such-document',
      '/v2/nothing-here',
      '/v1/health',
      '/v1/nothing-here',
    ]) {
      const response = await fetch(`${origin}${path}`, { headers: { cookie: ed.cookie } });
      if (response.headers.get('cache-control') !== 'no-store') {
        cacheable.push(`${path} (${response.status})`);
      }
    }
    check(
      cacheable.length === 0,
      `every reply, errors included, says it must not be cached${cacheable.length ? `: ${cacheable.join(', ')}` : ''}`,
    );
    check(
      (await call(ed, 'GET', '/nothing-here')).status === 404 &&
        (await call(ed, 'PUT', '/me')).status === 405,
      'unknown /v2 paths are 404 and wrong methods 405',
    );
    const ok = audit.all().filter((entry) => entry.outcome === 'ok');
    check(
      ok.some((e) => e.operation === 'workspace.create') &&
        ok.some((e) => e.operation === 'document.move' && e.docId === D1) &&
        ok.some((e) => e.operation === 'workspace.member.put'),
      'changes are in the audit trail',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** A service built without the workspace API does not serve it. */
async function withoutV2() {
  console.log('\n=== a store without the workspace API ===');
  const server = createHttpService({ allowUnauthenticated: true });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    check((await fetch(`${origin}/v2/health`)).status === 404, '/v2 answers 404');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** Without sign-in there is one local administrator. */
async function withoutSignIn() {
  console.log('\n=== a store run without sign-in ===');
  const backend = memoryBackend();
  const server = createHttpService({
    allowUnauthenticated: true,
    directory: backend.directory,
    v2: createV2Api({
      workspaces: backend.workspaces,
      catalog: backend.catalog,
      documents: backend.documents,
      directory: backend.directory,
      isAdmin: () => false,
      workspaceCreation: 'admins',
      allowUnauthenticated: true,
      publicUrl: () => 'http://127.0.0.1',
      allowedOrigins: [],
    }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const health = (await (await fetch(`${origin}/v2/health`)).json()) as {
      authentication: string;
    };
    check(health.authentication === 'none', 'health says there is no sign-in');
    const me = (await (await fetch(`${origin}/v2/me`)).json()) as { isAdmin: boolean };
    check(me.isAdmin === true, 'every request is the same local administrator');
    const created = await fetch(`${origin}/v2/workspaces`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Local' }),
    });
    check(created.status === 201, 'who can create a workspace and use it');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

{
  const backend = memoryBackend();
  await run('memory', backend);
  await backend.dispose();
}
await withoutV2();
await withoutSignIn();

if (DATABASE_URL) {
  const backend = await postgresBackend();
  try {
    await run('postgres', backend);
  } finally {
    await backend.dispose();
  }
} else {
  console.log('\n(DATABASE_URL is not set: PostgreSQL is not covered by this run)');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll workspace API checks passed.');
