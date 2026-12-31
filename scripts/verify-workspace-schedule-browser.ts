/**
 * A workspace's schedule, in a real browser against a real store:
 *
 *  - the first document put in a workspace brings its program increments
 *    and sprints, which become the workspace's;
 *  - a document that joins later with a schedule of its own is asked where
 *    the tickets of its sprints go, and then plans against the workspace's;
 *  - a change one document makes to the schedule shows in the other;
 *  - a teammate who may only view sees the schedule and cannot change it.
 *
 * Run with: npx tsx scripts/verify-workspace-schedule-browser.ts
 * SCHEDULE_OUT names a directory to save screenshots in.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { join, resolve } from 'node:path';
import { type DevServers, startDevServers } from './lib/devServers';
import {
  createWorkspace,
  openLocationMenu,
  openWorkspaceSettings,
  showWorkspace,
} from './lib/locationMenu';
import { startTestOidcProvider } from './lib/testIdentityProviders';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore';
import { createDocumentService } from '../store/src/documentService';
import { createHttpService, type StoreBackend } from '../store/src/httpService';
import { createMemoryUserDirectory } from '../store/src/userDirectory';
import { createSessionStore } from '../store/src/auth/sessions';
import { createProvider } from '../store/src/auth/providers';
import { createMemoryWorkspaceStore } from '../store/src/workspaces';
import { createMemoryDocumentCatalog } from '../store/src/documentCatalog';
import { createV2Api } from '../store/src/v2/api';
import { showFinished } from './lib/planBoard';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function eventually(test: () => Promise<boolean>, timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

const ADMIN_GROUP = 'notebook-admin';
const RELAY_SECRET = 'workspace-schedule-suite-secret-0123456789abcdef';
const OUT = process.env.SCHEDULE_OUT;
const SHOWCASE = resolve('northwind-showcase.json');

/**
 * A second document with a schedule of its own: one program increment that
 * starts three days after the showcase's first, so its sprints have the
 * dates of none of the workspace's, with two tickets in its first sprint.
 */
