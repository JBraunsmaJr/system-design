/**
 * A workspace's connection to GitLab, against a GitLab that is not one
 * (lib/fakeGitlab.ts):
 *
 *  - the token is an owner's to set, is tried first, is kept encrypted and
 *    is never sent back;
 *  - what is asked about is what the workspace's own tickets link to, with
 *    that workspace's token and no other;
 *  - the token goes to the store's GitLab and nowhere else;
 *  - only states and counts come back;
 *  - owners are told before the token runs out, once for each warning, and
 *    no longer once it is replaced;
 *  - GitLab being slow, down or refusing the token is said, and waited for
 *    only so long;
 *  - a certificate the store does not trust is said to be that, and trusting
 *    it with NODE_EXTRA_CA_CERTS, as the guide says, is enough.
 *
 * Not checked here: a real GitLab. The shapes are the ones it documents.
 *
 * Run with: npx tsx scripts/verify-store-gitlab.ts
 */
import type { AddressInfo } from 'net';
import { spawn } from 'child_process';
import { createServer } from 'http';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as Y from 'yjs';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore.ts';
import { createDocumentService } from '../store/src/documentService.ts';
import { createHttpService, type StoreBackend } from '../store/src/httpService.ts';
import { createMemoryUserDirectory } from '../store/src/userDirectory.ts';
import { createSessionStore, SESSION_COOKIE } from '../store/src/auth/sessions.ts';
import type { Provider } from '../store/src/auth/providers.ts';
import { createMemoryWorkspaceStore } from '../store/src/workspaces.ts';
import { createMemoryDocumentCatalog, workspaceGitlabLogId } from '../store/src/documentCatalog.ts';
import { createGitlabClient } from '../store/src/gitlab.ts';
import { createSecretBox } from '../store/src/secrets.ts';
import { createV2Api } from '../store/src/v2/api.ts';
import { forgetMergeRequests } from '../store/src/v2/gitlabRoutes.ts';
import { warningDue } from '../store/src/v2/gitlabToken.ts';
import { startFakeGitlab } from './lib/fakeGitlab.ts';
import { selfSignedCertificate } from './lib/testCertificate.ts';

// NODE_EXTRA_CA_CERTS is read as Node starts, so trying it takes another
// process: this file again, told what to ask.
if (process.argv[2] === 'ask') {
  const { outcome, certificate } = await createGitlabClient({
    url: process.argv[3],
    log: () => {},
  }).checkToken('glpat-payments');
  console.log(certificate?.code ?? outcome);
  process.exit(0);
}

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

type Json = Record<string, unknown>;
interface Answer {
  url: string;
  problem?: string;
  status: {
    state: string;
    draft: boolean;
    pipeline: string | null;
    conflicts: boolean;
    unresolvedThreads: number;
    changesRequestedBy: string[];
    approvalsLeft: number | null;
  } | null;
}
const ISSUER = 'https://gitlab-suite.test';
const KEY = 'gitlab-suite-key-0123456789abcdef0123';
const TIMEOUT_MS = 400;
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

console.log('=== Encryption ===');
{
  const box = createSecretBox(KEY);
  const sealed = box.seal('glpat-abc', 'ws-1');
  check(!sealed.includes('glpat-abc') && box.open(sealed, 'ws-1') === 'glpat-abc', 'opens again');
  check(box.seal('glpat-abc', 'ws-1') !== sealed, 'the same secret is never sealed the same twice');
  check(box.open(sealed, 'ws-2') === null, 'not for another workspace');
  check(createSecretBox(`${KEY}x`).open(sealed, 'ws-1') === null, 'not with another key');
  const last = sealed.slice(-6, -5) === 'A' ? 'B' : 'A';
  check(
    box.open(`${sealed.slice(0, -6)}${last}${sealed.slice(-5)}`, 'ws-1') === null &&
      box.open('v1.a.b.c', 'ws-1') === null,
    'not once changed',
  );
}

const gitlab = await startFakeGitlab();
// Somewhere a token must never reach.
const strayTokens: string[] = [];
const elsewhere = createServer((request, response) => {
  strayTokens.push(String(request.headers['private-token'] ?? ''));
  response.end('{}');
});
await new Promise<void>((done) => elsewhere.listen(0, '127.0.0.1', done));
const elsewhereUrl = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;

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
const sessions = createSessionStore();

