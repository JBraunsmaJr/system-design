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
import { createHmac } from 'crypto';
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
import {
  createMemoryDocumentCatalog,
  workspaceGitlabLogId,
  workspaceWorkIdsLogId,
} from '../store/src/documentCatalog.ts';
import { createGitlabClient } from '../store/src/gitlab.ts';
import { createSecretBox } from '../store/src/secrets.ts';
import { createV2Api } from '../store/src/v2/api.ts';
import { idsInTitle, stageOf } from '../store/src/v2/gitlabRules.ts';
import { isFromGitlab, whatHappened } from '../store/src/v2/gitlabWebhook.ts';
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
const SETTLE_MS = 40;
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
            settleMs: SETTLE_MS,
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
      item.set('typeId', 'ticket');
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

  /** Pasting a token again forgets what GitLab said. */
  const forget = () => call(owner, 'PUT', at(A, '/token'), { token: 'glpat-payments' });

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
  await forget();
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
  await forget();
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
  await forget();
  gitlab.tokens.delete('glpat-payments');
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

  console.log('\n=== What a title and a state mean ===');
  const titles: [string, string][] = [
    ['#AR-12 | Retry on timeout', 'AR-12'],
    ['AR-12: Retry', 'AR-12'],
    ['Draft: #AR-12 | Retry', 'AR-12'],
    ['[Draft] [ar-12] Retry', 'AR-12'],
    ['#AR-12 #AR-13 | Both', 'AR-12,AR-13'],
    ['AR-12, AR-13 & AR-12 again', 'AR-12,AR-13'],
    ['AR-12', 'AR-12'],
    ['Undo what AR-12 did', ''],
    ['AR-12-retry', ''],
    ['AR-12x | Retry', ''],
    ['#12 | Retry', ''],
    ['', ''],
  ];
  const misread = titles.filter(([title, ids]) => idsInTitle(title).join() !== ids);
  check(
    misread.length === 0,
    `a title names the tickets it begins with${misread.length ? `: ${JSON.stringify(misread)}` : ''}`,
  );
  {
    const one = (state: 'opened' | 'merged' | 'closed' | null, draft = false) => ({
      url: `${state}-${draft}`,
      answer: {
        url: '',
        status: state && {
          state,
          draft,
          pipeline: null,
          conflicts: false,
          mergeable: false,
          unresolvedThreads: 0,
          changesRequestedBy: [],
          approvalsLeft: null,
        },
      },
    });
    const draft = one('opened', true);
    const open = one('opened');
    const [merged, closed, unknown] = [one('merged'), one('closed'), one(null)];
    const stages = [
      [draft],
      [open],
      [open, draft],
      [open, open],
      [merged, open],
      [merged, merged],
      [merged, closed],
      [closed],
      [merged, unknown],
      [open, unknown],
      [draft, unknown],
    ].map((requests) => String(stageOf(requests)?.stage));
    check(
      stages.join() ===
        'draft,review,draft,review,review,merged,merged,null,undefined,undefined,draft',
      `the one furthest behind decides, and nothing is guessed (${stages.join()})`,
    );
  }

  console.log('\n=== Calls from GitLab ===');
  const signing = `whsec_${Buffer.from('a signing key of a decent length').toString('base64')}`;
  const signed = (body: string, seconds = Math.floor(Date.now() / 1000), key = signing) => ({
    'content-type': 'application/json',
    'webhook-id': 'msg-1',
    'webhook-timestamp': String(seconds),
    'webhook-signature': `v1,${createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
      .update(`msg-1.${seconds}.${body}`)
      .digest('base64')}`,
  });
  {
    const body = Buffer.from('{"a":1}');
    const now = Date.now();
    const seconds = Math.floor(now / 1000);
    check(
      isFromGitlab(signing, signed('{"a":1}'), body) &&
        isFromGitlab(
          signing,
          {
            ...signed('{"a":1}'),
            'webhook-signature': `v1,old ${signed('{"a":1}')['webhook-signature']}`,
          },
          body,
        ) &&
        !isFromGitlab(signing, signed('{"a":2}'), body) &&
        !isFromGitlab(signing, signed('{"a":1}', seconds - 3600), body) &&
        !isFromGitlab(signing, { 'x-gitlab-token': signing }, body),
      'a signature is checked against the body and the time',
    );
    check(
      isFromGitlab('a-secret-token-0123', { 'x-gitlab-token': 'a-secret-token-0123' }, body) &&
        !isFromGitlab('a-secret-token-0123', { 'x-gitlab-token': 'a-secret-token-0124' }, body) &&
        !isFromGitlab('a-secret-token-0123', {}, body),
      'and an older secret token as it is',
    );
    check(
      whatHappened({ object_kind: 'push', project: { path_with_namespace: 'a/b' } }) === null &&
        whatHappened({
          object_kind: 'note',
          project: { path_with_namespace: 'a/b' },
          object_attributes: { note: 'on an issue' },
        }) === null &&
        whatHappened({}) === null,
      'what is not about a merge request is nothing',
    );
  }

  console.log('\n=== Prefixes ===');
  const D = await makeWorkspace('Archive Room');
  const E = await makeWorkspace('Another Room');
  const prefixOf = async (workspaceId: string) =>
    (await call(owner, 'GET', `/workspaces/${workspaceId}/work/ids`)).body.ids as {
      prefix: string;
      shared: boolean;
    };
  const setPrefix = (workspaceId: string, prefix: string) =>
    call(owner, 'PUT', `/workspaces/${workspaceId}/work/ids`, { prefix });
  check(
    (await prefixOf(D)).prefix !== (await prefixOf(E)).prefix && !(await prefixOf(D)).shared,
    'two workspaces made without one get different ones',
  );
  check((await setPrefix(D, 'AR')).status === 200, 'one is chosen');
  const taken = await setPrefix(E, 'ar');
  check(
    taken.status === 409 && !/Archive/.test(taken.text),
    "and is then no other workspace's, without saying whose it is",
  );
  await setPrefix(D, 'ARC');
  check((await setPrefix(E, 'AR')).status === 409, 'nor once it is given up: its tickets keep it');
  check((await setPrefix(D, 'AR')).status === 200, 'though its own workspace can go back to it');
  const createWith = (name: string, prefix: string) =>
    call(owner, 'POST', '/workspaces', { name, prefix });
  check(
    (await createWith('Taken', 'AR')).status === 409 &&
      (await createWith('Taken', 'NEW')).status === 201,
    'one that is taken does not make the workspace, and one that is free does',
  );
  {
    const race = await Promise.all(
      Array.from({ length: 6 }, (_, index) => createWith(`Race ${index}`, 'RACE')),
    );
    const ids = race.flatMap((reply) =>
      reply.status === 201 ? [(reply.body.workspace as { workspaceId: string }).workspaceId] : [],
    );
    const given = await Promise.all(ids.map(prefixOf));
    check(
      new Set(given.map(({ prefix }) => prefix)).size === ids.length && ids.length > 0,
      `made at the same moment, no two get the same (${given.map(({ prefix }) => prefix).join()})`,
    );
  }

  console.log('\n=== Following GitLab ===');
  {
    gitlab.tokens.set('glpat-ar', {
      scopes: ['read_api'],
      projects: ['arc/api', 'arc/web'],
    });
    const doc = new Y.Doc();
    const items = doc.getMap<Y.Map<unknown>>('items');
    const send = async (change: () => void) => {
      const vector = Y.encodeStateVector(doc);
      doc.transact(change);
      await call(editor, 'POST', `/workspaces/${D}/work/updates`, {
        bytes: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString('base64'),
      });
    };
    /** The work as everyone has it. */
    const pull = async () => {
      const { body } = await call(editor, 'GET', `/workspaces/${D}/work`);
      for (const { bytes } of body.blobs as { bytes: string }[]) {
        Y.applyUpdate(doc, Buffer.from(bytes, 'base64'));
      }
    };
    const ticket = async (id: string) => {
      await pull();
      const item = items.get(id)!;
      return {
        status: item.get('status') as string | undefined,
        links: ((item.get('links') ?? []) as { url: string }[]).map(({ url }) => url),
      };
    };
    await send(() => {
      for (const [id, typeId, status] of [
        ['AR-1', 'ticket', 'todo'],
        ['AR-2', 'bug', 'todo'],
        ['AR-3', 'epic', undefined],
        // Security work is linked like any other.
        ['AR-4', 'security', 'done'],
        ['AR-5', 'ticket', 'todo'],
        ['AR-6', 'ticket', 'todo'],
      ] as const) {
        const item = new Y.Map<unknown>();
        items.set(id, item);
        item.set('id', id);
        item.set('typeId', typeId);
        if (status) item.set('status', status);
      }
    });
    const mrOf = (project: string, iid: number) =>
      `${gitlab.url}/arc/${project}/-/merge_requests/${iid}`;
    const settings = (body: Json) => call(owner, 'PUT', at(D, '/settings'), body);
    check((await settings({ linkByTitle: true })).status === 409, 'nothing is set without a token');
    await call(owner, 'PUT', at(D, '/token'), { token: 'glpat-ar' });
    check(
      (await call(editor, 'PUT', at(D, '/settings'), { linkByTitle: true })).status === 403 &&
        (await call(editor, 'PUT', at(D, '/webhook'), { token: signing })).status === 403,
      "how it is set up is an owner's to say",
    );
    check(
      (await call(viewer, 'GET', at(D))).body.gitlab !== undefined &&
        ((await call(viewer, 'GET', at(D))).body.gitlab as Json).settings === null,
      'and to see',
    );

    gitlab.requests.set('arc/api!1', { title: 'Draft: #AR-1 | Retry', draft: true });
    gitlab.requests.set('arc/api!2', { title: '#AR-3 | An epic is not worked on' });
    gitlab.requests.set('arc/api!3', { title: '#AR-99 | No such ticket' });
    gitlab.requests.set('arc/api!4', { title: '#AR-4 | Onto finished work' });
    gitlab.requests.set('platform/search!77', { title: '#AR-1 | Not for this token' });
    const turnedOn = await settings({ linkByTitle: true });
    check(
      turnedOn.status === 200 && turnedOn.body.linked === 2 && turnedOn.body.moved === 0,
      `turning titles on links what is open already (${String(turnedOn.body.linked)})`,
    );
    check(
      (await ticket('AR-1')).links.join() === mrOf('api', 1) &&
        (await ticket('AR-3')).links.length === 0 &&
        (await ticket('AR-1')).status === 'todo',
      'to workable tickets only, and moves nothing',
    );

    const polled = async (since?: number) =>
      (
        await call(
          viewer,
          'GET',
          at(D, `/merge-requests${since === undefined ? '' : `?since=${since}`}`),
        )
      ).body as { version: number; mergeRequests: Answer[] | null; linked: Json[] };
    gitlab.seen.length = 0;
    const known = await polled();
    check(
      known.mergeRequests?.length === 2 && known.linked.length === 2 && gitlab.seen.length === 0,
      'anyone reads what GitLab said, without it being asked again',
    );
    check(!JSON.stringify(known).includes('Retry'), 'and no title is kept');
    check(
      (await polled(known.version)).mergeRequests === null,
      'and nothing is sent when nothing is new',
    );

    const preview = await settings({ moveStatus: true, preview: true });
    const planned = preview.body.moves as { itemId: string; from: string; to: string }[];
    check(
      planned.map((move) => `${move.itemId} ${move.from} ${move.to}`).join() ===
        'AR-1 todo in-progress' && (await ticket('AR-1')).status === 'todo',
      'what moving tickets would do is said first, and not done',
    );
    const moving = await settings({ moveStatus: true });
    check(
      moving.body.moved === 1 && (await ticket('AR-1')).status === 'in-progress',
      'then a draft puts its ticket in progress',
    );
    check((await ticket('AR-4')).status === 'done', 'and finished work is not reopened');
    const history = (await call(viewer, 'GET', `/workspaces/${D}/work/history`)).body.history as {
      items: { itemId: string; field: string; to?: string; by: { id: string; name: string } }[];
    };
    const entry = history.items.findLast((one) => one.itemId === 'AR-1' && one.field === 'status');
    check(
      entry?.by.id === 'gitlab' && entry.by.name === 'GitLab (arc/api !1)',
      `the history says which merge request did it (${entry?.by.name})`,
    );

    // --- webhooks
    const hook = async (event: Json, headers?: Record<string, string>, to = D) => {
      const body = JSON.stringify(event);
      return fetch(`${store.origin}/v2/workspaces/${to}/gitlab/webhook`, {
        method: 'POST',
        headers: headers ?? signed(body),
        body,
      }).then((response) => response.status);
    };
    const about = (project: string, iid: number, title: string, kind = 'merge_request') => ({
      object_kind: kind,
      project: { path_with_namespace: `arc/${project}` },
      ...(kind === 'merge_request'
        ? { object_attributes: { iid, title } }
        : { object_attributes: { status: 'failed' }, merge_request: { iid, title } }),
    });
    check(
      (await hook(about('api', 1, ''))) === 401,
      'until an owner saves its token, no call is taken',
    );
    check(
      (await call(owner, 'PUT', at(D, '/webhook'), { token: 'short' })).status === 400,
      'one that could be guessed is refused',
    );
    const saved = await call(owner, 'PUT', at(D, '/webhook'), { token: ` ${signing} ` });
    check(saved.status === 200 && !saved.text.includes('whsec_'), 'it is never sent back');
    const another = `whsec_${Buffer.from('somebody else entirely, perhaps').toString('base64')}`;
    const text = JSON.stringify(about('api', 1, ''));
    check(
      (await hook(about('api', 1, ''), signed(text, undefined, another))) === 401 &&
        (await hook(about('api', 1, ''), { 'content-type': 'application/json' })) === 401 &&
        (await hook(about('api', 1, ''), undefined, 'no-such-workspace')) === 401,
      'a call that is not signed with it is refused',
    );
    /** Once nothing more is on its way. */
    const settled = () => new Promise((done) => setTimeout(done, SETTLE_MS * 5));
    const becomes = async (id: string, status: string) => {
      for (let n = 0; n < 60; n++) {
        if ((await ticket(id)).status === status) return true;
        await new Promise((done) => setTimeout(done, 50));
      }
      return false;
    };
    gitlab.requests.set('arc/api!1', { title: '#AR-1 | Retry' });
    gitlab.seen.length = 0;
    const calls = await Promise.all(
      Array.from({ length: 5 }, () => hook(about('api', 1, '#AR-1 | Retry'))),
    );
    check(
      calls.every((status) => status === 200),
      'one that is, is taken',
    );
    check(await becomes('AR-1', 'in-review'), 'out of draft, the ticket is in review');
    await settled();
    check(
      gitlab.seen.filter(({ path }) => path.endsWith('/merge_requests/1')).length === 1,
      'five calls together ask GitLab once',
    );
    gitlab.seen.length = 0;
    await hook(about('api', 3, '#AR-99 | No such ticket'));
    await hook({ object_kind: 'push', project: { path_with_namespace: 'arc/api' } });
    await settled();
    check(gitlab.seen.length === 0, "a merge request that is no ticket's is not asked about");

    // Two merge requests: the one behind decides.
    gitlab.requests.set('arc/web!8', { title: 'Draft: #AR-1 | Retry, in the page', draft: true });
    await hook(about('web', 8, 'Draft: #AR-1 | Retry, in the page'));
    check(await becomes('AR-1', 'in-progress'), 'a second one that is a draft takes it back');
    check((await ticket('AR-1')).links.length === 2, 'and is linked as well');
    gitlab.requests.set('arc/api!1', { title: '#AR-1 | Retry', state: 'merged' });
    await hook(about('api', 1, '#AR-1 | Retry'));
    await settled();
    check((await ticket('AR-1')).status === 'in-progress', 'one merged of two is not done');

    // Someone moves it by hand.
    await send(() => items.get('AR-1')!.set('status', 'todo'));
    gitlab.requests.set('arc/web!8', {
      title: 'Draft: #AR-1 | Retry, in the page',
      draft: true,
      pipeline: 'failed',
      branch: 'page',
    });
    await hook(about('web', 8, '', 'pipeline'));
    await settled();
    check(
      (await ticket('AR-1')).status === 'todo',
      'moved by hand, it stays there while its merge requests are where they were',
    );
    const failing = async () =>
      (await polled()).mergeRequests?.find((one) => one.url === mrOf('web', 8))?.status?.pipeline;
    check((await failing()) === 'failed', 'though what they are waiting for is kept up to date');
    gitlab.requests.set('arc/web!8', {
      title: '#AR-1 | Retry, in the page',
      pipeline: 'success',
      branch: 'page',
    });
    await hook({
      object_kind: 'pipeline',
      project: { path_with_namespace: 'arc/web' },
      object_attributes: { status: 'success', ref: 'page' },
    });
    check(
      (await becomes('AR-1', 'in-review')) && (await failing()) === 'passed',
      "a branch's own pipeline is known to be its merge request's",
    );
    gitlab.requests.set('arc/web!8', { title: '#AR-1 | Retry, in the page', state: 'merged' });
    await hook(about('web', 8, '#AR-1 | Retry, in the page'));
    check(await becomes('AR-1', 'done'), 'with both merged it is done');
    gitlab.requests.set('arc/api!9', { title: 'Draft: #AR-1 | One more thing', draft: true });
    await hook(about('api', 9, 'Draft: #AR-1 | One more thing'));
    await settled();
    check(
      (await ticket('AR-1')).status === 'done' && (await ticket('AR-1')).links.length === 3,
      'and is not reopened by another, which is only linked',
    );

    // Titles are corrected, and links taken away.
    gitlab.requests.set('arc/api!10', { title: '#AR-5 | A typo' });
    await hook(about('api', 10, '#AR-5 | A typo'));
    check(await becomes('AR-5', 'in-review'), 'a new one links and moves its ticket');
    gitlab.requests.set('arc/api!10', { title: '#AR-6 | A typo' });
    await hook(about('api', 10, '#AR-6 | A typo'));
    check(await becomes('AR-6', 'in-review'), 'a corrected title is followed');
    check((await ticket('AR-5')).links.length === 0, 'and leaves the ticket it was on');
    await send(() => {
      items.get('AR-6')!.delete('links');
      items.get('AR-2')!.set('links', [{ id: 'mine', url: mrOf('api', 10) }]);
    });
    await hook(about('api', 10, '#AR-6 | A typo'));
    check(
      (await becomes('AR-2', 'in-review')) && (await ticket('AR-6')).links.length === 0,
      'a link someone took away is not added again',
    );
    check((await ticket('AR-2')).links.length === 1, 'and one someone added is not taken away');

    // What could not be asked when GitLab called is asked later.
    gitlab.state.status = 502;
    gitlab.requests.set('arc/api!10', { title: '#AR-6 | A typo', state: 'merged' });
    await hook(about('api', 10, '#AR-6 | A typo'));
    await settled();
    gitlab.state.status = 0;
    gitlab.seen.length = 0;
    await call(viewer, 'POST', at(D, '/merge-requests'), { itemIds: ['AR-1', 'AR-2'] });
    check(
      (await ticket('AR-2')).status === 'done',
      'a call GitLab could not follow up is made good when someone next looks',
    );
    check(
      gitlab.seen.every(({ path }) => path.includes('merge_requests/10')),
      'and, with GitLab calling, nothing else is asked about',
    );

    // Refresh finds what no call told of.
    gitlab.requests.set('arc/web!20', { title: '#AR-6 | Never called about' });
    gitlab.requests.set('arc/web!21', { title: '#AR-5 | Merged meanwhile', state: 'merged' });
    // What was asked a moment ago is not fresh enough to ask again.
    await new Promise((done) => setTimeout(done, 5100));
    const together = await Promise.all(
      Array.from({ length: 3 }, () =>
        call(viewer, 'POST', at(D, '/merge-requests'), {
          itemIds: ['AR-6'],
          fresh: true,
          search: true,
        }),
      ),
    );
    check(
      together.every((reply) => reply.status === 200) &&
        (await ticket('AR-6')).links.join() === mrOf('web', 20) &&
        (await ticket('AR-5')).status === 'done',
      'Refresh finds ones no call told of, open or merged since',
    );

    // --- What the merge requests need of whoever has the ticket -----------------------
    await pull();
    const team = new Y.Doc();
    team.getMap('workspacePeople').set(editor.userId, 'm-ed');
    team.getMap('workspacePeople').set(viewer.userId, 'm-vic');
    await call(owner, 'POST', `/workspaces/${D}/team/updates`, {
      bytes: Buffer.from(Y.encodeStateAsUpdate(team)).toString('base64'),
    });
    /** What someone has been told, as `kind:item`. */
    const told = async (who: Actor) => {
      const { body } = await call(who, 'GET', '/me/notifications');
      return (body.notifications as { items: Json[] }).items.filter((one) => one.itemId === 'AR-7');
    };
    const kinds = async (who: Actor) =>
      (await told(who))
        .map((one) => one.kind)
        .sort()
        .join();
    const changesTo = async (request: Parameters<typeof gitlab.requests.set>[1]) => {
      gitlab.requests.set('arc/api!30', { title: 'No ticket', ...request });
      await hook(about('api', 30, 'No ticket'));
      await settled();
    };
    gitlab.requests.set('arc/api!30', { title: 'No ticket', pipeline: 'failed' });
    await send(() => {
      const item = new Y.Map<unknown>();
      items.set('AR-7', item);
      item.set('id', 'AR-7');
      item.set('typeId', 'ticket');
      item.set('title', 'Retry');
      item.set('assigneeId', 'm-ed');
      item.set('links', [{ id: 'mine', url: mrOf('api', 30) }]);
    });
    await changesTo({ pipeline: 'failed' });
    check((await kinds(editor)) === '', 'one linked with its pipeline failed already is no news');
    await changesTo({ pipeline: 'running' });
    await changesTo({ pipeline: 'failed' });
    const [failed] = await told(editor);
    check(
      failed?.kind === 'pipeline-failed' &&
        failed.excerpt === 'Retry' &&
        (failed.from as Json).name === 'GitLab' &&
        (await kinds(viewer)) === '',
      'whoever has the ticket is told that its pipeline failed, and nobody else',
    );
    await changesTo({ pipeline: 'failed', threads: [false] });
    check((await told(editor))[0]?.id === failed.id, 'and only once');
    await changesTo({ pipeline: 'success', changesRequestedBy: ['Ana'] });
    check(
      (await kinds(editor)) === 'changes-requested' &&
        ((await told(editor))[0].from as Json).name === 'Ana',
      'that is taken back once it passes, and who asked for changes is told',
    );
    await changesTo({ pipeline: 'success', changesRequestedBy: ['Ana', 'Ben'] });
    check(
      ((await told(editor))[0].from as Json).name === 'Ben' && (await told(editor)).length === 1,
      'someone else asking as well takes its place',
    );
    await changesTo({ pipeline: 'success' });
    const [ready] = await told(editor);
    check((await kinds(editor)) === 'ready-to-merge', 'with nothing in its way it can be merged');
    await changesTo({ pipeline: 'success', mergeStatus: 'checking' });
    await changesTo({ pipeline: 'success' });
    check(
      (await told(editor))[0]?.id === ready.id,
      'GitLab working that out again does not say it again',
    );
    await changesTo({ pipeline: 'failed' });
    await send(() => items.get('AR-7')!.set('assigneeId', 'm-vic'));
    check(
      (await kinds(editor)) === '' && (await kinds(viewer)) === 'assigned',
      'given to someone else, it is no longer theirs to know',
    );
    await changesTo({ pipeline: 'running' });
    await changesTo({ pipeline: 'failed' });
    check((await kinds(viewer)) === 'assigned,pipeline-failed', 'but whoever has it now');
    await pull();
    await send(() => items.get('AR-7')!.set('status', 'done'));
    check((await kinds(viewer)) === 'assigned', 'and nobody once the ticket is done');
    await changesTo({ pipeline: 'running' });
    await changesTo({ pipeline: 'failed' });
    check((await kinds(viewer)) === 'assigned', 'whatever happens to its merge request after');

    // Other statuses, and none.
    const choose = await settings({ statuses: { review: '', merged: 'in-review' } });
    const chosen = ((choose.body.gitlab as Json).settings as Json).statuses as Json;
    check(
      chosen.review === '' && chosen.merged === 'in-review' && chosen.draft === 'in-progress',
      'an owner picks the status for each stage, or none',
    );
    check(
      (await settings({ statuses: { merged: 'no-such' } })).status === 400,
      'from the ones the team has',
    );

    await call(owner, 'DELETE', at(D, '/webhook'));
    check((await hook(about('api', 1, ''))) === 401, 'with its token removed no call is taken');
    const keptOf = async (id: string) =>
      (await documents.read(workspaceGitlabLogId(id))).blobs
        .map((blob) => Buffer.from(blob.bytes).toString('utf8'))
        .join();
    check(
      !(await keptOf(`settings:${D}`)).includes('sealed') &&
        !(await keptOf(`state:${D}`)).includes('Retry'),
      'and is no longer kept, encrypted or not, nor is any title',
    );
    await call(owner, 'DELETE', at(D, '/token'));
    const after = await call(viewer, 'GET', at(D, '/merge-requests'));
    check(
      (after.body.mergeRequests as unknown[]).length === 0 &&
        /isn't connected/.test(String(after.body.problem)),
      'without a token there is nothing left of what GitLab said',
    );
  }

  console.log('\n=== Workspaces from before prefixes were kept apart ===');
  {
    // Made as they were: by the workspace store alone.
    const [old, older] = await Promise.all(
      ['Old', 'Older'].map((name) => workspaces.createWorkspace({ name, createdBy: owner.userId })),
    );
    await documents.append({
      docId: await documents
        .create({ docId: workspaceWorkIdsLogId(older.workspaceId) })
        .then(() => workspaceWorkIdsLogId(older.workspaceId)),
      kind: 'work-ids',
      bytes: Buffer.from(JSON.stringify({ prefix: 'OLDER', next: 4 })),
    });
    // As if no store had written the claims yet.
    await documents.purge!(workspaceWorkIdsLogId('prefixes'));
    check(
      (await prefixOf(old.workspaceId)).shared && (await prefixOf(A)).shared,
      'two that both start with WORK are told',
    );
    check(
      !(await prefixOf(older.workspaceId)).shared &&
        (await setPrefix(E, 'OLDER')).status === 409 &&
        (await setPrefix(E, 'PAY')).status === 409,
      'what any of them uses, or has tickets with, is taken',
    );
    await call(owner, 'PUT', at(old.workspaceId, '/token'), { token: 'glpat-ar' });
    const refused = await call(owner, 'PUT', at(old.workspaceId, '/settings'), {
      linkByTitle: true,
    });
    check(
      refused.status === 409 && /Choose a different prefix/.test(refused.text),
      'titles cannot be followed until the prefix is its own',
    );
    await setPrefix(old.workspaceId, 'OLD');
    check(
      (await call(owner, 'PUT', at(old.workspaceId, '/settings'), { linkByTitle: true })).status ===
        200,
      'and then they can',
    );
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