function documentWithOwnSchedule(): string {
  const doc = JSON.parse(readFileSync(SHOWCASE, 'utf8'));
  const first = doc.programIncrements[0];
  const start = new Date(`${first.startDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 3);
  doc.title = 'Checkout spike';
  doc.programIncrements = [
    {
      id: 'own-pi',
      name: 'Spike plan',
      startDate: start.toISOString().slice(0, 10),
      sprints: [
        { id: 'own-1', name: 'Spike 1', durationDays: 14 },
        { id: 'own-2', name: 'Spike 2', durationDays: 14 },
      ],
    },
  ];
  doc.milestones = [];
  const tickets = (doc.requirements.items as { typeId: string; sprintId?: string }[]).filter(
    (item) => item.typeId === 'ticket',
  );
  tickets.forEach((ticket, index) => {
    ticket.sprintId = index < 2 ? 'own-1' : undefined;
  });
  for (const item of doc.requirements.items as { typeId: string; sprintId?: string }[]) {
    if (item.typeId !== 'ticket') delete item.sprintId;
  }
  const path = join(mkdtempSync(join(tmpdir(), 'schedule-')), 'own-schedule.json');
  writeFileSync(path, JSON.stringify(doc));
  return path;
}

async function startStore(appOrigin: string) {
  const blobs = createMemoryBlobStore();
  const documents = createDocumentService<MemoryTx>({
    blobs,
    begin: () => blobs.begin(),
    commit: (tx) => blobs.commit(tx),
    rollback: (tx) => blobs.rollback(tx),
  });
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
  const idp = await startTestOidcProvider({ subject: 'ada' });
  let origin = '';
  const server = createHttpService({
    directory,
    sessions: createSessionStore(),
    providers: [
      createProvider({
        id: 'oidc',
        kind: 'oidc',
        issuer: idp.issuer,
        clientId: idp.clientId,
        clientSecret: idp.clientSecret,
      }),
    ],
    publicUrl: () => origin,
    afterLoginUrl: `${appOrigin}/system-design/`,
    allowedOrigins: [appOrigin],
    relayTokenSecret: RELAY_SECRET,
    v2: createV2Api({
      relayTokenSecret: RELAY_SECRET,
      workspaces,
      catalog,
      documents: documents as unknown as StoreBackend,
      directory,
      isAdmin: ({ groups }) => groups.includes(ADMIN_GROUP),
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [appOrigin],
    }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    idp,
    documents,
    workspaces,
    catalog,
    async stop() {
      await new Promise<void>((done) => server.close(() => done()));
      await idp.close();
    },
  };
}

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  const contexts: BrowserContext[] = [];
  let store: Awaited<ReturnType<typeof startStore>> | undefined;

  try {
    servers = await startDevServers();
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startStore(appOrigin);
    const theStore = store;

    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });
    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript({
        content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
      });
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      await page.goto(`${appOrigin}/system-design/`);
      await ready(page);
      return page;
    };
    const signInAs = async (page: Page, subject: string, groups: string[]) => {
      theStore.idp.setSubject(subject, subject[0].toUpperCase() + subject.slice(1));
      theStore.idp.setClaims({ groups });
      await openLocationMenu(page);
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__sign-in')]);
      await ready(page);
    };
    const addToWorkspace = async (page: Page, file: string) => {
      await page.setInputFiles('input[type="file"][accept^="application/json"]', file);
      await page.waitForSelector('.react-flow__node');
      await showWorkspace(page, 'Platform Team');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__add')]);
      await ready(page);
    };
    const toPlan = async (page: Page) => {
      await page.click('button:has-text("Plan")');
      await page.waitForSelector('.timeline-view__toolbar');
    };
    const piNames = (page: Page) =>
      page.$$eval('.pi-card__name', (inputs) =>
        inputs.map((input) => (input as HTMLInputElement).value ?? input.textContent ?? ''),
      );
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `schedule-${name}.png`) });
    };
    const ask = (page: Page, path: string) =>
      page.evaluate(async (url) => {
        const response = await fetch(url, { credentials: 'include' });
        return (await response.json()) as { work?: { version: number }; blobs?: unknown[] };
      }, `${theStore.origin}/v2${path}`);

    // --- The first document ------------------------------------------------------
    console.log("=== The first document's schedule becomes the workspace's ===");
    const ada = await openBrowser();
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await addToWorkspace(ada, SHOWCASE);
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const work = `/workspaces/${workspace.workspaceId}/work`;
    check(
      await eventually(async () => ((await ask(ada, work)).blobs?.length ?? 0) > 0),
      "the store now holds the workspace's work",
    );
    await toPlan(ada);
    const shared = await piNames(ada);
    check(shared.length >= 2, `the document still shows its plan (${shared.join(', ')})`);
    const sprintColumns = await ada.locator('.pi-board-column').count();
    const scheduled = await ada.locator('.pi-board-column .pi-board-item').count();
    check(scheduled > 0, `with its tickets in their sprints (${scheduled})`);

    // --- A document that joins later ---------------------------------------------
    console.log('\n=== A document with a schedule of its own joins ===');
    const second = await openBrowser();
    await signInAs(second, 'ada', [ADMIN_GROUP]);
    await addToWorkspace(second, documentWithOwnSchedule());
    await second.waitForSelector('.schedule-placement', { timeout: 30000 });
    const rows = await second.locator('.schedule-placement__row').count();
    check(rows === 1, `it is asked where the tickets of its one used sprint go (${rows})`);
    check(
      /2 tickets/.test((await second.textContent('.schedule-placement__row')) ?? ''),
      'and told how many tickets that is',
    );
    await shot(second, '01-placing');
    const suggestion = (
      (await second.textContent('.schedule-placement__row .filter-menu__trigger')) ?? ''
    ).trim();
    check(
      suggestion.includes(shared[0]),
      `the workspace sprint that overlaps it is suggested (${suggestion})`,
    );
    await second.click('.schedule-placement button:has-text("Place tickets")');
    await second.waitForSelector('.schedule-placement', { state: 'detached' });
    await toPlan(second);
    check(
      await eventually(async () => (await piNames(second)).join() === shared.join()),
      `it now plans against the workspace's program increments (${(await piNames(second)).join(', ')})`,
    );
    await showFinished(second);
    check(
      (await second.locator('.pi-board-column .pi-board-item').count()) === 2,
      'with its two tickets in the sprint chosen',
    );
    await shot(second, '02-placed');

    // --- One schedule ------------------------------------------------------------
    console.log('\n=== One schedule for every document ===');
    await second.click('.timeline-view__add-pi');
    check(
      await eventually(async () => (await piNames(second)).length === shared.length + 1),
      'a program increment added from one document',
    );
    check(
      await eventually(async () => (await piNames(ada)).length === shared.length + 1, 30000),
      'shows in the other',
    );
    check((await ada.locator('.pi-board-column').count()) > sprintColumns, 'with its sprint');
    check(
      (await ada.locator('.pi-board-column .pi-board-item').count()) === scheduled,
      "and the first document's tickets are where they were",
    );

    // --- A viewer ----------------------------------------------------------------
    console.log('\n=== Someone who may only view ===');
    await theStore.workspaces.putGroupMapping({
      workspaceId: workspace.workspaceId,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openLocationMenu(vic);
    await openWorkspaceSettings(vic, 'Platform Team', 'documents');
    await vic.waitForSelector('.trusted-workspace__open');
    await Promise.all([vic.waitForNavigation(), vic.click('.trusted-workspace__open')]);
    await ready(vic);
    await toPlan(vic);
    check(
      await eventually(async () => (await piNames(vic)).length === shared.length + 1),
      "sees the workspace's schedule",
    );
    check(
      (await vic.locator('.timeline-view__add-pi').count()) === 0 &&
        (await ada.locator('.timeline-view__add-pi').count()) > 0,
      'and is not offered adding to it, as an editor is',
    );
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await store?.stop();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll workspace schedule checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