async function startStore(
  secretsKey: string | null,
  gitlabUrl = gitlab.url,
  log: (message: string) => void = () => {},
) {
  let origin = '';
  const server = createHttpService({
    directory,
    sessions,
    providers: [noProvider],
    publicUrl: () => origin,
    allowedOrigins: [],
    v2: createV2Api({
      workspaces,
      catalog,
      documents,
      directory,
      isAdmin: ({ groups }) => groups.includes('admin'),
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [],
      gitlab: secretsKey
        ? {
            client: createGitlabClient({
              url: gitlabUrl,
              timeoutMs: TIMEOUT_MS,
              concurrency: 4,
              log,
            }),
            secrets: createSecretBox(secretsKey),
          }
        : null,
    }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, stop: () => new Promise<void>((done) => server.close(() => done())) };
}

const store = await startStore(KEY);
interface Actor {
  userId: string;
  cookie: string;
}
async function signIn(name: string, groups: string[] = []): Promise<Actor> {
  const user = await directory.upsertUser({ issuer: ISSUER, subject: name, displayName: name });
  const session = await sessions.create({
    issuer: ISSUER,
    subject: name,
    displayName: name,
    groups,
  });
  await sessions.setUserId(session.id, user.userId);
  return { userId: user.userId, cookie: `${SESSION_COOKIE}=${session.id}` };
}
async function call(
  who: Actor,
  method: string,
  path: string,
  body?: unknown,
  at = store.origin,
): Promise<{ status: number; body: Json; text: string }> {
  const response = await fetch(`${at}/v2${path}`, {
    method,
    headers: {
      cookie: who.cookie,
      origin: at,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Json) : {}, text };
}

try {
  const owner = await signIn('olive', ['admin']);
  const editor = await signIn('ed');
  const viewer = await signIn('vic');
  const outsider = await signIn('oz');
  const makeWorkspace = async (name: string) => {
    const made = await call(owner, 'POST', '/workspaces', { name });
    const { workspaceId } = made.body.workspace as { workspaceId: string };
    await call(owner, 'PUT', `/workspaces/${workspaceId}/members/${editor.userId}`, {
      role: 'editor',
    });
    await call(owner, 'PUT', `/workspaces/${workspaceId}/members/${viewer.userId}`, {
      role: 'viewer',
    });
    return workspaceId;
  };
  const A = await makeWorkspace('Payments');
  const B = await makeWorkspace('Search');
  const at = (workspaceId: string, rest = '') => `/workspaces/${workspaceId}/gitlab${rest}`;
  const mr = (project: string, iid: number) => `${gitlab.url}/${project}/-/merge_requests/${iid}`;
  const link = async (workspaceId: string, tickets: Record<string, string[]>) => {
    const doc = new Y.Doc();
    const items = doc.getMap<Y.Map<unknown>>('items');
    for (const [id, urls] of Object.entries(tickets)) {
      const item = new Y.Map<unknown>();
      items.set(id, item);
      item.set('id', id);
      item.set(
        'links',
        urls.map((url, index) => ({ id: `l-${index}`, url })),
      );
    }
    await call(editor, 'POST', `/workspaces/${workspaceId}/work/updates`, {
      bytes: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64'),
    });
  };
  const ask = async (who: Actor, workspaceId: string, itemIds: string[], fresh = false) => {
    const reply = await call(who, 'POST', at(workspaceId, '/merge-requests'), { itemIds, fresh });
    return {
      ...reply,
      problem: reply.body.problem as string | null,
      answers: (reply.body.mergeRequests ?? []) as Answer[],
    };
  };

  console.log('\n=== The token ===');
  gitlab.tokens.set('glpat-payments', {
    scopes: ['read_api'],
    projects: ['platform/payments', 'platform/new-name'],
    expiresAt: '2030-01-31',
  });
  gitlab.tokens.set('glpat-search', { scopes: ['api'], projects: ['platform/search'] });
  gitlab.tokens.set('glpat-narrow', { scopes: ['read_user'], projects: ['platform/search'] });
  const before = await call(owner, 'GET', at(A));
  check(
    (before.body.gitlab as Json).url === gitlab.url && !(before.body.gitlab as Json).connected,
    'a workspace starts without one',
  );
  const refusedTo = await Promise.all([
    call(editor, 'PUT', at(A, '/token'), { token: 'glpat-payments' }),
    call(viewer, 'POST', at(A, '/test')),
    call(editor, 'DELETE', at(A, '/token')),
    call(outsider, 'GET', at(A)),
  ]);
  check(
    refusedTo.map((reply) => reply.status).join() === '403,403,403,404',
    "it is an owner's to set, try and remove, and the workspace's to know about",
  );
  const wrong = await call(owner, 'PUT', at(A, '/token'), { token: 'glpat-wrong' });
  check(
    wrong.status === 400 && /refused this token/.test(String(wrong.body.message ?? wrong.text)),
    'one GitLab refuses is not saved, and that is said',
  );
  const narrow = await call(owner, 'PUT', at(A, '/token'), { token: 'glpat-narrow' });
  check(
    narrow.status === 400 && /read_api/.test(narrow.text),
    'one without the scope is told which it needs',
  );
  check(
    (await call(owner, 'PUT', at(A, '/token'), { token: 'two\nlines' })).status === 400,
    'and something that is not a token is not sent to GitLab',
  );
  const saved = await call(owner, 'PUT', at(A, '/token'), { token: ' glpat-payments ' });
  const known = (saved.body.gitlab as { token: Json }).token;
  check(
    saved.status === 200 && known.expiresAt === '2030-01-31' && known.canWrite === false,
    'one GitLab accepts is saved, with when it expires',
  );
  const seenByAll = [
    saved,
    await call(owner, 'GET', at(A)),
    await call(viewer, 'GET', at(A)),
    await call(owner, 'POST', at(A, '/test')),
  ];
  check(
    seenByAll.every((reply) => reply.status === 200 && !reply.text.includes('glpat-')),
    'it is never sent back, to an owner either',
  );
  check(
    (seenByAll[2].body.gitlab as Json).token === null &&
      (seenByAll[2].body.gitlab as Json).connected === true,
    'someone who is not an owner knows only that it is there',
  );
  const kept = async (workspaceId: string) =>
    (await documents.read(workspaceGitlabLogId(workspaceId))).blobs.map((blob) =>
      Buffer.from(blob.bytes).toString('utf8'),
    );
  check(!(await kept(A)).join().includes('glpat-'), 'the store keeps it encrypted');
  const second = await call(owner, 'PUT', at(B, '/token'), { token: 'glpat-search' });
  check(
    (second.body.gitlab as { token: Json }).token.canWrite === true,
    'one that can change things is pointed out',
  );

  console.log('\n=== What merge requests are waiting for ===');
  gitlab.requests.set('platform/payments!1', {
    pipeline: 'failed',
    conflicts: true,
    mergeStatus: 'conflict',
    threads: [false, true, false],
    approvalsLeft: 1,
    changesRequestedBy: ['Sam Okafor'],
  });
  gitlab.requests.set('platform/payments!2', { threads: Array<boolean>(250).fill(false) });
  gitlab.requests.set('platform/payments!3', { state: 'merged', threads: [false] });
  gitlab.requests.set('platform/new-name!4', { draft: true });
  gitlab.requests.set('platform/search!9', { threads: [false] });
  gitlab.moved.set('platform/old-name', `${gitlab.url}/api/v4/projects/platform%2Fnew-name`);
  gitlab.moved.set('platform/stolen', `${elsewhereUrl}/api/v4/projects/1`);
  await link(A, {
    'PAY-1': [mr('platform/payments', 1), `${elsewhereUrl}/platform/payments/-/merge_requests/1`],
    'PAY-2': [mr('platform/payments', 2)],
    'PAY-3': [mr('platform/payments', 3), 'https://example.com/design'],
    'PAY-4': [mr('platform/old-name', 4)],
    'PAY-5': [mr('platform/search', 9)],
    'PAY-6': [mr('platform/stolen', 1)],
  });
  const first = await ask(viewer, A, ['PAY-1']);
  const status = first.answers[0]?.status;
  check(
    status?.state === 'opened' &&
      status.pipeline === 'failed' &&
      status.conflicts &&
      status.unresolvedThreads === 2 &&
      status.approvalsLeft === 1 &&
      status.changesRequestedBy.join() === 'Sam Okafor',
    'pipeline, conflicts, unresolved threads, approvals and who asked for changes',
  );
  check(!first.text.includes('SECRET'), 'and no title, description or thread text');
  check(
    first.answers.length === 1 && strayTokens.length === 0,
    'a link to another host is left out, and nothing is sent there',
  );
  const rest = await ask(viewer, A, ['PAY-2', 'PAY-3', 'PAY-4', 'PAY-5']);
  const of = (url: string) => rest.answers.find((answer) => answer.url === url);
  check(
    of(mr('platform/payments', 2))?.status?.unresolvedThreads === 250,
    'threads are counted past the first page',
  );
  check(of(mr('platform/payments', 3))?.status?.state === 'merged', 'one that is merged says so');
  check(
    of(mr('platform/old-name', 4))?.status?.draft === true,
    'a project that was renamed is followed to its new name',
  );
  check(
    of(mr('platform/search', 9))?.problem === 'not-found',
    "one this workspace's token cannot see is said to be, though another workspace's could",
  );
  await ask(viewer, A, ['PAY-6']);
  check(strayTokens.length === 0, 'a redirect to another host is not followed with the token');

  console.log('\n=== Only its own tickets, only its own token ===');
  await link(B, { 'SEA-1': [mr('platform/search', 9)] });
  gitlab.seen.length = 0;
  const other = await ask(viewer, B, ['SEA-1', 'PAY-1']);
  check(
    other.answers.length === 1 && other.answers[0].status?.unresolvedThreads === 1,
    "another workspace's ticket is not asked about",
  );
  check(
    gitlab.seen.length > 0 && gitlab.seen.every(({ token }) => token === 'glpat-search'),
    'and each workspace asks with its own token',
  );
  check((await ask(outsider, A, ['PAY-1'])).status === 404, 'nobody outside it can ask');

  console.log('\n=== Asking again ===');
  gitlab.seen.length = 0;
  await ask(editor, A, ['PAY-1']);
  check(gitlab.seen.length === 0, 'an answer from a moment ago is given again');
  forgetMergeRequests();
  gitlab.state.most = 0;
  gitlab.state.delayMs = 15;
  const many = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => {
      gitlab.requests.set(`platform/payments!${100 + index}`, {});
      return [`MANY-${index}`, [mr('platform/payments', 100 + index)]];
    }),
  );
  await link(A, many);
  const lots = await ask(viewer, A, Object.keys(many), true);
  check(
    lots.answers.length === 20 && lots.answers.every((answer) => answer.status),
    'twenty at once are all answered',
  );
  check(
    gitlab.state.most <= 4,
    `GitLab is never asked more at once than set (${gitlab.state.most})`,
  );
  gitlab.state.delayMs = 0;

  console.log('\n=== When GitLab cannot answer ===');
  forgetMergeRequests();
  gitlab.state.hang = true;
  const began = Date.now();
  const hung = await ask(viewer, A, Object.keys(many));
  check(
    hung.status === 200 && /didn't answer/.test(hung.problem ?? ''),
    'one that never answers is said to have not answered',
  );
  check(
    Date.now() - began < TIMEOUT_MS * 4,
    `and is not waited for once per merge request (${Date.now() - began} ms)`,
  );
  gitlab.state.hang = false;
  gitlab.state.status = 502;
  check(/didn't answer/.test((await ask(viewer, A, ['PAY-1'])).problem ?? ''), 'nor is an error');
  const unsure = await call(owner, 'PUT', at(A, '/token'), { token: 'glpat-payments' });
  check(
    unsure.status === 200 && (unsure.body.check as Json).ok === false,
    'a token pasted while it is down is saved, and said to be untried',
  );
  gitlab.state.status = 0;
  check(
    (await ask(viewer, A, ['PAY-1'])).answers[0]?.status?.state === 'opened',
    'what failed is asked about again, not remembered',
  );
  gitlab.tokens.delete('glpat-payments');
  forgetMergeRequests();
  const expired = await ask(viewer, A, ['PAY-1']);
  check(
    /refused the workspace's token/.test(expired.problem ?? '') && expired.answers.length === 0,
    'a token that has expired has a message of its own',
  );

  console.log('\n=== Before a token runs out ===');
  {
    interface Notice {
      id: string;
      kind: string;
      workspaceId: string;
      workspaceName: string;
      expiresAt?: string;
      read: boolean;
    }
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const second = await signIn('una');
    const viaGroup = await signIn('gus', ['payments-leads']);
    const C = await makeWorkspace('Ledger');
    await call(owner, 'PUT', `/workspaces/${C}/members/${second.userId}`, { role: 'owner' });
    await call(owner, 'PUT', `/workspaces/${C}/groups`, { group: 'payments-leads', role: 'owner' });
    const warnings = async (who: Actor, origin?: string) =>
      (
        (await call(who, 'GET', '/me/notifications', undefined, origin)).body.notifications as {
          items: Notice[];
        }
      ).items.filter((notice) => notice.kind === 'gitlab-token' && notice.workspaceId === C);
    const save = async (name: string, days: number) => {
      gitlab.tokens.set(name, {
        scopes: ['read_api'],
        projects: ['platform/payments'],
        expiresAt: inDays(days),
      });
      await call(owner, 'PUT', at(C, '/token'), { token: name });
    };
    await save('glpat-long', 60);
    check((await warnings(second)).length === 0, 'nobody is told about one with weeks left');
    await save('glpat-soon', 10);
    const [warned] = await warnings(second);
    check(
      warned?.expiresAt === inDays(10) && warned.workspaceName === 'Ledger' && !warned.read,
      'with ten days left an owner is told, and when it ends',
    );
    check(
      (await warnings(owner)).length === 1 && (await warnings(viaGroup)).length === 1,
      'every owner is, one through a group too',
    );
    check(
      (await warnings(editor)).length === 0 && (await warnings(viewer)).length === 0,
      'and nobody else',
    );
    await call(second, 'PATCH', `/me/notifications/${encodeURIComponent(warned.id)}`, {
      read: true,
    });
    const again = await warnings(second);
    check(again.length === 1 && again[0].read, 'once: read, it stays read');
    await call(second, 'DELETE', `/me/notifications/${encodeURIComponent(warned.id)}`);
    check((await warnings(second)).length === 0, 'and dismissed, it does not come back');
    await save('glpat-new', 60);
    check((await warnings(owner)).length === 0, 'replacing the token takes the warning away');
    await save('glpat-over', -1);
    check((await warnings(second)).length === 1, 'one that has run out is said to have');
    await call(owner, 'DELETE', at(C, '/token'));
    check((await warnings(second)).length === 0, 'and nothing once there is no token');

    const day = (days: number) => Date.parse('2027-03-20') - days * 86_400_000;
    check(
      [20, 14, 9, 3, 1, 0, -30].map((days) => warningDue('2027-03-20', day(days))).join() ===
        ',14,14,3,3,0,0' && warningDue(null) === null,
      'two weeks before, three days before, and when it has: never where GitLab gives no day',
    );
  }

  console.log('\n=== Another key, or no GitLab ===');
  const rekeyed = await startStore('another-key-0123456789abcdef0123456789');
  const closedTo = await call(
    viewer,
    'POST',
    at(A, '/merge-requests'),
    { itemIds: ['PAY-1'] },
    rekeyed.origin,
  );
  check(
    /key changed/.test(String(closedTo.body.problem)),
    "with the server's key changed, it says so",
  );
  await rekeyed.stop();
  const without = await startStore(null);
  const none = await call(viewer, 'GET', at(A), undefined, without.origin);
  check(
    (none.body.gitlab as Json).url === null && (none.body.gitlab as Json).connected === false,
    'a store without a GitLab has nothing to connect to',
  );
  const noneSet = await call(owner, 'PUT', at(A, '/token'), { token: 'x' }, without.origin);
  check(
    noneSet.status === 409 && /GITLAB_URL/.test(noneSet.text),
    'and says what would change that',
  );
  await without.stop();

  console.log('\n=== A certificate the store does not trust ===');
  {
    const own = selfSignedCertificate('127.0.0.1');
    const lapsed = selfSignedCertificate('127.0.0.1', new Date(Date.now() - 86_400_000));
    const misnamed = selfSignedCertificate('gitlab.example.test');
    const secure = await Promise.all([own, lapsed, misnamed].map((pair) => startFakeGitlab(pair)));
    for (const each of secure)
      each.tokens.set('glpat-payments', { scopes: ['read_api'], projects: ['a/b'] });
    const logged: string[] = [];
    const wary = await startStore(KEY, secure[0].url, (message) => logged.push(message));
    const folder = mkdtempSync(join(tmpdir(), 'gitlab-ca-'));
    const bundle = join(folder, 'ca.crt');
    writeFileSync(bundle, [own, lapsed, misnamed].map(({ cert }) => cert).join(''));
    const asked = (url: string, trusts: boolean) =>
      new Promise<string>((done) => {
        const { NODE_EXTRA_CA_CERTS: _, ...env } = process.env;
        const child = spawn(
          process.execPath,
          [...process.execArgv, fileURLToPath(import.meta.url), 'ask', url],
          { env: trusts ? { ...env, NODE_EXTRA_CA_CERTS: bundle } : env },
        );
        let out = '';
        child.stdout.on('data', (data) => (out += data));
        child.on('close', () => done(out.trim()));
      });
    try {
      const put = await call(
        owner,
        'PUT',
        at(A, '/token'),
        { token: 'glpat-payments' },
        wary.origin,
      );
      const said = String((put.body.check as Json | undefined)?.message);
      check(
        put.status === 200 &&
          /doesn't trust GitLab's certificate \(DEPTH_ZERO_SELF_SIGNED_CERT\)/.test(said) &&
          /NODE_EXTRA_CA_CERTS/.test(said),
        'the owner is told it is the certificate, and what fixes it',
      );
      const mr1 = `${secure[0].url}/a/b/-/merge_requests/1`;
      await link(A, { 'TLS-1': [mr1], 'TLS-2': [`${mr1}2`] });
      const during = await call(
        viewer,
        'POST',
        at(A, '/merge-requests'),
        { itemIds: ['TLS-1', 'TLS-2'] },
        wary.origin,
      );
      check(
        /doesn't trust GitLab's certificate/.test(String(during.body.problem)),
        'and so is whoever opens a scrum',
      );
      check(secure[0].seen.length === 0, 'the token was not sent');
      check(
        logged.length === 1 &&
          logged[0].includes(secure[0].url) &&
          logged[0].includes('DEPTH_ZERO_SELF_SIGNED_CERT') &&
          !logged[0].includes('glpat-') &&
          !logged[0].includes('a/b'),
        `the store's log has it once, without the token or the project (${logged.join(' | ')})`,
      );
      const [untrusted, trusted, expiredOne, otherName] = await Promise.all([
        asked(secure[0].url, false),
        asked(secure[0].url, true),
        asked(secure[1].url, true),
        asked(secure[2].url, true),
      ]);
      check(
        untrusted === 'DEPTH_ZERO_SELF_SIGNED_CERT' && trusted === 'accepted',
        `NODE_EXTRA_CA_CERTS, with several in one file, is all it takes (${untrusted}, then ${trusted})`,
      );
      check(
        expiredOne === 'CERT_HAS_EXPIRED' && otherName === 'ERR_TLS_CERT_ALTNAME_INVALID',
        `trusted but expired, or for another name, are told apart (${expiredOne}, ${otherName})`,
      );
    } finally {
      await wary.stop();
      await Promise.all(secure.map((each) => each.stop()));
      rmSync(folder, { recursive: true, force: true });
    }
  }

  console.log('\n=== Removing it ===');
  const removed = await call(owner, 'DELETE', at(A, '/token'));
  check((removed.body.gitlab as Json).connected === false, 'an owner can remove it');
  const left = await kept(A);
  check(
    left.length === 1 && !left[0].includes('sealed'),
    'and then the store holds no copy of it, encrypted or not',
  );
  check(
    /isn't connected/.test((await ask(viewer, A, ['PAY-1'])).problem ?? ''),
    'after which there is nothing to ask with',
  );
} finally {
  await store.stop();
  await gitlab.stop();
  await new Promise<void>((done) => elsewhere.close(() => done()));
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll GitLab checks passed.');
