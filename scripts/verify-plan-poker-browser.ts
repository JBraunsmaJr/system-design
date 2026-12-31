/**
 * Planning poker, in a browser (docs-site guide: Plan > Planning poker).
 *
 * The editor from the dev server and the real store service with the
 * workspace API and a real OIDC provider, each on its own origin. Separate
 * browser contexts are separate people: an owner, an editor and a viewer of
 * a workspace, and someone who is in no workspace at all.
 *
 * What is proved here:
 *   - a document in no workspace is not offered it;
 *   - one person starts a session, a teammate on the Plan tab is told and
 *     joins, and the item one of them chooses is put in front of everyone;
 *   - a vote shows to the others as cast but face down, and the store has
 *     not sent their browsers the number;
 *   - someone who may only view the document can watch but not vote;
 *   - the reveal shows every vote to everyone, and the number settled on
 *     becomes the item's points in everyone's copy;
 *   - the team steps through a queue of unestimated work, shown in full;
 *   - only whoever started the session can reveal or call another round;
 *   - the next item and "Vote again" start clean; leaving and ending work;
 *   - the workspace's own board has a session of its own, for its own tickets.
 *
 * Run with: npx tsx scripts/verify-plan-poker-browser.ts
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
const RELAY_SECRET = 'plan-poker-suite-relay-secret0-0123456789abcdef';
const OUT = process.env.POKER_OUT;
/**
 * The showcase with its open work not yet estimated - as shipped, every
 * ticket has points, which leaves nothing to go through.
 */
