/**
 * Tickets that belong to a workspace, in a real browser against a real
 * store:
 *
 *  - a document's ticket is moved to the workspace: it gets an id of the
 *    workspace's, its old id still finds it, and what was said about it
 *    moves to the workspace's comments;
 *  - another document adds it, and a change made there shows in the first;
 *  - a new ticket is made in the workspace from a document;
 *  - someone who may only view sees it and is not offered the move;
 *  - an owner chooses what the workspace's ids start with;
 *  - people talk about a ticket in the workspace's own view, also someone who
 *    may only view, and deleting a ticket there takes what was said with it;
 *  - the workspace's own view shows all of it, makes tickets with no
 *    document, breaks its objectives down into their epics and tickets, and
 *    can be where the notebook opens.
 *
 * Run with: npx tsx scripts/verify-workspace-tickets-browser.ts
 * TICKETS_OUT names a directory to save screenshots in.
 */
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
import { itemRow, itemDetail, openItem } from './lib/requirementsTable';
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
const RELAY_SECRET = 'workspace-tickets-suite-secret-0123456789abcdef';
const OUT = process.env.TICKETS_OUT;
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
    /** What `read` gives once it gives something, or null if it never does. */
    const eventuallyValue = async <T>(read: () => Promise<T | null>, ms = 20000) => {
      const until = Date.now() + ms;
      for (;;) {
        const value = await read();
        if (value !== null || Date.now() > until) return value;
        await sleep(250);
      }
    };
    const toRequirements = async (page: Page) => {
      await page.click('button:has-text("Requirements")');
      await page.waitForSelector('.requirements-view__search-input');
    };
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
      if (OUT) await page.screenshot({ path: join(OUT, `tickets-${name}.png`) });
    };
    const api = <T>(page: Page, method: string, path: string, body?: unknown) =>
      page.evaluate(
        async ([url, verb, sent]) => {
          const response = await fetch(url as string, {
            method: verb as string,
            credentials: 'include',
            headers: sent === undefined ? {} : { 'content-type': 'application/json' },
            body: sent === undefined ? undefined : JSON.stringify(sent),
          });
          return response.json();
        },
        [`${theStore.origin}/v2${path}`, method, body] as const,
      ) as Promise<T>;
    type Comments = { comments: { items: { itemId: string; text: string }[] } };

    // --- Promotion ---------------------------------------------------------------
    console.log('=== A ticket is moved to the workspace ===');
    const ada = await openBrowser();
    // What the last question said, and whether it is answered yes.
    let asked = '';
    let agrees = true;
    ada.on('dialog', (dialog) => {
      asked = dialog.message();
      void (agrees ? dialog.accept() : dialog.dismiss());
    });
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await addToWorkspace(ada, SHOWCASE);
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const W = workspace.workspaceId;
    const documents = await api<{ documents: { docId: string }[] }>(
      ada,
      'GET',
      `/workspaces/${W}/documents`,
    );
    const D = documents.documents[0].docId;
    await api(ada, 'POST', `/documents/${D}/comments`, {
      itemId: 'TICKET-2',
      text: 'Is the relay idempotent?',
      kind: 'needs-resolution',
    });
    await toRequirements(ada);
    await search(ada, 'TICKET-2');
    await ada.click('button[aria-pressed]:has-text("Select")');
    await ada.click('[aria-label="Select TICKET-2"]');
    const move = ada.locator('.bulk-edit-bar button:has-text("Move to workspace")');
    check(
      await eventually(async () => (await move.count()) === 1 && (await move.isEnabled())),
      'with a ticket selected, it can be moved to the workspace',
    );
    await move.click();
    check(
      await eventually(async () => (await cardIds(ada)).includes('WORK-1')),
      'it gets the next id of the workspace, and its old id still finds it',
    );
    check(!(await cardIds(ada)).includes('TICKET-2'), 'under its old id it is gone');
    check(
      (await card(ada, 'WORK-1')
        .locator('.workspace-badge[data-workspace-item="live"]')
        .count()) === 1,
      'and it is marked as the workspace\u2019s',
    );
    check(
      /Outbox table/.test((await card(ada, 'WORK-1').textContent()) ?? ''),
      'with the title it had',
    );
    await shot(ada, '01-promoted');
    check(
      await eventually(async () => {
        const there = await api<Comments>(ada, 'GET', `/workspaces/${W}/work/comments`);
        const here = await api<Comments>(ada, 'GET', `/documents/${D}/comments`);
        return (
          there.comments.items.some(
            (c) => c.itemId === 'WORK-1' && c.text === 'Is the relay idempotent?',
          ) && here.comments.items.every((c) => c.itemId !== 'TICKET-2')
        );
      }),
      'what was said about it moved to the workspace\u2019s comments',
    );
    await ada.click('button[aria-pressed]:has-text("Select")');

    // --- Another document --------------------------------------------------------
    console.log('\n=== Another document uses it ===');
    const second = await openBrowser();
    await signInAs(second, 'ada', [ADMIN_GROUP]);
    await addToWorkspace(second, SHOWCASE);
    await toRequirements(second);
    await second.click('[aria-label="Add tickets from the workspace"]');
    await second.waitForSelector('.workspace-items');
    check(
      await eventually(
        async () => (await second.locator('.workspace-items__row').count()) === 1,
        30000,
      ),
      'the workspace\u2019s ticket is offered to a document that does not have it',
    );
    await shot(second, '02-picker');
    await second.click('.workspace-items__row input[type="checkbox"]');
    await second.click('.workspace-items button:has-text("Add 1 to this document")');
    await search(second, 'WORK-1');
    check(
      await eventually(
        async () =>
          (await card(second, 'WORK-1')
            .locator('.workspace-badge[data-workspace-item="live"]')
            .count()) === 1,
      ),
      'added, it shows there as the workspace\u2019s, beside the document\u2019s own TICKET-2',
    );
    // Its text says "Part of #EPIC-2.": the first document's, though this
    // one has an EPIC-2 of its own.
    const reference = (await openItem(second, 'WORK-1')).locator('.requirement-body a', {
      hasText: '#EPIC-2',
    });
    check(
      await eventually(
        async () => (await reference.getAttribute('href')) === `?doc=${D}&item=EPIC-2`,
      ),
      'what its text refers to is a link into the document it came from',
    );
    const [opened] = await Promise.all([second.context().waitForEvent('page'), reference.click()]);
    // The two tabs share the browser's six HTTP/1.1 connections to this
    // store, and headless Chromium calls both visible, so the first one's
    // held reads would leave none for the document to arrive on.
    const secondHref = second.url();
    await second.goto('about:blank');
    check(
      await eventually(
        async () =>
          new URL(opened.url()).searchParams.get('doc') === D &&
          (await cardIds(opened)).includes('EPIC-2') &&
          !opened.url().includes('item='),
        30000,
      ),
      'which opens that document on the item',
    );
    await opened.close();
    await second.goto(secondHref);
    await ready(second);
    await toRequirements(second);
    await search(second, 'WORK-1');
    await search(ada, 'WORK-1');
    check(
      (await (
        await openItem(ada, 'WORK-1')
      )
        .locator('.requirement-body__ref-link', { hasText: '#EPIC-2' })
        .count()) === 1,
      'and in that document it is an ordinary reference still',
    );
    await card(second, 'WORK-1').locator('.status-picker__trigger').nth(1).click();
    await second.click('.status-picker__option:has-text("In Progress")');
    await search(ada, 'WORK-1');
    check(
      await eventually(
        async () =>
          /In Progress/.test(
            (await card(ada, 'WORK-1').locator('.status-picker__trigger').nth(1).textContent()) ??
              '',
          ),
        30000,
      ),
      'a change of status made there shows in the first document',
    );
    type Recorded = {
      history: { items: { itemId: string; field: string; to?: string; by: { name: string } }[] };
    };
    check(
      await eventually(async () =>
        (await api<Recorded>(second, 'GET', `/workspaces/${W}/work/history`)).history.items.some(
          (entry) =>
            entry.itemId === 'WORK-1' &&
            entry.field === 'status' &&
            entry.to === 'in-progress' &&
            entry.by.name.length > 0,
        ),
      ),
      'and the store has recorded it, with who made it',
    );

    console.log('\n=== A new ticket of the workspace ===');
    await second.click('[aria-label="Add tickets from the workspace"]');
    await second.waitForSelector('.workspace-items');
    await second.fill('[aria-label="Title of a new workspace ticket"]', 'Rotate the signing keys');
    await second.click('.workspace-items__new button[type="submit"]');
    await search(second, 'WORK-2');
    check(
      await eventually(async () =>
        /Rotate the signing keys/.test((await card(second, 'WORK-2').textContent()) ?? ''),
      ),
      'made from a document, it has the workspace\u2019s next id and is in that document',
    );
    await search(ada, 'WORK-2');
    check((await cardIds(ada)).length === 0, 'and not in a document that did not ask for it');

    // --- A viewer ----------------------------------------------------------------
    console.log('\n=== Someone who may only view ===');
    await theStore.workspaces.putGroupMapping({
      workspaceId: W,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openLocationMenu(vic);
    await openWorkspaceSettings(vic, 'Platform Team', 'documents');
    await vic.waitForSelector('.trusted-workspace__open');
    check(
      /WORK-3/.test((await vic.textContent('.workspace-settings')) ?? '') &&
        (await vic.locator('#workspace-ticket-prefix').count()) === 0,
      'is told the next id, and is not offered the prefix',
    );
    await Promise.all([vic.waitForNavigation(), vic.click('.trusted-workspace__open')]);
    await ready(vic);
    await toRequirements(vic);
    await search(vic, 'WORK-');
    check(
      await eventually(
        async () => (await card(vic, 'WORK-1').locator('.workspace-badge').count()) === 1,
      ),
      'sees the workspace\u2019s ticket',
    );
    check(
      (await vic.locator('button[aria-pressed]:has-text("Select")').count()) === 0 &&
        (await vic.locator('button:has-text("Move to workspace")').count()) === 0,
      'and is not offered moving anything there',
    );

    // --- The prefix --------------------------------------------------------------
    console.log('\n=== The ids\u2019 prefix ===');
    await openLocationMenu(ada);
    await openWorkspaceSettings(ada, 'Platform Team');
    await ada.waitForSelector('#workspace-ticket-prefix');
    await ada.fill('#workspace-ticket-prefix', 'plat');
    await ada.click('form:has(#workspace-ticket-prefix) button[type="submit"]');
    check(
      await eventually(async () =>
        /PLAT-3/.test((await ada.textContent('.workspace-settings')) ?? ''),
      ),
      'an owner changes it, and the next ticket will be PLAT-3',
    );
    await shot(ada, '03-prefix');

    // --- An epic and what is under it ---------------------------------------------
    console.log('\n=== An epic takes its tickets along ===');
    await ada.keyboard.press('Escape');
    await search(ada, 'EPIC-2');
    await ada.click('button[aria-pressed]:has-text("Select")');
    await ada.click('[aria-label="Select EPIC-2"]');
    // Both questions are answered yes: the epic, and the tickets under it.
    await ada.click('.bulk-edit-bar button:has-text("Move to workspace")');
    await ada.click('button[aria-pressed]:has-text("Select")');
    await search(ada, 'PLAT-');
    check(
      await eventually(async () => (await cardIds(ada)).includes('PLAT-3')),
      'the epic gets an id with the new prefix',
    );
    const movedAlong = (await cardIds(ada)).filter((id) => id.startsWith('PLAT-')).length;
    check(movedAlong > 1, `and the work items under it went with it (${movedAlong - 1})`);
    check(
      (await card(ada, 'PLAT-3').locator('.workspace-badge__left').count()) === 0,
      'so none of them is left behind in the document',
    );
    const marks = await ada.$$eval('.requirements-table__id .workspace-badge', (badges) =>
      badges.map((badge) => Math.round(badge.getBoundingClientRect().left)),
    );
    check(
      marks.length > 1 && new Set(marks).size === 1,
      `what marks them is beside their ids, one under the other (${marks.join()})`,
    );
    await shot(ada, '03-marks');
    check(
      /Workspace/.test(
        (await (await openItem(ada, 'PLAT-3')).locator('.workspace-badge').textContent()) ?? '',
      ),
      'and an open one says it in words',
    );
    await shot(ada, '03-marks-open');
    await itemRow(ada, 'PLAT-3').locator('.requirements-table__title').click();
    await search(second, 'WORK-1');
    await openItem(second, 'WORK-1');
    check(
      await eventually(async () =>
        /workspace=.*item=PLAT-3$/.test(
          (await itemDetail(second, 'WORK-1')
            .locator('.requirement-body a', { hasText: '#PLAT-3' })
            .getAttribute('href', { timeout: 1000 })
            .catch(() => null)) ?? '',
        ),
      ),
      'a ticket moved earlier names the epic by its new id, linked even where the document lacks it',
    );

    // --- The workspace's own view --------------------------------------------------
    console.log('\n=== The workspace view ===');
    const openWorkspacePage = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await page.click('.location-menu__workspace-page');
      await page.waitForSelector('.workspace-page');
    };
    const pageIds = (page: Page) =>
      page.$$eval('.workspace-page [data-requirement-id]', (rows) => [
        ...new Set(rows.map((row) => row.getAttribute('data-requirement-id') ?? '')),
      ]);
    // The button beside the workspace's name is the short way there.
    await ada.click('.location-switcher__workspace-view');
    await ada.waitForSelector('.workspace-page');
    check(true, 'Workspace view in the toolbar opens it');
    await ada.click('.workspace-page__close');
    await ada.waitForSelector('.workspace-page', { state: 'detached' });
    await openWorkspacePage(ada);
    check(
      await eventually(async () => {
        const ids = await pageIds(ada);
        return ids.includes('WORK-1') && ids.includes('WORK-2') && ids.includes('PLAT-3');
      }),
      'shows every ticket the workspace has, whichever document uses it',
    );
    check(
      (await pageIds(ada)).every((id) => /^(WORK|PLAT)-\d+$/.test(id)),
      "and nothing of a document's own",
    );
    const before = (await pageIds(ada)).length;
    check(
      /New Ticket/.test(
        (await ada.textContent('.workspace-page .add-item-dropdown__primary-label')) ?? '',
      ),
      'what can be made there is work and epics',
    );
    // One click makes one ticket: the row is waited for before trying again,
    // which is only needed while no id has arrived from the store yet.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await ada.click('.workspace-page .add-item-dropdown__primary-btn');
      let shown = false;
      for (let waited = 0; waited < 20 && !shown; waited += 1) {
        await sleep(250);
        shown = (await pageIds(ada)).length > before;
      }
      if (shown) break;
    }
    const made = (await pageIds(ada)).filter((id) => id.startsWith('PLAT-')).length;
    check(
      (await pageIds(ada)).length === before + 1 && made > 0,
      "a ticket made there takes the workspace's next id, with no document",
    );
    {
      // A second tab the store gives no ids to, so nothing can be made in it.
      const early = await ada.context().newPage();
      await early.route('**/work/ids', (route) =>
        route.request().method() === 'POST' ? route.abort() : route.continue(),
      );
      await early.goto(`${appOrigin}/system-design/`);
      await ready(early);
      if ((await early.locator('.workspace-page').count()) === 0) await openWorkspacePage(early);
      const searchBox = early.locator('.workspace-page .requirements-view__search-input');
      await searchBox.fill('WORK-1');
      await early.click('.workspace-page .add-item-dropdown__primary-btn');
      check(
        await eventually(async () => (await early.locator('text="Not created yet"').count()) > 0),
        'with no id from the store yet, adding a ticket says it was not created',
      );
      check((await searchBox.inputValue()) === 'WORK-1', 'and leaves the search as it was');
      await early.close();
    }
    await shot(ada, '04-workspace-tickets');
    await ada.click('.workspace-page .store-admin__tab:has-text("Board")');
    check(
      await eventually(
        async () =>
          (await ada.locator('.workspace-page .pi-board-column .pi-board-item').count()) > 0,
      ),
      "its board has the workspace's sprints with its tickets in them",
    );
    await shot(ada, '05-workspace-board');
    // WORK-1 was moved on its own, before the epic it is under: PLAT-3.
    const section = (name: string) =>
      ada.locator(`.workspace-page [data-breakdown-objective="${name}"]`);
    await ada.click('.workspace-page .store-admin__tab:has-text("Breakdown")');
    await ada.click('.workspace-page .breakdown__toolbar .filter-menu__trigger');
    await ada.click('text="Show all program increments"');
    await ada.keyboard.press('Escape');
    await ada.click('.workspace-page button:text-is("Unfold all")');
    check(
      await eventually(
        async () =>
          (await section('untied')
            .locator('.breakdown-group:has-text("PLAT-3") [data-breakdown-item="WORK-1"]')
            .count()) === 1,
      ),
      'its Breakdown tab has the epic with its tickets, one moved before it included',
    );
    await ada.click('.workspace-page button:text-is("Objective")');
    await ada.waitForSelector('.requirement-detail-modal');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    const objectiveId = await ada
      .locator('.workspace-page [data-breakdown-objective]')
      .first()
      .getAttribute('data-breakdown-objective');
    check(/^PLAT-\d+$/.test(objectiveId ?? ''), `an objective is made there (${objectiveId})`);
    await ada.click(`[aria-label^="Link an epic to ${objectiveId}"]`);
    await ada.click('[role="menuitemradio"]:has-text("PLAT-3")');
    check(
      await eventually(
        async () =>
          (await section(objectiveId!).locator('[data-breakdown-item="WORK-1"]').count()) === 1,
      ),
      'and an epic linked to it moves under it with its tickets',
    );
    check(
      await eventually(async () => (await ada.locator('.workspace-page [data-edge]').count()) > 0),
      'with the lines between them',
    );
    await shot(ada, '05-workspace-breakdown');
    await ada.click('.workspace-page .store-admin__tab:has-text("Team")');
    await ada.waitForSelector('.workspace-page .team-view');
    await ada.click('.workspace-page .team-view__header-action');
    await ada.fill(
      '.workspace-page .member-form-card input[placeholder="e.g. Alex Smith"]',
      'Wren Shared',
    );
    await ada.click('.workspace-page .member-form-card button[type="submit"]');
    check(
      await eventually(async () =>
        (
          await ada.$$eval('.workspace-page .team-member-card__name-input', (inputs) =>
            inputs.map((input) => (input as HTMLInputElement).value),
          )
        ).includes('Wren Shared'),
      ),
      'its Team tab holds the workspace team, and a member can be added there',
    );
    await shot(ada, '05-workspace-team');
    await ada.click('.workspace-page .store-admin__tab:has-text("Demos")');
    await ada.waitForSelector('.workspace-page button:has-text("New demo")', { timeout: 30000 });
    await ada.click('.workspace-page button:has-text("New demo")');
    const scenarioOptions = await eventuallyValue(async () => {
      const labels = await ada.$$eval(
        '.workspace-page select[aria-label="Add a scenario"] option',
        (options) => options.map((option) => option.textContent ?? ''),
      );
      return labels.length > 1 ? labels : null;
    });
    check(
      (scenarioOptions ?? []).some((label) => label.startsWith('Northwind Commerce Platform: ')),
      `its Demos tab offers the scenarios of the workspace's documents (${(scenarioOptions ?? []).length - 1})`,
    );
    await ada.selectOption('.workspace-page select[aria-label="Add a scenario"]', { index: 1 });
    check(
      await eventually(
        async () =>
          (await ada.locator('.workspace-page .demo-scenario .react-flow__node').count()) > 0,
        20000,
      ),
      "and a scenario added to a workspace demo is drawn on its own document's diagram",
    );
    await sleep(1500);
    await shot(ada, '05-workspace-demos');
    await ada.click('.workspace-page .store-admin__tab:has-text("Documents")');
    check(
      await eventually(async () => (await ada.locator('.workspace-page__document').count()) === 2),
      'and lists its documents',
    );
    await ada.click('.workspace-page__landing input');
    await ada.reload();
    await ready(ada);
    check(
      await eventually(async () => (await ada.locator('.workspace-page').count()) === 1),
      'chosen to, the notebook opens on the workspace view',
    );
    const otherDoc = new URL(second.url()).searchParams.get('doc');
    const startHref = ada.url();
    await ada.click('.workspace-page .store-admin__tab:has-text("Documents")');
    await ada.waitForSelector('.workspace-page__document');
    for (const button of await ada.locator('.workspace-page__document').all()) {
      await Promise.all([
        ada.waitForEvent('domcontentloaded', { timeout: 5000 }).catch(() => null),
        button.click(),
      ]);
      if (new URL(ada.url()).searchParams.get('doc') === otherDoc) break;
      // That was the document already open, which only closes the view.
      await openWorkspacePage(ada);
      await ada.click('.workspace-page .store-admin__tab:has-text("Documents")');
    }
    await ready(ada);
    await sleep(1500);
    check(
      new URL(ada.url()).searchParams.get('doc') === otherDoc &&
        (await ada.locator('.workspace-page').count()) === 0,
      'and a document clicked there still opens, not the workspace view again',
    );
    await ada.goto(startHref);
    await ready(ada);
    check(
      await eventually(async () => (await ada.locator('.workspace-page').count()) === 1),
      'while the next start is on the workspace view',
    );
    await ada.click('.workspace-page__landing input');
    await ada.click('.workspace-page__close');
    check(
      (await ada.locator('.workspace-page').count()) === 0,
      'which closes back to the document',
    );
    await ada.click('button[title^="Plan"]');
    await ada.click('.plan-nav__item:has-text("Team")');
    check(
      await eventually(async () =>
        (
          await ada.$$eval('.team-member-card__name-input', (inputs) =>
            inputs.map((input) => (input as HTMLInputElement).value),
          )
        ).includes('Wren Shared'),
      ),
      "and the document's Team page shows the member added in the workspace view",
    );
    await ada.reload();
    await ready(ada);
    await sleep(1500);
    check(
      (await ada.locator('.workspace-page').count()) === 0,
      'unchosen, it opens on the document again',
    );

    await openWorkspacePage(vic);
    check(
      await eventually(async () => (await pageIds(vic)).includes('WORK-1')),
      'someone who may only view sees it too',
    );
    check(
      await eventually(async () =>
        /View only/.test((await vic.textContent('.workspace-page header')) ?? ''),
      ),
      'and is told it is view only',
    );
    check(
      (await vic.locator('.workspace-page .add-item-dropdown').count()) === 0,
      'and is not offered adding to it',
    );

    await vic.click('.workspace-page .store-admin__tab:has-text("Breakdown")');
    check(
      await eventually(
        async () => (await vic.locator('.workspace-page .breakdown-section').count()) > 0,
      ),
      'they see the breakdown',
    );
    check(
      (await vic
        .locator(
          '.workspace-page button:text-is("Objective"), .workspace-page [aria-label^="Link "]',
        )
        .count()) === 0,
      'and are not offered changing it',
    );

    // --- Comments in the workspace view ---------------------------------------------
    console.log('\n=== Comments in the workspace view ===');
    const toTickets = async (page: Page) => {
      await page.click('.workspace-page .store-admin__tab:has-text("Tickets")');
      await page.waitForSelector('.workspace-page .requirements-view__search-input');
    };
    /** A ticket opened in the view: its comments are there. */
    const VIEW = '.workspace-page';
    const ticket = (page: Page, id: string) => itemDetail(page, id, VIEW);
    const says = (page: Page, id: string, text: string) =>
      eventually(async () =>
        ((await ticket(page, id).locator('.item-comments').textContent()) ?? '').includes(text),
      );
    const workComments = async () =>
      (await api<Comments>(ada, 'GET', `/workspaces/${W}/work/comments`)).comments.items;

    await openWorkspacePage(ada);
    await toTickets(ada);
    await toTickets(vic);
    for (const page of [ada, vic]) await openItem(page, 'WORK-1', VIEW);
    check(
      await says(ada, 'WORK-1', 'Is the relay idempotent?'),
      'what was said about a ticket in a document shows on it',
    );
    await ticket(vic, 'WORK-1')
      .locator('.item-comments__composer textarea')
      .fill('Said by a viewer, with no document.');
    await ticket(vic, 'WORK-1').locator('button[type="submit"]').click();
    check(
      await says(ada, 'WORK-1', 'Said by a viewer, with no document.'),
      'someone who may only view can comment, and it arrives for the others',
    );
    check(
      (await workComments()).some(
        (c) => c.itemId === 'WORK-1' && c.text === 'Said by a viewer, with no document.',
      ),
      'and it is kept with the workspace',
    );
    check(
      (await ticket(vic, 'WORK-1').locator('.item-comments__delete').count()) === 0 &&
        (await ticket(ada, 'WORK-1').locator('.item-comments__delete').count()) > 0,
      'only someone who may edit can delete comments',
    );
    await ticket(ada, 'WORK-1').locator('button:has-text("Reply")').first().click();
    await ticket(ada, 'WORK-1').locator('textarea[aria-label="Reply"]').fill('It is now.');
    await ticket(ada, 'WORK-1').locator('textarea[aria-label="Reply"]').press('Control+Enter');
    check(await says(vic, 'WORK-1', 'It is now.'), 'a reply arrives too');
    await ticket(ada, 'WORK-1').locator('button:has-text("Resolve")').first().click();
    check(
      await eventually(
        async () =>
          (await ticket(vic, 'WORK-1').locator('.item-comments__thread.is-resolved').count()) === 1,
      ),
      'and a thread that needed resolution can be resolved',
    );
    await shot(ada, '06-workspace-comments');

    await ada.click('.workspace-page .store-admin__tab:has-text("Board")');
    await ada.locator('.pi-board-item:has(.pi-board-item__id:text-is("WORK-1"))').first().click();
    check(
      await eventually(async () =>
        (
          (await ada.locator('.requirement-detail-modal .item-comments').textContent()) ?? ''
        ).includes('Said by a viewer, with no document.'),
      ),
      'a ticket opened from the board shows them as well',
    );
    await shot(ada, '06-workspace-board-comments');
    await ada.keyboard.press('Escape');
    await toTickets(ada);

    const known = await pageIds(ada);
    await ada.click('.workspace-page .add-item-dropdown__primary-btn');
    const short = await eventuallyValue(
      async () => (await pageIds(ada)).find((id) => !known.includes(id)) ?? null,
    );
    await ticket(ada, short!)
      .locator('.item-comments__composer textarea')
      .fill('Goes with the ticket.');
    await ticket(ada, short!).locator('.item-comments__composer button[type="submit"]').click();
    await openItem(vic, short!, VIEW);
    check(await says(vic, short!, 'Goes with the ticket.'), 'a new ticket can be commented on');

    check(
      (await ticket(vic, short!).locator('.requirement-item__delete').count()) === 0,
      'someone who may only view is not offered deleting it',
    );
    asked = '';
    agrees = false;
    await ticket(ada, short!).locator('.requirement-item__delete').click();
    await sleep(800);
    check(
      /comment will be deleted with it/.test(asked) &&
        (await pageIds(ada)).includes(short!) &&
        (await workComments()).some((c) => c.itemId === short),
      'deleting it says its comment goes too, and saying no keeps both',
    );
    agrees = true;
    await ticket(ada, short!).locator('.requirement-item__delete').click();
    check(
      await eventually(
        async () =>
          !(await pageIds(ada)).includes(short!) &&
          (await workComments()).every((c) => c.itemId !== short),
      ),
      'saying yes deletes both',
    );
    await ada.click('.workspace-page__close');

    // --- Automation ---------------------------------------------------------------
    console.log('\n=== A service account ===');
    check(
      (await vic.locator('.workspace-automation').count()) === 0,
      'someone who may only view is shown no service accounts',
    );
    await openLocationMenu(ada);
    await openWorkspaceSettings(ada, 'Platform Team', 'automation');
    await ada.waitForSelector('.workspace-automation');
    check(
      /\/v2\/workspaces\/[^/]+\/automation\/items$/.test(
        ((await ada.textContent('[data-automation-url]')) ?? '').trim(),
      ),
      'the settings show the address a pipeline calls',
    );
    await ada.fill('#service-account-name', 'CI');
    await ada.check('form:has(#service-account-name) label:has-text("Set status") input');
    await ada.click('form:has(#service-account-name) button[type="submit"]');
    await ada.waitForSelector('.workspace-automation__token-value');
    const token = ((await ada.textContent('.workspace-automation__token-value')) ?? '').trim();
    check(
      /^nbk_[0-9a-f]{12}_/.test(token),
      'an owner makes a service account and is shown its token',
    );
    await shot(ada, '06-automation');
    await ada.click('.workspace-automation__token button:has-text("Done")');
    check(
      !((await ada.textContent('.workspace-settings')) ?? '').includes(token),
      'which is not shown again',
    );
    // Saved to the store first, then shown as chosen.
    const allowDone = ada.locator(
      '[aria-label="Statuses automation may set"] label:has-text("Done") input',
    );
    await allowDone.click();
    check(await eventually(() => allowDone.isChecked()), 'and chooses a status automation may set');
    const asPipeline = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(
        `${theStore.origin}/v2/workspaces/${W}/automation/items/${path}`,
        {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );
      return response.status;
    };
    check(
      await eventually(
        async () => (await asPipeline('PUT', 'WORK-1/status', { status: 'done' })) === 200,
      ),
      'a pipeline carrying the token sets a ticket to a status the workspace allows',
    );
    check(
      (await asPipeline('PUT', 'WORK-1/status', { status: 'todo' })) === 403,
      'and to no other',
    );
    check(
      (await asPipeline('POST', 'WORK-1/links', {
        url: 'https://github.com/acme/api/pull/7',
      })) === 201,
      'and adds a pull request link',
    );
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.workspace-settings', { state: 'detached' });
    await toRequirements(ada);
    await search(ada, 'WORK-1');
    check(
      await eventually(
        async () =>
          /Done/.test(
            (await card(ada, 'WORK-1').locator('.status-picker__trigger').nth(1).textContent()) ??
              '',
          ),
        30000,
      ),
      'the status shows in the editor without anyone reloading',
    );
    check(
      await eventually(async () =>
        (await api<Recorded>(ada, 'GET', `/workspaces/${W}/work/history`)).history.items.some(
          (entry) =>
            entry.itemId === 'WORK-1' && entry.to === 'done' && entry.by.name === 'CI (automation)',
        ),
      ),
      'and the history says the service account made the change',
    );
    await ada.click('button[title^="Plan"]');
    await ada.waitForSelector('.pi-board-column');
    // Finished, in a sprint that is over: folded away.
    await showFinished(ada);
    await ada.locator('.pi-board-item:has-text("WORK-1")').first().click();
    await ada.waitForSelector('.requirement-detail-modal');
    check(
      await eventually(async () =>
        /acme\/api #7/.test((await ada.textContent('.requirement-detail-modal .item-links')) ?? ''),
      ),
      'the pull request shows on the ticket',
    );
    await shot(ada, '07-linked');
    await ada.keyboard.press('Escape');
    await openLocationMenu(ada);
    await openWorkspaceSettings(ada, 'Platform Team', 'automation');
    await ada.waitForSelector('.workspace-automation');
    await ada.click('[aria-label="Revoke CI"]');
    await ada.click('.workspace-automation button:has-text("Revoke CI")');
    check(
      await eventually(async () => (await asPipeline('GET', 'WORK-1')) === 401),
      'revoked, its token opens nothing',
    );
    check(
      await eventually(async () =>
        /Revoked: CI/.test((await ada.textContent('.workspace-automation')) ?? ''),
      ),
      'and the account is listed as revoked',
    );

    // --- Everything at once --------------------------------------------------------
    console.log('\n=== Moving all of a document’s tickets ===');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.workspace-settings', { state: 'detached' });
    await toRequirements(ada);
    await search(ada, 'TICKET-');
    const own = (await cardIds(ada)).filter((id) => id.startsWith('TICKET-')).length;
    check(own > 0, `the document still has tickets of its own (${own})`);
    await ada.click('[aria-label="Add tickets from the workspace"]');
    await ada.waitForSelector('.workspace-items__move-all');
    check(true, 'the workspace tickets dialog offers to move them all');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.workspace-items', { state: 'detached' });
    // The same, as promoting the document, from the document switcher.
    await openLocationMenu(ada);
    await showWorkspace(ada, 'Platform Team');
    await ada.waitForSelector('.location-menu__promote');
    await shot(ada, '08-promote-document');
    await ada.click('.location-menu__promote');
    check(
      await eventually(
        async () =>
          (await ada.locator('.workspace-items').count()) === 0 &&
          (await cardIds(ada)).length >= own &&
          !(await cardIds(ada)).some((id) => id.startsWith('TICKET-')),
        30000,
      ),
      'promoting the document moves them all: each is found by its old id, under a workspace id',
    );
    await ada.click('[aria-label="Add tickets from the workspace"]');
    await ada.waitForSelector('.workspace-items');
    check(
      (await ada.locator('.workspace-items__move-all').count()) === 0,
      'and with nothing left to move, the action is not offered',
    );
    await ada.keyboard.press('Escape');
    await openLocationMenu(ada);
    await showWorkspace(ada, 'Platform Team');
    await ada.waitForSelector('.location-menu__settings');
    check(
      (await ada.locator('.location-menu__promote').count()) === 0,
      'in the dialog or in the document switcher',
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
  console.log('\nAll workspace ticket checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
