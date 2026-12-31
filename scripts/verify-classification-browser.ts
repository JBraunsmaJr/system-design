/**
 * A workspace's classification, in a browser with a real store: that it is
 * set once and marks everything made in the workspace, and is never lost
 * without anyone being told.
 *
 *   - an owner sets it, and only an owner;
 *   - a demo has it unless it says otherwise, for the presenter and for
 *     whoever follows them live;
 *   - "no marking" in a marked workspace is warned about, in the editor and
 *     again on export;
 *   - with the store out of reach the last one known is used, and says so;
 *   - an SRD with no banner of its own has it, in the PDF's name too.
 *
 * Run with: npx tsx scripts/verify-classification-browser.ts
 * CLASSIFICATION_OUT=<folder> also saves screenshots there.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const RELAY_SECRET = 'classification-suite-relay-secret-0123456789abcdef';
const OUT = process.env.CLASSIFICATION_OUT;
const FILE = join(mkdtempSync(join(tmpdir(), 'classification-')), 'with-demo.json');
writeFileSync(FILE, readFileSync(resolve('fixtures/schema-0.9.json')));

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

    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript({
        content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
      });
      contexts.push(context);
      context.setDefaultTimeout(12000);
      const page = await context.newPage();
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      await page.goto(`${appOrigin}/system-design/`);
      await ready(page);
      return page;
    };
    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });
    const signInAs = async (page: Page, subject: string, groups: string[]) => {
      theStore.idp.setSubject(subject, subject[0].toUpperCase() + subject.slice(1));
      theStore.idp.setClaims({ groups });
      await openLocationMenu(page);
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__sign-in')]);
      await ready(page);
    };
    /** Opens the workspace's one document, as someone who is in it. */
    const openShared = async (page: Page) => {
      await openLocationMenu(page);
      await openWorkspaceSettings(page, 'Platform Team', 'documents');
      await page.waitForSelector('.trusted-workspace__open');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__open')]);
      await ready(page);
    };
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `${name}.png`) });
    };

    const openDemos = async (page: Page) => {
      await page.click('button[title^="Demos"]');
      await page.waitForSelector('.demos-segments');
    };
    const markings = (page: Page, within = '.demos-preview') =>
      page.locator(`${within} .demo-stage__marking`).allTextContents();
    const isMarked = (page: Page, marking: string, within?: string) =>
      eventually(async () => (await markings(page, within)).join() === `${marking},${marking}`);
    const choose = (page: Page) => page.locator('.demos-outline [aria-label="Classification"]');
    const warnings = async (page: Page) =>
      (await page.locator('.demos-outline > .demos-outline__warning').allTextContents()).join(' ');

    // --- Setting up ------------------------------------------------------------
    console.log('=== An owner sets it ===');
    const ada = await openBrowser();
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await ada.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await openDemos(ada);
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    await theStore.workspaces.putGroupMapping({
      workspaceId: workspace.workspaceId,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    await openDemos(ada);
    check((await markings(ada)).length === 0, 'a workspace without one marks nothing');
    await openWorkspaceSettings(ada, 'Platform Team', 'general');
    const card = ada.locator('.settings-section-card[aria-label="Classification"]');
    await card.locator('select').selectOption('CUI');
    await shot(ada, '01-settings');
    await card.locator('button:has-text("Save")').click();
    check(
      await eventually(
        async () =>
          (await theStore.workspaces.getWorkspace(workspace.workspaceId))?.classification === 'CUI',
      ),
      'it is kept by the store',
    );
    await ada.keyboard.press('Escape');
    check(
      await isMarked(ada, 'CUI'),
      'and the demo that is open has it at once, at the top and the bottom',
    );
    check(
      (await choose(ada).locator('option').first().textContent()) === 'Workspace default (CUI)' &&
        (await warnings(ada)) === '',
      'which the demo says by name',
    );
    await shot(ada, '02-demo');

    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openLocationMenu(vic);
    await openWorkspaceSettings(vic, 'Platform Team', 'general');
    check(
      (await vic.locator('.settings-section-card[aria-label="Classification"] select').count()) ===
        0 && /CUI/.test((await vic.textContent('.classification-sample')) ?? ''),
      'someone who does not own the workspace sees it and cannot change it',
    );
    await vic.keyboard.press('Escape');
    await openShared(vic);

    // --- Presenting ------------------------------------------------------------
    console.log('\n=== Presented, and followed live ===');
    await ada.click('.demos-outline__actions button:has-text("Present")');
    await ada.waitForSelector('.demo-player');
    check(await isMarked(ada, 'CUI', '.demo-player'), 'it is there when presenting');
    await ada.click('.demo-player__share');
    await vic.click('.live-banner button:has-text("Follow along")');
    await vic.waitForSelector('.demo-player');
    check(await isMarked(vic, 'CUI', '.demo-player'), 'and for someone who follows');
    await ada.keyboard.press('ArrowRight');
    check(
      (await eventually(async () =>
        /^2 \//.test(((await vic.textContent('.demo-player__progress')) ?? '').trim()),
      )) && (await isMarked(vic, 'CUI', '.demo-player')),
      'on the next slide too, where the diagram is',
    );
    await shot(vic, '03-following');
    await vic.keyboard.press('Escape');
    await ada.keyboard.press('Escape');

    // --- Not following it --------------------------------------------------------
    console.log('\n=== A demo that says otherwise ===');
    await choose(ada).selectOption('No marking');
    check(
      await eventually(
        async () =>
          (await markings(ada)).length === 0 &&
          /no marking, and the workspace is CUI/.test(await warnings(ada)),
      ),
      'no marking is allowed, and warned about',
    );
    await ada.click('.demos-outline__actions button:has-text("Export")');
    check(
      /no marking, and the workspace is CUI/.test(
        (await ada.textContent('.scenario-export__warning')) ?? '',
      ),
      'and again before it is exported',
    );
    await shot(ada, '04-export-warning');
    await ada.click('.scenario-export button:has-text("Cancel")');
    await choose(ada).selectOption('SECRET');
    check(
      (await isMarked(ada, 'SECRET')) && (await warnings(ada)) === '',
      'a higher one is shown instead, with nothing to warn about',
    );
    await choose(ada).selectOption('Workspace default (CUI)');
    check(await isMarked(ada, 'CUI'), 'and it can follow the workspace again');

    // --- The SRD -------------------------------------------------------------------
    console.log('\n=== The SRD ===');
    await ada.click('.toolbar__label:text-is("SRD")');
    await ada.waitForSelector('.srd-view');
    await ada.click('.srd-sidebar__tab:has-text("Headers")');
    check(
      await eventually(
        async () =>
          (await ada.getAttribute('.srd-sidebar__content input', 'placeholder')) === 'CUI',
      ),
      "with no banner of its own it has the workspace's",
    );
    await shot(ada, '05-srd');
    const [pdf] = await Promise.all([
      ada.waitForEvent('download', { timeout: 60000 }),
      ada.click('.srd-view__header-actions button:has-text("Export PDF")'),
    ]);
    check(
      pdf.suggestedFilename().startsWith('CUI_srd-'),
      `and so does the name of its PDF (${pdf.suggestedFilename()})`,
    );
    await ada.fill('.srd-sidebar__content input >> nth=0', 'ACME INTERNAL');
    const [own] = await Promise.all([
      ada.waitForEvent('download', { timeout: 60000 }),
      ada.click('.srd-view__header-actions button:has-text("Export PDF")'),
    ]);
    check(
      own.suggestedFilename().startsWith('srd-'),
      `a banner of its own comes first (${own.suggestedFilename()})`,
    );

    // --- The store out of reach ------------------------------------------------------
    console.log('\n=== When it cannot be checked ===');
    await openDemos(ada);
    const single = `**/v2/workspaces/${workspace.workspaceId}`;
    await ada.route(single, (route) => route.abort());
    await ada.evaluate(() => void window.dispatchEvent(new Event('focus')));
    check(
      await eventually(async () => /last one known: CUI/.test(await warnings(ada))),
      'the last one known is used, and the demo says so',
    );
    check(await isMarked(ada, 'CUI'), 'with its banners still there');
    await ada.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.includes('workspace-marking')) localStorage.removeItem(key);
      }
      window.dispatchEvent(new Event('focus'));
    });
    check(
      (await isMarked(ada, 'CLASSIFICATION NOT CHECKED')) &&
        /couldn't be checked/.test(await warnings(ada)),
      'and when none is known, the slides themselves say it was not checked',
    );
    await shot(ada, '06-not-checked');
    await ada.unroute(single);
    await ada.evaluate(() => void window.dispatchEvent(new Event('focus')));
    check(await isMarked(ada, 'CUI'), 'until it can be');
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await store?.stop();
    servers?.stop();
  }
  console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void run();