function unestimatedShowcase(): string {
  const doc = JSON.parse(readFileSync(resolve('northwind-showcase.json'), 'utf8'));
  const strip = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(strip);
    if (typeof value !== 'object' || value === null) return;
    const item = value as Record<string, unknown>;
    if ('typeId' in item && 'points' in item && item.status !== 'done') delete item.points;
    Object.values(item).forEach(strip);
  };
  strip(doc);
  const path = join(mkdtempSync(join(tmpdir(), 'poker-')), 'northwind-unestimated.json');
  writeFileSync(path, JSON.stringify(doc));
  return path;
}
const FILE = unestimatedShowcase();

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
    /** Opens the workspace's one document, as someone who is in it. */
    const openShared = async (page: Page) => {
      await openLocationMenu(page);
      await openWorkspaceSettings(page, 'Platform Team', 'documents');
      await page.waitForSelector('.trusted-workspace__open');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__open')]);
      await ready(page);
    };
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `poker-${name}.png`) });
    };
    const toPlan = async (page: Page) => {
      await page.click('button:has-text("Plan")');
      await page.waitForSelector('.timeline-view__toolbar');
    };
    /** Asks the store directly, with this person's own sign-in. */
    const ask = (page: Page, method: string, path: string, body?: unknown) =>
      page.evaluate(
        async ({ url, method, body }) => {
          const response = await fetch(url, {
            method,
            credentials: 'include',
            headers: body ? { 'content-type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
          });
          return { status: response.status, text: await response.text() };
        },
        { url: `${theStore.origin}/v2${path}`, method, body },
      );

    const BUTTON = '.timeline-view__poker';
    // Its own button while a session is on, otherwise in the Meetings menu.
    const buttonText = async (page: Page) =>
      ((await page.locator(BUTTON).count()) ? ((await page.textContent(BUTTON)) ?? '') : '').trim();
    const MEETINGS = '.timeline-view__meetings .status-picker__trigger';
    const isOffered = async (page: Page, within = '') => {
      const menu = page.locator(`${within} ${MEETINGS}`);
      if ((await page.locator(`${within} ${BUTTON}`).count()) > 0) return false;
      if ((await menu.count()) === 0) return false;
      await menu.click();
      const offered = await page
        .locator('.status-picker__option:text-is("Planning poker")')
        .count();
      await menu.click();
      return offered === 1;
    };
    const openPoker = async (page: Page, within = '') => {
      await page.waitForSelector(`${within} ${BUTTON}, ${within} ${MEETINGS}`);
      const button = page.locator(`${within} ${BUTTON}`);
      if ((await button.count()) > 0) return button.click();
      await page.click(`${within} ${MEETINGS}`);
      await page.click('.status-picker__option:text-is("Planning poker")');
    };
    const seats = (page: Page) =>
      page.$$eval('.poker-seat', (els) =>
        els.map((el) => ({
          name: el.querySelector('.poker-seat__name')?.textContent ?? '',
          status: el.querySelector('.poker-seat__status')?.textContent ?? '',
          card: el.querySelector('.poker-seat__card')?.textContent ?? '',
        })),
      );
    const seatOf = async (page: Page, name: string) =>
      (await seats(page)).find((seat) => seat.name.startsWith(name));
    const card = (page: Page, value: string) =>
      page.locator(`.poker__deck[aria-label="Your vote"] .poker-card:text-is("${value}")`);

    // --- Outside a workspace -----------------------------------------------------
    console.log('=== Outside a workspace ===');
    const ada = await openBrowser();
    await ada.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await ada.waitForSelector('.react-flow__node');
    await toPlan(ada);
    check(
      (await ada.locator(BUTTON).count()) === 0 && (await ada.locator(MEETINGS).count()) === 0,
      'a document in no workspace is not offered planning poker',
    );

    // --- Setting up: a workspace document and three people -----------------------
    console.log('\n=== A workspace document ===');
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await ada.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await ada.waitForSelector('.react-flow__node');
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const [entry] = await theStore.catalog.listByWorkspace(workspace.workspaceId);
    const at = `/documents/${entry.docId}/poker`;
    for (const [group, role] of [
      ['platform-eng', 'editor'],
      ['/auditors', 'viewer'],
    ] as const) {
      await theStore.workspaces.putGroupMapping({
        workspaceId: workspace.workspaceId,
        group,
        role,
        addedBy: null,
      });
    }
    const ben = await openBrowser();
    await signInAs(ben, 'ben', ['platform-eng']);
    await openShared(ben);
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openShared(vic);
    for (const page of [ada, ben, vic]) await toPlan(page);
    check(
      (await eventually(() => isOffered(ada))) && (await eventually(() => isOffered(ben))),
      'in a workspace the Plan tab offers planning poker',
    );

    // --- Starting and joining ----------------------------------------------------
    console.log('\n=== Starting and joining ===');
    await openPoker(ada);
    await ada.waitForSelector('.poker__lobby');
    check(
      /Nobody is estimating/.test((await ada.textContent('.poker__lobby')) ?? ''),
      'with no session, it says so and offers to start one',
    );
    await ada.click('.poker__lobby button:has-text("Start a session")');
    check(
      await eventually(async () => (await seats(ada)).length === 1),
      'starting one seats the person who started it',
    );
    check(
      await eventually(async () => (await buttonText(ben)) === 'Join planning poker (1)', 8000),
      `a teammate on the Plan tab is told a session is on (${await buttonText(ben)})`,
    );
    await openPoker(ben);
    await ben.waitForSelector('.poker__lobby');
    check(
      /1 person is estimating right now: Ada/.test((await ben.textContent('.poker__lobby')) ?? ''),
      'and who is in it',
    );
    await ben.click('.poker__lobby button:has-text("Join the session")');
    check(
      (await eventually(async () => (await seats(ada)).length === 2)) &&
        (await eventually(async () => (await seats(ben)).length === 2)),
      'joining seats them for both',
    );

    // --- An item on the table ----------------------------------------------------
    console.log('\n=== Choosing an item ===');
    const queueText = async (page: Page) =>
      ((await page.textContent('.poker__queue').catch(() => '')) ?? '').trim();
    check(/Going through/.test(await queueText(ada)), `there is a queue (${await queueText(ada)})`);
    await ada.click('.poker__queue .filter-menu__trigger');
    await ada.click('.filter-menu__option:has-text("All open work")');
    await ada.waitForSelector('.poker__start button');
    const first = ((await ada.textContent('.poker__start button')) ?? '')
      .replace('Start with', '')
      .trim();
    await ada.click('.poker__start button');
    check(
      (await eventually(
        async () => (await ben.textContent('.poker__item-id').catch(() => '')) === first,
      )) && (await ben.locator('.poker__deck .poker-card').count()) === 9,
      `starting the queue puts its first item in front of everyone, with the cards (${first})`,
    );
    check(
      await eventually(async () => /All open work/.test(await queueText(ben))),
      'and everyone is going through the same queue',
    );
    check(
      (await ben.locator('.poker-contents__body').count()) === 1 &&
        (await ben.locator('.poker-contents__facts li').count()) >= 3 &&
        /\d+ left to estimate/.test(await queueText(ben)),
      "the item's description and details are shown in full, with how much is left",
    );
    check(
      (await seatOf(ben, 'Ada'))?.name.includes('host') === true &&
        (await seatOf(ben, 'Ben'))?.name.includes('host') === false &&
        (await ben.locator('button:has-text("Reveal votes")').count()) === 0 &&
        (await ada.locator('button:has-text("Reveal votes")').count()) === 1,
      'whoever started the session hosts it; nobody else is offered the reveal',
    );
    const title = (await ada.textContent('.poker__item-title')) ?? '';
    check(
      title.length > 3 && title === (await ben.textContent('.poker__item-title')),
      `each shows it from their own copy of the document ("${title}")`,
    );

    // --- Voting, hidden ----------------------------------------------------------
    console.log('\n=== Voting ===');
    await card(ada, '5').click();
    check(
      await eventually(async () => (await seatOf(ben, 'Ada'))?.status === 'voted'),
      'a teammate sees that someone has voted',
    );
    const adaAtBen = await seatOf(ben, 'Ada');
    check(adaAtBen?.card === '', 'but not what: their card is face down');
    const sentToBen = await ask(ben, 'GET', at);
    check(
      sentToBen.status === 200 && !/"value":5/.test(sentToBen.text),
      'and the store has not sent their browser the number at all',
    );
    check(
      (await ask(ben, 'PUT', at, { action: 'reveal' })).status === 403 &&
        (await seatOf(ben, 'Ada'))?.card === '',
      'the store refuses a reveal from someone who is not hosting',
    );
    check(
      (await card(ada, '5').getAttribute('aria-pressed')) === 'true',
      'the voter sees their own pick',
    );
    check(
      /1 of 2 voted/.test((await ben.textContent('.poker__progress')) ?? ''),
      'everyone sees how many have voted',
    );

    await openPoker(vic);
    await vic.waitForSelector('.poker__lobby');
    check(
      (await vic.locator('.poker__lobby button').count()) === 0 &&
        (await vic.locator('.poker__deck').count()) === 0 &&
        (await seats(vic)).length === 2,
      'someone who may only view the document can watch, and is offered no way to vote',
    );
    check(
      (await ask(vic, 'PUT', at, { action: 'vote', value: 3 })).status === 403,
      'and the store refuses one who tries anyway',
    );
    await shot(ben, '01-voting');

    await card(ben, '8').click();
    check(
      await eventually(async () =>
        /2 of 2 voted/.test((await ada.textContent('.poker__progress')) ?? ''),
      ),
      'the second vote is counted',
    );

    // --- The reveal --------------------------------------------------------------
    console.log('\n=== Revealing and agreeing ===');
    await ada.click('button:has-text("Reveal votes")');
    check(
      await eventually(
        async () =>
          (await seatOf(ben, 'Ada'))?.card === '5' && (await seatOf(ben, 'Ben'))?.card === '8',
      ),
      'revealing turns every card over, for everyone',
    );
    check(
      await eventually(async () => (await seatOf(vic, 'Ada'))?.card === '5'),
      'the viewer watching included',
    );
    check(
      /Average 6.5, from 5 to 8/.test((await ben.textContent('.poker__summary')) ?? ''),
      `with the spread (${((await ben.textContent('.poker__summary')) ?? '').trim()})`,
    );
    await shot(ben, '02-revealed');
    await ben.click('.poker__deck[aria-label="Agree on"] .poker-card:text-is("8")');
    check(
      (await eventually(async () =>
        /Agreed: 8 pts/.test((await ada.textContent('.poker__decided').catch(() => '')) ?? ''),
      )) &&
        (await eventually(async () =>
          /Agreed: 8 pts/.test((await vic.textContent('.poker__decided').catch(() => '')) ?? ''),
        )),
      'the number one person settles on is shown to everyone',
    );
    check(
      await eventually(
        async () =>
          /Now 8 pts/.test((await ada.textContent('.poker-contents__facts').catch(() => '')) ?? ''),
        15000,
      ),
      "and becomes the item's points, in everyone's copy of the document",
    );

    // --- The next item, and another round ----------------------------------------
    console.log('\n=== Next item, and voting again ===');
    const nextButton = '.poker__actions button:has-text("Next:")';
    const second = ((await ben.textContent(nextButton)) ?? '').replace('Next:', '').trim();
    await ben.click(nextButton);
    check(
      second !== first &&
        (await eventually(
          async () =>
            (await ada.textContent('.poker__item-id').catch(() => '')) === second &&
            (await seats(ada)).every((seat) => seat.status === 'thinking'),
        )),
      `"Next" moves everyone on through the queue, with nobody having voted (${second})`,
    );
    await ben.click('button[aria-label="Previous item"]');
    check(
      await eventually(
        async () => (await ada.textContent('.poker__item-id').catch(() => '')) === first,
      ),
      'the arrow steps back, to look again at what was just agreed',
    );
    await ada.click('button[aria-label="Next item"]');
    check(
      await eventually(
        async () => (await ben.textContent('.poker__item-id').catch(() => '')) === second,
      ),
      'and on again, to the next one with no estimate',
    );
    await ada.click('.poker__queue button:has-text("See the list")');
    check(
      (await ada.locator('.poker-picker__item').count()) > 2 &&
        (await ada.locator('.poker-picker__item.is-current').count()) === 1,
      'the whole queue can be seen as a list, to jump anywhere in it',
    );
    await ada.click('.poker__queue button:has-text("Hide the list")');
    await shot(ada, '03-queue');
    await card(ada, '3').click();
    await card(ben, '3').click();
    await eventually(async () =>
      /2 of 2 voted/.test((await ben.textContent('.poker__progress')) ?? ''),
    );
    await ada.click('button:has-text("Reveal votes")');
    check(
      await eventually(async () =>
        /Everyone said 3 pts/.test(
          (await ada.textContent('.poker__summary').catch(() => '')) ?? '',
        ),
      ),
      'agreement is called out',
    );
    check(
      (await ben.locator('button:has-text("Vote again")').count()) === 0 &&
        (await ask(ben, 'PUT', at, { action: 'revote' })).status === 403,
      'only the host is offered another round, and the store holds to it',
    );
    await ada.click('button:has-text("Vote again")');
    check(
      await eventually(
        async () =>
          (await ben.locator('.poker__deck[aria-label="Your vote"]').count()) === 1 &&
          (await seats(ben)).every((seat) => seat.status === 'thinking'),
      ),
      '"Vote again" clears the table for another round',
    );

    // --- The end of the queue ----------------------------------------------------
    console.log('\n=== Reaching the end ===');
    // The backlog is short: three items in no sprint.
    await ada.click('.poker__queue .filter-menu__trigger');
    await ada.click('.filter-menu__option:has-text("Backlog")');
    await ada.click('button[aria-label="Next item"]');
    let pointed = 0;
    for (; pointed < 5; pointed++) {
      await card(ada, '2').click();
      await ada.click('button:has-text("Reveal votes")');
      await ada.click('.poker__deck[aria-label="Agree on"] .poker-card:text-is("2")');
      const next = ada.locator('.poker__actions button:has-text("Next:")');
      const done = ada.locator('.poker__done');
      await next.or(done).first().waitFor({ timeout: 15000 });
      if ((await done.count()) > 0) break;
      await next.click();
      await ada.waitForSelector('.poker__deck[aria-label="Your vote"]');
    }
    check(
      pointed === 2 &&
        /Nothing left to estimate/.test((await ada.textContent('.poker__done')) ?? ''),
      `after the last item is pointed, an end screen says nothing is left (${pointed + 1} items)`,
    );
    check(
      (await ada.locator('.poker__table').count()) === 0,
      'and the item is no longer on the table',
    );
    check(
      (await eventually(async () => (await ben.locator('.poker__done').count()) === 1, 15000)) &&
        (await eventually(async () => (await vic.locator('.poker__done').count()) === 1, 15000)) &&
        (await ben.locator('.poker__table').count()) === 0,
      'for everyone, the viewer watching included',
    );
    await shot(ada, '04-done');
    await ada.click('.poker__queue button:has-text("See the list")');
    check(
      (await ada.locator('.poker-picker__item').count()) === 3 &&
        (await ada.locator('.poker__done').count()) === 0,
      'the list is still there, to estimate something again',
    );
    await ada.click('.poker__queue button:has-text("Hide the list")');

    // --- Leaving and ending ------------------------------------------------------
    console.log('\n=== Leaving and ending ===');
    await ben.click('.poker-modal__footer button:has-text("Leave")');
    check(
      (await eventually(async () => (await seats(ada)).length === 1)) &&
        (await ben.locator('.poker-modal').count()) === 0,
      'someone who leaves is gone from the table',
    );
    check(
      await eventually(async () => (await buttonText(ben)) === 'Join planning poker (1)'),
      'and is offered the way back in',
    );
    await ada.click('button:has-text("End for everyone")');
    check(
      (await eventually(() => isOffered(ben), 8000)) &&
        (await eventually(async () => (await vic.locator('.poker-seat').count()) === 0, 8000)),
      'ending it ends it for everyone',
    );

    // --- The workspace's own board -------------------------------------------------
    console.log("\n=== On the workspace's board ===");
    const work = `/workspaces/${workspace.workspaceId}/poker`;
    const toWorkspaceBoard = async (page: Page) => {
      if (await page.locator('.poker').count()) await page.keyboard.press('Escape');
      await page.click('.location-switcher__workspace-view');
      await page.waitForSelector('.workspace-page');
      await page.click('.workspace-page .store-admin__tab:has-text("Tickets")');
      await page.waitForSelector('.workspace-page .requirements-view__search-input');
    };
    const onBoard = (page: Page) =>
      page.click('.workspace-page .store-admin__tab:has-text("Board")');
    const workButton = (page: Page) => page.locator(`.workspace-page ${BUTTON}`);
    await toWorkspaceBoard(ada);
    await ada.click('.workspace-page .add-item-dropdown__primary-btn');
    await ada.waitForSelector('.workspace-page [data-requirement-id]');
    const own = await ada.getAttribute(
      '.workspace-page [data-requirement-id]',
      'data-requirement-id',
    );
    await onBoard(ada);
    await openPoker(ada, '.workspace-page');
    check(
      /everyone else in this workspace/.test((await ada.textContent('.poker__lobby')) ?? ''),
      'the workspace view offers planning poker on its board',
    );
    await ada.click('.poker__lobby button:has-text("Start a session")');
    check(
      await eventually(async () => (await seats(ada)).length === 1),
      'and a session can be started there',
    );
    check(
      (await isOffered(ben)) && /"live":false/.test((await ask(ben, 'GET', at)).text),
      'it is not a session of the document',
    );
    await toWorkspaceBoard(ben);
    await onBoard(ben);
    check(
      await eventually(
        async () => (await workButton(ben).textContent())?.trim() === 'Join planning poker (1)',
      ),
      "a teammate on the workspace's board is told of it",
    );
    await workButton(ben).click();
    await ben.click('.poker__lobby button:has-text("Join the session")');
    await ada.click('.poker__queue .filter-menu__trigger');
    await ada.click('.filter-menu__option:has-text("All open work")');
    await ada.click('.poker__start button');
    check(
      await eventually(
        async () => (await ben.textContent('.poker__item-id').catch(() => '')) === own,
      ),
      `what they estimate is the workspace's own ticket (${own})`,
    );
    await card(ada, '3').click();
    await card(ben, '3').click();
    check(
      (await eventually(async () => (await seatOf(ben, 'Ada'))?.status === 'voted')) &&
        !/"me":false[^}]*"value":3/.test((await ask(ben, 'GET', work)).text),
      'with votes hidden there too',
    );
    await shot(ben, '06-workspace-board');
    await ada.click('button:has-text("Reveal votes")');
    await ada.click('.poker__deck[aria-label="Agree on"] .poker-card:text-is("3")');
    await ada.click('button:has-text("End for everyone")');
    await eventually(async () => (await ben.locator('.poker-seat').count()) === 0);
    await ben.keyboard.press('Escape');
    check(
      await eventually(async () =>
        /3 pts/.test(
          (await ben
            .locator(`.workspace-page .pi-board-item:has(.pi-board-item__id:text-is("${own}"))`)
            .first()
            .textContent()) ?? '',
        ),
      ),
      "and the number agreed is on the ticket, on everyone's board",
    );

    const out = await openBrowser();
    await signInAs(out, 'zed', []);
    check(
      (await ask(out, 'GET', at)).status === 404 && (await ask(out, 'GET', work)).status === 404,
      'someone outside the workspace learns nothing of it',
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
  console.log('\nAll planning poker checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
