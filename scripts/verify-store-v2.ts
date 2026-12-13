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
import {
  createMemoryWorkspacePlanStore,
  type WorkspacePlanStore,
} from '../store/src/workspacePlan.ts';
import { createPostgresWorkspacePlanStore } from '../store/src/postgresWorkspacePlan.ts';
import { createMemoryWorkItemStore, type WorkItemStore } from '../store/src/workItems.ts';
import { createPostgresWorkItemStore } from '../store/src/postgresWorkItems.ts';
import { createV2Api } from '../store/src/v2/api.ts';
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
  plan: WorkspacePlanStore;
  items: WorkItemStore;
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
  const plan = createMemoryWorkspacePlanStore({
    workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
  });
  const items = createMemoryWorkItemStore({
    workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
  });
  return { documents, directory, workspaces, catalog, plan, items, dispose: async () => {} };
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
    plan: createPostgresWorkspacePlanStore(pool),
    items: createPostgresWorkItemStore(pool),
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
      directory: backend.directory,
      plan: backend.plan,
      items: backend.items,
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
      { method: 'GET', path: `/workspaces/${A}/plan/cadence`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/plan/cadence?since=0&wait=5`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/plan/cadence/seed`,
        body: {
          increments: [],
          milestones: [{ id: 'm-tamper', name: 'x', scheduledAt: '2027-01-01' }],
        },
        needs: 'editor',
      },
      {
        method: 'PUT',
        path: `/workspaces/${A}/plan/cadence/increments/pi-tamper`,
        body: { increment: { name: 'Tamper', startDate: '2027-01-04', sprints: [] } },
        needs: 'editor',
      },
      {
        method: 'DELETE',
        path: `/workspaces/${A}/plan/cadence/increments/pi-tamper`,
        needs: 'editor',
      },
      {
        method: 'PUT',
        path: `/workspaces/${A}/plan/cadence/milestones/m-tamper`,
        body: { milestone: { name: 'Tamper', scheduledAt: '2027-01-04' } },
        needs: 'editor',
      },
      {
        method: 'DELETE',
        path: `/workspaces/${A}/plan/cadence/milestones/m-tamper`,
        needs: 'editor',
      },
      { method: 'PUT', path: `/workspaces/${A}/plan/key`, body: { key: 'TAMPER' }, needs: 'owner' },
      { method: 'GET', path: `/workspaces/${A}/plan/items`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/plan/items?since=0&wait=5`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/plan/items/1`, needs: 'viewer' },
      { method: 'GET', path: `/workspaces/${A}/plan/items/1/history`, needs: 'viewer' },
      {
        method: 'POST',
        path: `/workspaces/${A}/plan/items`,
        body: { item: { typeId: 'type-tamper', title: 'Tamper' } },
        needs: 'editor',
      },
      {
        method: 'PATCH',
        path: `/workspaces/${A}/plan/items/1`,
        body: { changes: { title: 'Tamper' } },
        needs: 'editor',
      },
      { method: 'DELETE', path: `/workspaces/${A}/plan/items/1`, needs: 'owner' },
      {
        method: 'POST',
        path: `/workspaces/${A}/plan/promotions`,
        body: { promotion: { docId: D1, types: [], items: [] } },
        needs: 'editor',
      },
      {
        method: 'POST',
        path: `/workspaces/${A}/plan/types`,
        body: { type: { name: 'Tamper' } },
        needs: 'editor',
      },
      {
        method: 'PUT',
        path: `/workspaces/${A}/plan/types/type-tamper`,
        body: { type: { name: 'Tamper' } },
        needs: 'editor',
      },
      { method: 'DELETE', path: `/workspaces/${A}/plan/types/type-tamper`, needs: 'editor' },
      { method: 'PUT', path: `/workspaces/${A}/plan/links/blocks/1/2`, needs: 'editor' },
      { method: 'DELETE', path: `/workspaces/${A}/plan/links/blocks/1/2`, needs: 'editor' },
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

    // --- The cadence a workspace's documents plan against ---------------------------------------
    {
      const createdC = await call(admin, 'POST', '/workspaces', { name: 'V2T Cadence' });
      const C = (createdC.body.workspace as { workspaceId: string }).workspaceId;
      await member(C, ed, 'editor');
      await member(C, mo, 'editor');
      await member(C, vic, 'viewer');
      const cadence = `/workspaces/${C}/plan/cadence`;
      type CadenceBody = {
        seq: number;
        increments: {
          id: string;
          name: string;
          sprints: { id: string; name: string; goal?: string }[];
          reservations: { id: string; sprintId?: string }[];
        }[];
        milestones: { id: string; name: string; createdAt: string; updatedAt: string }[];
      };
      const of = (reply: Reply) => reply.body.cadence as CadenceBody;

      const empty = await call(vic, 'GET', cadence);
      check(
        empty.status === 200 &&
          of(empty).seq === 0 &&
          of(empty).increments.length === 0 &&
          of(empty).milestones.length === 0,
        'a viewer is shown an empty cadence, at sequence 0, before anyone has written one',
      );

      const seed = {
        increments: [
          {
            id: 'pi-1',
            name: ' PI 1 ',
            startDate: '2027-01-04',
            goal: 'Ship it',
            sprints: [
              { id: 's-1', name: 'Sprint 1', durationDays: 14 },
              { id: 's-2', name: 'Sprint 2', durationDays: 14, goal: 'Harden' },
            ],
            reservations: [
              { id: 'r-1', name: 'Bugs', unit: 'percentage', value: 20 },
              { id: 'r-2', name: 'Spike', unit: 'points', value: 5, sprintId: 's-2' },
            ],
          },
        ],
        milestones: [{ id: 'm-1', name: 'Release 1', scheduledAt: '2027-02-01', type: 'release' }],
      };
      const seeded = await call(ed, 'POST', `${cadence}/seed`, seed);
      const first = seeded.body.cadence as CadenceBody;
      check(
        seeded.status === 200 &&
          seeded.body.seeded === true &&
          first.seq === 1 &&
          first.increments.length === 1 &&
          first.increments[0].name === 'PI 1' &&
          first.increments[0].sprints.map((s) => s.id).join() === 's-1,s-2' &&
          first.increments[0].sprints[1].goal === 'Harden' &&
          first.increments[0].reservations[1].sprintId === 's-2' &&
          first.milestones[0].name === 'Release 1',
        "an editor starts the cadence from a document's, and is given it back",
      );
      const again = await call(mo, 'POST', `${cadence}/seed`, {
        increments: [{ id: 'pi-other', name: 'Other', startDate: '2027-03-01', sprints: [] }],
        milestones: [],
      });
      check(
        again.status === 200 &&
          again.body.seeded === false &&
          (again.body.cadence as CadenceBody).seq === 1 &&
          (again.body.cadence as CadenceBody).increments[0].id === 'pi-1',
        'a second seed changes nothing and is told so, with the cadence that stands',
      );

      const added = await call(mo, 'PUT', `${cadence}/increments/pi-2`, {
        increment: {
          name: 'PI 2',
          startDate: '2027-02-01',
          sprints: [{ id: 's-3', name: 'Sprint 1', durationDays: 10 }],
        },
      });
      check(
        added.status === 200 &&
          of(added).seq === 2 &&
          of(added)
            .increments.map((i) => i.id)
            .join() === 'pi-1,pi-2',
        'an editor adds a program increment, listed after the ones before it',
      );
      const rewritten = await call(ed, 'PUT', `${cadence}/increments/pi-1`, {
        increment: {
          id: 'pi-1',
          name: 'PI 1 (replanned)',
          startDate: '2027-01-11',
          sprints: [
            { id: 's-2', name: 'Sprint A', durationDays: 7 },
            { id: 's-4', name: 'Sprint B', durationDays: 7 },
          ],
          reservations: [],
        },
      });
      const replanned = of(rewritten).increments[0];
      check(
        rewritten.status === 200 &&
          replanned.name === 'PI 1 (replanned)' &&
          replanned.sprints.map((s) => s.id).join() === 's-2,s-4' &&
          replanned.reservations.length === 0 &&
          of(rewritten)
            .increments.map((i) => i.id)
            .join() === 'pi-1,pi-2',
        'writing one again replaces it whole, sprints included, and keeps its place',
      );
      const stolen = await call(ed, 'PUT', `${cadence}/increments/pi-2`, {
        increment: {
          name: 'PI 2',
          startDate: '2027-02-01',
          sprints: [{ id: 's-2', name: 'Not mine', durationDays: 10 }],
        },
      });
      check(
        stolen.status === 409 && stolen.reason === 'conflict',
        "a sprint that belongs to another increment is refused (409 'conflict')",
      );
      const unchanged = of(await call(vic, 'GET', cadence));
      check(
        unchanged.seq === 3 && unchanged.increments[1].sprints[0].id === 's-3',
        'and the refused write left nothing behind',
      );

      for (const [what, increment] of [
        ['no name', { startDate: '2027-01-04', sprints: [] }],
        ['a date that is not one', { name: 'X', startDate: '2027-02-30', sprints: [] }],
        [
          'a sprint with no days',
          {
            name: 'X',
            startDate: '2027-01-04',
            sprints: [{ id: 's-9', name: 'S', durationDays: 0 }],
          },
        ],
        [
          'a reservation for a sprint it does not have',
          {
            name: 'X',
            startDate: '2027-01-04',
            sprints: [],
            reservations: [
              { id: 'r-9', name: 'R', unit: 'points', value: 1, sprintId: 's-elsewhere' },
            ],
          },
        ],
      ] as const) {
        const refused = await call(ed, 'PUT', `${cadence}/increments/pi-bad`, { increment });
        check(refused.status === 400, `an increment with ${what} is refused (400)`);
      }
      check(
        (
          await call(ed, 'PUT', `${cadence}/increments/pi-2`, {
            increment: { id: 'pi-3', name: 'X', startDate: '2027-01-04', sprints: [] },
          })
        ).status === 400,
        'so is one whose id is not the one in the address',
      );

      const milestone = await call(ed, 'PUT', `${cadence}/milestones/m-2`, {
        milestone: { name: 'Code freeze', scheduledAt: '2027-01-25', type: 'code-freeze' },
      });
      const createdAt = of(milestone).milestones[1]?.createdAt;
      check(
        milestone.status === 200 &&
          of(milestone)
            .milestones.map((m) => m.id)
            .join() === 'm-1,m-2' &&
          !!createdAt,
        'an editor adds a milestone',
      );
      const renamed = await call(mo, 'PUT', `${cadence}/milestones/m-2`, {
        milestone: { name: 'Freeze', scheduledAt: '2027-01-26' },
      });
      check(
        renamed.status === 200 &&
          of(renamed).milestones[1].name === 'Freeze' &&
          of(renamed).milestones[1].createdAt === createdAt,
        'and writing it again keeps when it was first written',
      );

      const seqNow = of(renamed).seq;
      const started = Date.now();
      const held = call(vic, 'GET', `${cadence}?since=${seqNow}&wait=10`);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await call(ed, 'DELETE', `${cadence}/milestones/m-1`);
      const woken = await held;
      const heldFor = Date.now() - started;
      check(
        woken.status === 200 &&
          of(woken).seq === seqNow + 1 &&
          of(woken)
            .milestones.map((m) => m.id)
            .join() === 'm-2' &&
          heldFor < 5000,
        `a read asked to wait is held until someone changes the cadence, then answered at once (${heldFor} ms)`,
      );
      const quiet = Date.now();
      const timedOut = await call(vic, 'GET', `${cadence}?since=${seqNow + 1}&wait=1`);
      check(
        timedOut.status === 200 && of(timedOut).seq === seqNow + 1 && Date.now() - quiet >= 900,
        'and is answered with the cadence as it stands when the wait runs out',
      );

      const gone = await call(ed, 'DELETE', `${cadence}/increments/pi-1`);
      check(
        gone.status === 200 &&
          of(gone)
            .increments.map((i) => i.id)
            .join() === 'pi-2',
        'an editor removes a program increment, with its sprints',
      );
      const reused = await call(ed, 'PUT', `${cadence}/increments/pi-2`, {
        increment: {
          name: 'PI 2',
          startDate: '2027-02-01',
          sprints: [
            { id: 's-3', name: 'Sprint 1', durationDays: 10 },
            { id: 's-2', name: 'Sprint 2', durationDays: 10 },
          ],
        },
      });
      check(reused.status === 200, 'whose sprint ids are then free to use');
      const twice = await call(ed, 'DELETE', `${cadence}/increments/pi-1`);
      check(
        twice.status === 200 && of(twice).seq === of(reused).seq,
        'removing one that is not there changes nothing, the sequence included',
      );

      check((await call(out, 'GET', cadence)).status === 404, 'to an outsider there is no cadence');
      const other = await call(mo, 'GET', `/workspaces/${B}/plan/cadence`);
      check(
        other.status === 200 && of(other).seq === 0 && of(other).increments.length === 0,
        "another workspace's cadence is its own",
      );
      check(
        (await call(ed, 'GET', `/workspaces/${C}/plan/nothing`)).status === 404 &&
          (await call(ed, 'POST', cadence, {})).status === 405,
        'an address that is not a route, and a method a route does not take, are refused',
      );
    }

    // --- A workspace's official work items ---------------------------------------------------
    {
      console.log('\n  -- official work items --');
      const createdW = await call(admin, 'POST', '/workspaces', { name: 'V2T Items' });
      const W = (createdW.body.workspace as { workspaceId: string }).workspaceId;
      const createdX = await call(admin, 'POST', '/workspaces', { name: 'V2T Items elsewhere' });
      const X = (createdX.body.workspace as { workspaceId: string }).workspaceId;
      for (const workspace of [W, X]) {
        await member(workspace, olive, 'owner');
        await member(workspace, ed, 'editor');
        await member(workspace, vic, 'viewer');
      }
      const plan = `/workspaces/${W}/plan`;
      type Item = {
        number: number;
        title: string;
        status: string;
        sprintId?: string;
        milestoneId?: string;
        origin?: { docId: string; itemKey: string };
        updatedBy: string | null;
        seq: number;
      };
      type Items = {
        seq: number;
        key: string | null;
        types: { id: string; name: string; isEpic: boolean }[];
        items: Item[];
        links: { from: number; to: number; relationship: string }[];
        removed: number[];
      };
      const read = async (query = '') =>
        (await call(vic, 'GET', `${plan}/items${query}`)).body.workItems as Items;

      const empty = await read();
      check(
        empty.seq === 0 && empty.key === null && empty.items.length === 0,
        'a viewer is shown no items and no key before anything is made',
      );

      const DW = 'v2t-items-doc';
      await call(ed, 'POST', `/workspaces/${W}/documents`, { docId: DW, title: 'Planned here' });
      const DX = 'v2t-items-elsewhere';
      await call(ed, 'POST', `/workspaces/${X}/documents`, { docId: DX, title: 'Planned there' });
      await call(ed, 'PUT', `${plan}/cadence/increments/pi-w`, {
        increment: {
          name: 'PI',
          startDate: '2027-01-04',
          sprints: [
            { id: 'sw-1', name: 'Sprint 1', durationDays: 14 },
            { id: 'sw-2', name: 'Sprint 2', durationDays: 14 },
          ],
        },
      });
      await call(ed, 'PUT', `${plan}/cadence/milestones/mw-1`, {
        milestone: { name: 'Release', scheduledAt: '2027-02-01' },
      });
      const promotion = {
        docId: DW,
        types: [{ name: 'Epic', isEpic: true }, { name: 'Ticket' }],
        items: [
          { itemKey: 'item-epic', typeName: 'Epic', title: 'Checkout' },
          { itemKey: 'item-a', typeName: 'Ticket', title: 'Cart', sprintId: 'sw-1' },
          { itemKey: 'item-b', typeName: 'Ticket', title: 'Pay', milestoneId: 'mw-1' },
        ],
        links: [
          { from: 'item-epic', to: 'item-a', relationship: 'parent-of' },
          { from: 'item-a', to: 'item-b', relationship: 'blocks' },
        ],
      };
      const early = await call(ed, 'POST', `${plan}/promotions`, { promotion });
      check(
        early.status === 409 && early.reason === 'no-key',
        'nothing is promoted before the workspace has a key, and the reply says that is why',
      );
      check(
        (await call(ed, 'PUT', `${plan}/key`, { key: 'ENG' })).status === 403,
        'an editor cannot choose the key',
      );
      const keyed = await call(olive, 'PUT', `${plan}/key`, { key: 'eng' });
      check(keyed.status === 200 && keyed.body.key === 'ENG', 'an owner chooses it');
      check(
        (await call(olive, 'PUT', `/workspaces/${X}/plan/key`, { key: 'ENG' })).status === 409 &&
          (await call(olive, 'PUT', `${plan}/key`, { key: 'no' })).status === 200 &&
          (await call(olive, 'PUT', `${plan}/key`, { key: '!' })).status === 400 &&
          (await call(olive, 'PUT', `${plan}/key`, { key: 'ENG' })).status === 200,
        'one another workspace has is refused, as is one that is not a key',
      );
      await call(olive, 'PUT', `/workspaces/${X}/plan/key`, { key: 'OPS' });

      check(
        (await call(ed, 'POST', `${plan}/promotions`, { promotion: { ...promotion, docId: DX } }))
          .status === 404 &&
          (
            await call(ed, 'POST', `${plan}/promotions`, {
              promotion: { ...promotion, docId: 'v2t-no-such-document' },
            })
          ).status === 404,
        'a document of another workspace, or none, cannot be promoted into this one',
      );
      const unknownSprint = await call(ed, 'POST', `${plan}/promotions`, {
        promotion: {
          ...promotion,
          items: [{ itemKey: 'item-a', typeName: 'Ticket', title: 'Cart', sprintId: 'sw-9' }],
          links: [],
        },
      });
      check(
        unknownSprint.status === 409 && (await read()).items.length === 0,
        "an item in a sprint the workspace's cadence does not have is refused, and nothing is minted",
      );

      const promoted = await call(ed, 'POST', `${plan}/promotions`, { promotion });
      const numbers = promoted.body.numbers as Record<string, number>;
      check(
        promoted.status === 200 &&
          promoted.body.minted === 3 &&
          promoted.body.key === 'ENG' &&
          numbers['item-epic'] === 1 &&
          numbers['item-a'] === 2 &&
          numbers['item-b'] === 3,
        "an editor promotes a document's items, and is told the number of each",
      );
      const after = await read();
      check(
        after.items.length === 3 &&
          after.items[1].origin?.docId === DW &&
          after.items[1].sprintId === 'sw-1' &&
          after.links.length === 2 &&
          after.types.map((type) => type.name).join() === 'Epic,Ticket',
        'a viewer then sees them, with their types, links and where each came from',
      );
      const repeated = await call(ed, 'POST', `${plan}/promotions`, { promotion });
      check(
        repeated.status === 200 && repeated.body.minted === 0 && (await read()).seq === after.seq,
        'promoting the same items again mints nothing',
      );

      // What people said about the items.
      {
        type PlanComment = {
          id: string;
          itemId: string;
          number: number;
          parentId: string | null;
          text: string;
          kind?: string;
          status?: string;
          mine: boolean;
          author: { name: string | null };
        };
        type PlanComments = { version: number; items: PlanComment[] | null };
        const said = async (actor: Actor = vic, query = '') =>
          (await call(actor, 'GET', `${plan}/comments${query}`)).body.comments as PlanComments;
        check(
          (await said()).version === 0 && (await said()).items?.length === 0,
          'official items start with nothing said about them',
        );
        const cart = numbers['item-a'];
        // Said in the document before the item was promoted.
        await call(vic, 'POST', `/documents/${DW}/comments`, {
          itemId: 'TICKET-1',
          text: 'From the document',
          kind: 'needs-resolution',
        });
        const before = (await call(vic, 'GET', `/documents/${DW}/comments`)).body.comments as {
          items: { id: string }[];
        };
        await call(ed, 'POST', `/documents/${DW}/comments`, {
          parentId: before.items[0].id,
          text: 'A reply there',
        });
        await call(ed, 'POST', `/documents/${DW}/comments`, { itemId: 'REQ-1', text: 'Stays' });
        const moves = { docId: DW, moves: [{ itemId: 'TICKET-1', number: cart }] };
        check(
          (await call(vic, 'POST', `${plan}/comments/adoptions`, moves)).status === 403,
          "a viewer cannot move a document's comments to the workspace",
        );
        check(
          (
            await call(ed, 'POST', `${plan}/comments/adoptions`, {
              docId: DX,
              moves: [{ itemId: 'TICKET-1', number: cart }],
            })
          ).status === 409 &&
            (await call(ed, 'POST', `/workspaces/${X}/plan/comments/adoptions`, moves)).status >=
              404,
          'nor anyone a discussion from another document, or into another workspace',
        );
        const adopted = await call(ed, 'POST', `${plan}/comments/adoptions`, moves);
        const afterAdoption = await said();
        const left = (await call(vic, 'GET', `/documents/${DW}/comments`)).body.comments as {
          items: { itemId: string }[];
        };
        check(
          adopted.status === 200 &&
            adopted.body.adopted === 2 &&
            afterAdoption.items?.map((c) => c.text).join() === 'From the document,A reply there' &&
            afterAdoption.items?.[0].itemId === `ENG-${cart}` &&
            afterAdoption.items?.[0].number === cart &&
            afterAdoption.items?.[0].kind === 'needs-resolution' &&
            afterAdoption.items?.[0].mine === true &&
            afterAdoption.items?.[1].parentId === afterAdoption.items?.[0].id &&
            left.items.map((c) => c.itemId).join() === 'REQ-1',
          'an editor moves what was said about a promoted item, as it was; the rest stays in the document',
        );
        check(
          (await call(ed, 'POST', `${plan}/comments/adoptions`, moves)).body.adopted === 0 &&
            (await said()).version === afterAdoption.version,
          'moving it again moves nothing',
        );
        const posted = await call(vic, 'POST', `${plan}/comments`, {
          number: cart,
          text: '  A question  ',
          kind: 'needs-resolution',
        });
        const thread = (posted.body.comments as PlanComments).items!.find(
          (c) => c.text === 'A question',
        )!;
        check(
          posted.status === 201 && thread.status === 'open' && thread.mine,
          'a viewer can comment on an official item',
        );
        check(
          (await call(vic, 'POST', `${plan}/comments`, { number: 999, text: 'x' })).status ===
            404 &&
            (await call(vic, 'POST', `${plan}/comments`, { text: 'x' })).status === 400 &&
            (await call(vic, 'POST', `${plan}/comments`, { parentId: 'nope', text: 'x' }))
              .status === 404 &&
            (await call(out, 'GET', `${plan}/comments`)).status === 404,
          'a comment is about an item the workspace has, and is seen only by its members',
        );
        const replied = await call(ed, 'POST', `${plan}/comments`, {
          parentId: thread.id,
          text: 'An answer',
        });
        check(
          replied.status === 201 &&
            (replied.body.comments as PlanComments).items!.some(
              (c) => c.parentId === thread.id && c.number === cart,
            ),
          'and anyone can reply',
        );
        const first = afterAdoption.items![0];
        check(
          (await call(ed, 'PATCH', `${plan}/comments/${thread.id}`, { status: 'resolved' }))
            .status === 200 &&
            (await call(vic, 'PATCH', `${plan}/comments/${thread.id}`, { status: 'open' }))
              .status === 200 &&
            (await call(olive, 'PATCH', `${plan}/comments/${first.id}`, { kind: 'comment' }))
              .status === 200,
          'an editor, or whoever started a thread, resolves and reopens it',
        );
        check(
          (await call(vic, 'DELETE', `${plan}/comments/${thread.id}`)).status === 403,
          'a viewer cannot remove one',
        );
        const mark = (await said()).version;
        const held = call(vic, 'GET', `${plan}/comments?since=${mark}&wait=10`);
        await new Promise((resolve) => setTimeout(resolve, 150));
        const removed = await call(ed, 'DELETE', `${plan}/comments/${thread.id}`);
        const told = (await held).body.comments as PlanComments;
        check(
          removed.status === 200 &&
            told.version !== mark &&
            told.items?.every((c) => c.id !== thread.id && c.parentId !== thread.id) === true,
          'an editor can, with its replies; someone waiting is told',
        );
        check(
          (await said(vic, `?since=${told.version}`)).items === null,
          'and a reader who is up to date is sent nothing',
        );
      }

      const ticket = after.types.find((type) => type.name === 'Ticket')!;

      const made = await call(ed, 'POST', `${plan}/items`, {
        item: { typeId: ticket.id, title: 'A bug', sprintId: 'sw-2' },
      });
      check(
        made.status === 201 &&
          (made.body.item as Item).number === 4 &&
          (made.body.item as Item).origin === undefined,
        'an editor makes an item in the workspace, with no document behind it',
      );
      check(
        (
          await call(ed, 'POST', `${plan}/items`, {
            item: { typeId: ticket.id, title: 'x', sprintId: 'sw-9' },
          })
        ).status === 409 &&
          (await call(ed, 'POST', `${plan}/items`, { item: { typeId: 'type-none', title: 'x' } }))
            .status === 400 &&
          (await call(ed, 'POST', `${plan}/items`, { item: { typeId: ticket.id } })).status === 400,
        'a sprint or a type the workspace does not have, or no title, is refused',
      );

      // Someone mentioned in a comment on an official item is told, whether
      // or not the item has a document.
      {
        type PlanNotice = {
          place: string;
          docId: string | null;
          docTitle: string;
          workspaceId: string;
          workspaceName: string;
          itemId: string;
          commentId: string;
          from: { name: string | null };
        };
        const told = async (actor: Actor) =>
          (
            (await call(actor, 'GET', '/me/notifications')).body.notifications as {
              items: PlanNotice[];
            }
          ).items.filter((notice) => notice.workspaceId === W);
        const mentionable = (await call(vic, 'GET', `${plan}/people`)).body.people as {
          userId: string;
        }[];
        check(
          mentionable.some((person) => person.userId === ed.userId),
          'the people of the workspace can be mentioned',
        );
        const before = (await told(ed)).length;
        const onBug = await call(vic, 'POST', `${plan}/comments`, {
          number: 4,
          text: '@Ed can you look at this bug?',
          mentions: [ed.userId],
        });
        const bugComment = (
          onBug.body.comments as { items: { id: string; number: number; text: string }[] }
        ).items.find((c) => c.number === 4)!;
        const afterBug = await told(ed);
        const bugNotice = afterBug.find((notice) => notice.commentId === bugComment.id);
        check(
          onBug.status === 201 &&
            afterBug.length === before + 1 &&
            bugNotice?.place === 'plan' &&
            bugNotice.docId === null &&
            bugNotice.docTitle === 'Workspace plan' &&
            bugNotice.workspaceName === 'V2T Items' &&
            bugNotice.itemId === 'ENG-4' &&
            bugNotice.from.name === 'Vic',
          "a mention on an item with no document is told, and leads to the workspace's plan",
        );
        const onCart = await call(vic, 'POST', `${plan}/comments`, {
          number: numbers['item-a'],
          text: '@Ed and this one',
          mentions: [ed.userId],
        });
        const cartComment = (
          onCart.body.comments as { items: { id: string; text: string }[] }
        ).items.find((c) => c.text === '@Ed and this one')!;
        const cartNotice = (await told(ed)).find((notice) => notice.commentId === cartComment.id);
        check(
          cartNotice?.place === 'document' &&
            cartNotice.docId === DW &&
            cartNotice.itemId === `ENG-${numbers['item-a']}`,
          'one on an item that came from a document leads to that document',
        );
        check(
          (await told(vic)).length === 0 && (await told(olive)).length === 0,
          'and nobody else is told',
        );
        await call(ed, 'DELETE', `${plan}/comments/${bugComment.id}`);
        await call(ed, 'DELETE', `${plan}/comments/${cartComment.id}`);
        check((await told(ed)).length === before, 'a notification goes when its comment does');
        // Someone taken out of the workspace is no longer shown what was said there.
        const again = await call(vic, 'POST', `${plan}/comments`, {
          number: 4,
          text: '@Ed once more',
          mentions: [ed.userId],
        });
        const againId = (
          again.body.comments as { items: { id: string; text: string }[] }
        ).items.find((c) => c.text === '@Ed once more')!.id;
        await call(olive, 'DELETE', `/workspaces/${W}/members/${ed.userId}`);
        const hidden = (await told(ed)).length === 0;
        await member(W, ed, 'editor');
        check(
          hidden && (await told(ed)).some((notice) => notice.commentId === againId),
          'and is shown only to someone who may still see the plan',
        );
        await call(ed, 'DELETE', `${plan}/comments/${againId}`);
      }

      const patched = await call(ed, 'PATCH', `${plan}/items/2`, {
        changes: { status: 'in-progress', sprintId: 'sw-2' },
      });
      check(
        patched.status === 200 &&
          (patched.body.item as Item).status === 'in-progress' &&
          (patched.body.item as Item).sprintId === 'sw-2' &&
          (patched.body.item as Item).title === 'Cart' &&
          (patched.body.item as Item).updatedBy === ed.userId,
        'an editor changes fields of an item, and the rest are left',
      );
      check(
        (await call(vic, 'PATCH', `${plan}/items/2`, { changes: { title: 'x' } })).status === 403 &&
          (await call(ed, 'PATCH', `${plan}/items/2`, { changes: { number: 9 } })).status === 400 &&
          (await call(ed, 'PATCH', `${plan}/items/2`, { changes: { sprintId: 'sw-9' } })).status ===
            409 &&
          (await call(ed, 'PATCH', `${plan}/items/99`, { changes: { title: 'x' } })).status ===
            404 &&
          (await call(ed, 'PATCH', `${plan}/items/abc`, { changes: { title: 'x' } })).status ===
            400,
        'a viewer, an unknown field, an unknown sprint, and an item that is not there are refused',
      );
      const history = (await call(vic, 'GET', `${plan}/items/2/history`)).body.history as {
        field: string;
        userId: string | null;
        from?: unknown;
        to?: unknown;
      }[];
      check(
        history.map((change) => change.field).join() === 'created,status,sprintId' &&
          history[1].from === 'todo' &&
          history[1].to === 'in-progress' &&
          history[1].userId === ed.userId,
        'a viewer reads the history of an item: who changed what, from what, to what',
      );
      const canceled = await call(ed, 'PATCH', `${plan}/items/4`, {
        changes: { status: 'canceled' },
      });
      check(
        canceled.status === 200 && (canceled.body.item as Item).status === 'canceled',
        'an item is canceled by setting its status',
      );

      check(
        (await call(ed, 'PUT', `${plan}/links/blocks/3/2`)).status === 400 &&
          (await call(ed, 'PUT', `${plan}/links/parent-of/1/3`)).status === 200 &&
          (await call(ed, 'PUT', `${plan}/links/likes/1/3`)).status === 400 &&
          (await call(ed, 'PUT', `${plan}/links/blocks/1/99`)).status === 404,
        'an editor links items; a circular dependency, an unknown relationship and a missing item are refused',
      );
      check(
        (await call(ed, 'DELETE', `${plan}/links/parent-of/1/3`)).status === 200 &&
          (await read()).links.length === 2,
        'and unlinks them',
      );

      // Reading what changed, and being told when something does.
      const mark = (await read()).seq;
      const started = Date.now();
      const held = call(vic, 'GET', `${plan}/items?since=${mark}&wait=10`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await call(ed, 'PATCH', `${plan}/items/3`, { changes: { title: 'Pay, by card' } });
      const told = (await held).body.workItems as Items;
      check(
        Date.now() - started < 5000 &&
          told.items.length === 1 &&
          told.items[0].title === 'Pay, by card' &&
          told.seq === mark + 1,
        'a read asked to wait is answered when an item changes, with only what changed',
      );

      // The cadence loses a sprint and a milestone.
      await call(ed, 'PUT', `${plan}/cadence/increments/pi-w`, {
        increment: {
          name: 'PI',
          startDate: '2027-01-04',
          sprints: [{ id: 'sw-1', name: 'Sprint 1', durationDays: 14 }],
        },
      });
      await call(ed, 'DELETE', `${plan}/cadence/milestones/mw-1`);
      const released = await read();
      check(
        released.items.find((item) => item.number === 2)!.sprintId === undefined &&
          released.items.find((item) => item.number === 3)!.milestoneId === undefined,
        'when the cadence loses a sprint or a milestone, the items that named it are released',
      );

      // A promoted document stays in its workspace.
      const moved = await call(olive, 'PATCH', `/documents/${DW}`, { workspaceId: X });
      check(
        moved.status === 409 && moved.reason === 'promoted',
        'a promoted document cannot be moved to another workspace',
      );
      const free = await call(olive, 'PATCH', `/documents/${DX}`, { workspaceId: W });
      check(free.status === 200, 'one that has not been promoted still can');

      // Removing.
      check(
        (await call(ed, 'DELETE', `${plan}/items/3`)).status === 403 &&
          (await call(olive, 'DELETE', `${plan}/items/3`)).status === 409 &&
          (await call(olive, 'DELETE', `${plan}/items/4`)).status === 409,
        'an item is not removed by an editor, nor while its document exists, nor if it never had one',
      );
      await call(ed, 'DELETE', `${plan}/links/blocks/2/3`);
      await call(olive, 'DELETE', `/documents/${DW}`);
      check(
        (await call(olive, 'DELETE', `${plan}/items/3`)).status === 409,
        'nor while its document is only in the trash',
      );
      await call(admin, 'POST', `/documents/${DW}/purge`);
      const gone = await call(olive, 'DELETE', `${plan}/items/3`);
      const afterRemoval = await read(`?since=${released.seq}`);
      check(
        gone.status === 200 &&
          afterRemoval.removed.join() === '3' &&
          (await call(vic, 'GET', `${plan}/items/3`)).status === 404,
        'once the document is gone for good an owner removes it, and readers are told its number',
      );
      check(
        (await call(olive, 'DELETE', `${plan}/items/2`)).status === 409,
        'but not one that another item still links to',
      );

      check(
        (await call(out, 'GET', `${plan}/items`)).status === 404 &&
          ((await call(vic, 'GET', `/workspaces/${X}/plan/items`)).body.workItems as Items).items
            .length === 0,
        "to an outsider there are no items, and another workspace's are its own",
      );
      check(
        (await call(ed, 'DELETE', `${plan}/items`)).status === 405 &&
          (await call(ed, 'GET', `${plan}/promotions`)).status === 405,
        'a method a route does not take is refused',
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

      await call(admin, 'POST', `/workspaces/${C}/archive`);
      check(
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
