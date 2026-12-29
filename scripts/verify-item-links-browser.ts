/**
 * Links to a ticket or a requirement (src/domain/requirements/itemAddress.ts),
 * in a real browser against a real store: a link opens the item for whoever
 * may see it, also when they have to sign in first, and says why when it
 * cannot.
 *
 * Run with: npx tsx scripts/verify-item-links-browser.ts
 * LINKS_OUT names a directory to save screenshots in.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { join, resolve } from 'node:path';
import { type DevServers, startDevServers } from './lib/devServers';
import { createWorkspace, openLocationMenu, showWorkspace } from './lib/locationMenu';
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
const RELAY_SECRET = 'item-links-suite-secret-0123456789abcdef';
const OUT = process.env.LINKS_OUT;
const SHOWCASE = resolve('northwind-showcase.json');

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
    const toRequirements = async (page: Page) => {
      await page.click('button:has-text("Requirements")');
      await page.waitForSelector('.requirements-view__search-input');
    };
    /** One card per item, with its fields on it. */
    const asCards = (page: Page) => page.click('button:has(span:text-is("Cards"))');
    const search = async (page: Page, text: string) => {
      await page.fill('.requirements-view__search-input', text);
      await sleep(400);
    };
    const cardIds = (page: Page) =>
      page.$$eval('[data-requirement-id]', (cards) => [
        ...new Set(cards.map((card) => card.getAttribute('data-requirement-id') ?? '')),
      ]);
    const card = (page: Page, id: string) => page.locator(`[data-requirement-id="${id}"]`).first();
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `links-${name}.png`) });
    };

    const ada = await openBrowser();
    ada.on('dialog', (dialog) => void dialog.accept());
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await addToWorkspace(ada, SHOWCASE);
    const W = (await theStore.workspaces.listWorkspaces())[0].workspaceId;
    const D = new URL(ada.url()).searchParams.get('doc')!;
    await theStore.workspaces.putGroupMapping({
      workspaceId: W,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    await toRequirements(ada);
    await asCards(ada);
    await search(ada, 'TICKET-2');
    await ada.click('button[aria-pressed]:has-text("Select")');
    await ada.click('[aria-label="Select TICKET-2"]');
    await ada.click('.bulk-edit-bar button:has-text("Move to workspace")');
    check(
      await eventually(async () => (await cardIds(ada)).includes('WORK-1')),
      'a ticket is moved to the workspace',
    );
    await ada.click('button[aria-pressed]:has-text("Select")');

    // --- A ticket's own links ---------------------------------------------------------
    console.log('\n=== Links on a ticket, in the Requirements tab ===');
    const request = 'https://gitlab.example.gov/platform/web/-/merge_requests/';
    const addLink = async (number: number) => {
      const box = ada.locator('[aria-label="Add a link to WORK-1"]').first();
      await box.fill(`${request}${number}`);
      await box.press('Enter');
      return eventually(() => ada.locator(`a[href="${request}${number}"]`).first().isVisible());
    };
    await search(ada, 'WORK-1');
    check(await addLink(45), 'a merge request is added on the card');
    await shot(ada, '00-card');
    await ada.click('button:has(span:text-is("Split"))');
    check(
      await eventually(() => ada.locator(`.requirement-page a[href="${request}45"]`).isVisible()),
      'and shows where the item is opened as a page',
    );
    check(await addLink(46), 'where another is added');
    await shot(ada, '00-page');
    await asCards(ada);

    // --- Links to a ticket ----------------------------------------------------------
    console.log('\n=== A link to a ticket ===');
    const base = `${appOrigin}/system-design/`;
    const ticketHref = `${base}?workspace=${W}&item=WORK-1`;
    await ada.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const copiedFrom = async (id: string) => {
      await search(ada, id);
      await card(ada, id).locator(`[aria-label="Copy a link to ${id}"]`).click();
      await ada.waitForSelector('[data-copied="copied"]');
      return new URL(await ada.evaluate(() => navigator.clipboard.readText()));
    };
    check(
      (await copiedFrom('WORK-1')).toString() === ticketHref,
      "a workspace ticket's link, copied in a document, is to the ticket in its workspace",
    );
    const requirementHref = (await copiedFrom('REQ-1')).toString();
    check(
      requirementHref === `${base}?doc=${D}&item=REQ-1`,
      "and a requirement's is to it in its document",
    );
    /** The item is open, on screen, and no longer in the address. */
    const arrivedAt = (page: Page, id: string, within = '.app') =>
      eventually(
        async () =>
          (await page
            .locator(`${within} [aria-label="Copy a link to ${id}"]`)
            .first()
            .isVisible()) && !new URL(page.url()).searchParams.has('item'),
      );
    const toastSays = (page: Page, words: RegExp) =>
      eventually(async () => words.test((await page.textContent('.app-toast')) ?? ''));
    const follow = async (page: Page, href: string) => {
      const opened = await page.context().newPage();
      opened.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      await opened.goto(href);
      await ready(opened);
      return opened;
    };

    const atTicket = await follow(ada, ticketHref);
    check(
      await arrivedAt(atTicket, 'WORK-1', '.workspace-page'),
      "followed, it opens the ticket in the workspace's view",
    );
    await shot(atTicket, '01-arrived');
    // "Jump to" (Ctrl+K) in the workspace's view finds the workspace's own.
    await atTicket.click('.store-admin__tab:has-text("Team")');
    const jump = async (page: Page, query: string) => {
      await page.keyboard.press('Control+k');
      await page.fill('.jump-dialog__input', query);
      await page.waitForSelector('.jump-dialog__option');
      await page.keyboard.press('Enter');
    };
    await jump(atTicket, 'work-1');
    check(
      await arrivedAt(atTicket, 'WORK-1', '.workspace-page'),
      "Ctrl+K in the workspace's view goes to a ticket from another tab",
    );
    // From here on this browser starts on the workspace's view.
    await atTicket.click('.workspace-page__landing input');
    await atTicket.close();
    // And the document's Requirements view was left with a filter on.
    await ada.evaluate((docId) => {
      const key = Object.keys(localStorage).find(
        (k) => k.includes(docId) && (localStorage.getItem(k) ?? '').includes('"groupBy"'),
      );
      if (!key) throw new Error('no saved view preferences');
      const prefs = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(key, JSON.stringify({ ...prefs, filter: { statuses: ['done'] } }));
    }, D);
    const atRequirement = await follow(ada, requirementHref);
    check(
      await arrivedAt(atRequirement, 'REQ-1'),
      "a requirement's link shows it even where a saved filter would hide it",
    );
    check(
      (await atRequirement.locator('.workspace-page').count()) === 0,
      'and is not covered by the view this browser starts on',
    );
    await atRequirement.evaluate(() => localStorage.removeItem('system-design:landing'));
    await atRequirement.close();
    const atOldId = await follow(ada, `${base}?doc=${D}&item=TICKET-2`);
    check(
      await arrivedAt(atOldId, 'WORK-1'),
      'a link made before the ticket moved to the workspace still opens it',
    );
    await jump(atOldId, 'Platform Team');
    check(
      await eventually(() => atOldId.locator('.workspace-page').isVisible()),
      "Ctrl+K in a document opens its workspace's view",
    );
    await atOldId.close();
    // One tab from here: each holds several requests open to the store, and a
    // browser allows six at a time to one server over HTTP/1.1, so a second
    // tab waits for the first one's to end.
    await ada.goto('about:blank');
    const atNothing = await follow(ada, `${base}?doc=${D}&item=REQ-999`);
    check(await toastSays(atNothing, /REQ-999 is not here/), 'one to nothing says so');
    check(!atNothing.url().includes('item='), 'and is not tried again on reload');
    await atNothing.close();
    const noTicket = await follow(ada, `${base}?workspace=${W}&item=WORK-999`);
    check(
      await toastSays(noTicket, /WORK-999 is not in Platform Team/),
      'as does one to a ticket the workspace does not have',
    );
    await noTicket.close();

    const outside = await openBrowser();
    const signedOut = await follow(outside, ticketHref);
    check(
      await toastSays(signedOut, /Sign in to open WORK-1/),
      'someone signed out is asked to sign in',
    );
    await signInAs(signedOut, 'vic', ['/auditors']);
    check(
      await arrivedAt(signedOut, 'WORK-1', '.workspace-page'),
      'and having done so arrives at the ticket',
    );
    const stranger = await openBrowser();
    await signInAs(stranger, 'mal', []);
    const refused = await follow(stranger, ticketHref);
    check(
      await toastSays(refused, /WORK-1 cannot be opened/),
      'someone who is not in the workspace is told so',
    );
    check(
      !/Outbox table/.test((await refused.textContent('body')) ?? ''),
      'and is shown nothing of the ticket',
    );
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await store?.stop();
    servers?.stop();
  }
}

run()
  .catch((error) => {
    failures++;
    console.error(error);
  })
  .finally(() => {
    if (failures > 0) console.error(`\n${failures} check(s) failed`);
    else console.log('\nAll item link checks passed.');
    process.exit(failures > 0 ? 1 : 0);
  });
