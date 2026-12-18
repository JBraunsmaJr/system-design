/**
 * Promoting a document's plan, in a browser (docs/workspace-plan.md).
 *
 * The editor from the dev server, the real store service with the workspace
 * API, and a real OIDC provider, as in verify-workspace-cadence-browser.ts.
 *
 * What is proved here that the Node suites cannot:
 *   - a document in a workspace is offered promotion, and an owner chooses
 *     the workspace's key as part of the first one;
 *   - promoting makes the document's work items the workspace's, under the
 *     workspace's ids, and leaves its descriptive items alone;
 *   - an item added afterward is a draft, counted on the Plan tab, and can
 *     be promoted on its own without the dialog;
 *   - a change to an official item made in the document reaches the
 *     workspace, and one made in the workspace reaches the document;
 *   - an official item is not deleted from the document.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { type DevServers, startDevServers } from './lib/devServers';
import { startTestOidcProvider } from './lib/testIdentityProviders';
import {
  closeLocationMenu,
  closeWorkspaceSettings,
  createWorkspace,
  showWorkspace,
} from './lib/locationMenu';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore';
import { createDocumentService } from '../store/src/documentService';
import { createHttpService, type StoreBackend } from '../store/src/httpService';
import { createMemoryUserDirectory } from '../store/src/userDirectory';
import { createSessionStore } from '../store/src/auth/sessions';
import { createProvider } from '../store/src/auth/providers';
import { createMemoryWorkspaceStore } from '../store/src/workspaces';
import { createMemoryDocumentCatalog } from '../store/src/documentCatalog';
import { createMemoryWorkspacePlanStore } from '../store/src/workspacePlan';
import { createMemoryWorkItemStore, normalizePatch } from '../store/src/workItems';
import { workItemsChanged } from '../store/src/v2/itemRoutes';
import { createV2Api } from '../store/src/v2/api';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(test: () => Promise<boolean>, timeoutMs = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await test().catch(() => false)) return true;
    await sleep(200);
  }
  return test().catch(() => false);
}

const ADMIN_GROUP = 'notebook-admin';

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
  const plan = createMemoryWorkspacePlanStore({
    workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
  });
  const items = createMemoryWorkItemStore({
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
    v2: createV2Api({
      workspaces,
      catalog,
      documents: documents as unknown as StoreBackend,
      directory,
      isAdmin: ({ groups }) => groups.includes(ADMIN_GROUP),
      plan,
      items,
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [appOrigin],
    }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    idp,
    documents,
    workspaces,
    catalog,
    plan,
    items,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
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
    servers = await startDevServers({ vitePort: 5243, signalingPort: 14529, quiet: true });
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startStore(appOrigin);
    const theStore = store;

    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });

    /** A browser that knows where the store is: a separate person. */
    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext();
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

    const closeManager = async (page: Page) => {
      await closeLocationMenu(page);
      await closeWorkspaceSettings(page);
    };
    /** Puts the open document in the workspace, which opens the copy. */
    const addToWorkspace = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__add')]);
      await ready(page);
    };

    const openPlan = async (page: Page) => {
      await closeManager(page);
      await page.click('button[title^="Plan"]');
      await page.click('.plan-nav__item:has-text("Board")');
      await page.waitForSelector('.timeline-view');
    };
    const openRequirements = async (page: Page) => {
      await closeManager(page);
      await page.click('button[title^="Requirements"]');
      await page.waitForSelector('.add-item-dropdown__primary-btn');
    };
    /** Adds an item of a type, and gives it a title. Resolves to its id. */
    const addItem = async (page: Page, type: string, title: string) => {
      const before = new Set(await ids(page));
      await page.click('.add-item-dropdown__toggle-btn');
      await page.click(
        `.add-item-dropdown__item:has(.add-item-dropdown__item-label:text-is("${type}"))`,
      );
      let added = '';
      await eventually(async () => {
        added = (await ids(page)).find((id) => !before.has(id)) ?? '';
        return added !== '';
      });
      await page.fill(`[aria-label="Title of ${added}"]`, title);
      return added;
    };
    /** The ids of the document's items, as the list shows them. */
    const ids = (page: Page) =>
      page.$$eval('.requirements-table__id', (cells) =>
        cells.map((cell) => (cell.textContent ?? '').trim()).sort(),
      );
    const barOf = async (page: Page) =>
      (await page.locator('.plan-promotion-bar').count())
        ? ((await page.textContent('.plan-promotion-bar')) ?? '')
        : '';

    console.log('=== A document with a plan, put in a workspace ===');
    const ada = await openBrowser();
    theStore.idp.setSubject('ada', 'Ada');
    theStore.idp.setClaims({ groups: [ADMIN_GROUP] });
    await ada.waitForSelector('.account-menu__sign-in');
    await Promise.all([ada.waitForNavigation(), ada.click('.account-menu__sign-in')]);
    await ready(ada);
    await createWorkspace(ada, 'Platform Team');
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const workspaceId = workspace.workspaceId;

    await openPlan(ada);
    await ada.click('.timeline-view__add-pi');
    check((await barOf(ada)) === '', 'outside a workspace nothing offers promotion');
    await openRequirements(ada);
    const cart = await addItem(ada, 'Ticket', 'Cart');
    const pay = await addItem(ada, 'Ticket', 'Pay');
    const need = await addItem(ada, 'Requirement', 'People can pay');
    check(
      cart === 'TICKET-1' && pay === 'TICKET-2' && need === 'REQ-1',
      'the document has two tickets and a requirement, under its own ids',
    );
    await ada.fill('[aria-label="Diagram title"]', 'Planned');
    await addToWorkspace(ada);
    const [entry] = await theStore.catalog.listByWorkspace(workspaceId);
    await openPlan(ada);
    check(
      await eventually(async () =>
        /Promote it to make its work items official/.test(await barOf(ada)),
      ),
      'in a workspace the Plan tab offers to promote the plan',
    );
    check(
      (await ada.locator('.draft-marker').count()) === 0,
      'and nothing is called a draft before the plan is promoted',
    );

    // Something said about a ticket before it is promoted.
    const saidBefore = await ada.evaluate(
      async ([origin, docId]) =>
        (
          await fetch(`${origin}/v2/documents/${docId}/comments`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ itemId: 'TICKET-1', text: 'Does the cart keep its items?' }),
          })
        ).status,
      [theStore.origin, entry.docId],
    );
    check(saidBefore === 201, 'a comment is left on a ticket before it is promoted');

    console.log('\n=== Promoting it ===');
    await eventually(async () =>
      /sprints and milestones of the workspace/.test((await ada.textContent('.plan-view')) ?? ''),
    );
    await ada.click('.plan-promotion-bar button');
    await ada.waitForSelector('.promote-modal');
    check(
      (await ada.locator('.promote-modal__key input').count()) === 1 &&
        /2\s*Ticket/.test((await ada.textContent('.promote-modal__counts')) ?? ''),
      'the dialog says what will be promoted, and asks an owner for the key the first time',
    );
    check(
      await ada.locator('.promote-modal button:has-text("Promote 2 items")').isDisabled(),
      'which has to be given first',
    );
    await ada.fill('.promote-modal__key input', 'eng');
    await ada.click('.promote-modal button:has-text("Promote 2 items")');
    await ada.waitForSelector('.promote-modal', { state: 'detached' });
    check(
      await eventually(async () => /work items are official in/.test(await barOf(ada))),
      'the Plan tab then says the work items are official',
    );
    await openRequirements(ada);
    check(
      await eventually(async () => (await ids(ada)).join() === 'ENG-1,ENG-2,REQ-1'),
      `the tickets take the workspace's ids, and the requirement keeps its own (${(await ids(ada)).join()})`,
    );
    const held = await theStore.items.snapshot(workspaceId);
    check(
      held.key === 'ENG' &&
        held.items.map((item) => item.title).join() === 'Cart,Pay' &&
        held.items.every((item) => item.origin?.docId === entry.docId),
      'the workspace holds them, with where each came from',
    );

    console.log('\n=== A draft ===');
    const refunds = await addItem(ada, 'Ticket', 'Refunds');
    check(/^TICKET-\d+$/.test(refunds), `an item added now is the document's own (${refunds})`);
    check(
      await eventually(async () => (await ada.locator('.draft-marker__tag').count()) > 0),
      'and is marked as a draft',
    );
    await openPlan(ada);
    check(
      await eventually(async () => /1 draft/.test(await barOf(ada))),
      'the Plan tab counts the drafts',
    );
    await openRequirements(ada);
    if ((await ada.locator('.draft-marker__promote').count()) === 0) {
      await ada.click(`.requirements-table__row:has-text("${refunds}")`);
    }
    await ada.click('.draft-marker__promote');
    check(
      await eventually(async () => (await ids(ada)).join() === 'ENG-1,ENG-2,ENG-3,REQ-1'),
      'its own Promote button makes it official, without the dialog',
    );
    check(
      (await ada.locator('.promote-modal').count()) === 0 &&
        (await theStore.items.snapshot(workspaceId)).items.length === 3,
      'and the workspace has it',
    );

    console.log('\n=== Changing an official item ===');
    // Its id changed, so it is opened again under the new one.
    if ((await ada.locator('[aria-label="Title of ENG-3"]').count()) === 0) {
      await ada.click('.requirements-table__row:has-text("ENG-3")');
    }
    await ada.fill('[aria-label="Title of ENG-3"]', 'Refunds, by card');
    check(
      await eventually(
        async () => (await theStore.items.item(workspaceId, 3)).title === 'Refunds, by card',
      ),
      'a change made in the document goes to the workspace',
    );
    await eventually(async () => (await theStore.items.history(workspaceId, 3)).length >= 2);
    await sleep(1500);
    await theStore.items.patch(
      workspaceId,
      3,
      normalizePatch({ title: 'Refunds, changed elsewhere' }),
      null,
    );
    workItemsChanged(workspaceId);
    check(
      await eventually(
        async () =>
          (await ada.inputValue('[aria-label="Title of ENG-3"]')) === 'Refunds, changed elsewhere',
      ),
      'and one made in the workspace reaches the document',
    );
    await sleep(1500);
    check(
      (await theStore.items.item(workspaceId, 3)).title === 'Refunds, changed elsewhere',
      'without being sent back',
    );

    console.log('\n=== The workspace plan page ===');
    const planPage = await ada.context().newPage();
    planPage.on('pageerror', (error) => check(false, `plan page threw: ${error.message}`));
    await planPage.goto(
      `${appOrigin}/system-design/plan.html?workspace=${encodeURIComponent(workspaceId)}`,
    );
    await planPage.waitForSelector('.workspace-plan__bar');
    const boardIds = () =>
      planPage.$$eval('.pi-board-item__id', (cells) =>
        [...new Set(cells.map((cell) => (cell.textContent ?? '').trim()))].sort(),
      );
    check(
      await eventually(async () => (await boardIds()).join() === 'ENG-1,ENG-2,ENG-3'),
      `it shows the workspace's official items, and no others (${(await boardIds()).join()})`,
    );
    check(
      /Platform Team/.test((await planPage.textContent('.workspace-plan__title')) ?? '') &&
        /3 official items/.test((await planPage.textContent('.workspace-plan__status')) ?? ''),
      'under the name of the workspace',
    );
    await planPage.click('.workspace-plan__bar button:has-text("New item")');
    await planPage.fill('[aria-label="Item title"]', 'Rotate the keys');
    await planPage.click('.promote-modal button:has-text("Add item")');
    check(
      await eventually(async () => (await boardIds()).join() === 'ENG-1,ENG-2,ENG-3,ENG-4'),
      'an item made there gets the next id',
    );
    const made = await theStore.items.item(workspaceId, 4);
    check(
      made.title === 'Rotate the keys' && made.origin === undefined,
      'and belongs to the workspace, with no document behind it',
    );
    await openRequirements(ada);
    await sleep(2500);
    check(
      (await ids(ada)).join() === 'ENG-1,ENG-2,ENG-3,REQ-1',
      'the document does not gain an item that is not its own',
    );
    await theStore.items.patch(workspaceId, 4, normalizePatch({ title: 'Rotate every key' }), null);
    workItemsChanged(workspaceId);
    check(
      await eventually(async () =>
        ((await planPage.textContent('.backlog-panel')) ?? '').includes('Rotate every key'),
      ),
      'a change made elsewhere reaches the page',
    );
    for (const sectionName of ['Gantt', 'Features', 'Dependencies', 'Team', 'Board']) {
      await planPage.click(`.plan-nav__item:has-text("${sectionName}")`);
      await sleep(300);
    }
    check(
      (await planPage.locator('.timeline-view').count()) === 1,
      'every section of the plan opens there',
    );

    console.log('\n=== What was said about an item ===');
    const moved = (await theStore.items.comments(workspaceId)).comments;
    const leftBehind = await ada.evaluate(
      async ([origin, docId]) =>
        (
          (await (
            await fetch(`${origin}/v2/documents/${docId}/comments`, { credentials: 'include' })
          ).json()) as { comments: { items: unknown[] } }
        ).comments.items.length,
      [theStore.origin, entry.docId],
    );
    check(
      moved.length === 1 &&
        moved[0].number === 1 &&
        moved[0].text === 'Does the cart keep its items?' &&
        leftBehind === 0,
      `promoting took the comment to the workspace, with the item (${moved.length} there, ${leftBehind} left)`,
    );
    await planPage.click('.pi-board-item:has-text("ENG-1")');
    check(
      await eventually(async () =>
        ((await planPage.textContent('body')) ?? '').includes('Does the cart keep its items?'),
      ),
      'the plan page shows it on the item',
    );
    check(
      await eventually(async () =>
        /From Planned/.test((await planPage.textContent('.official-item-panel')) ?? ''),
      ),
      'with a link to the document it came from',
    );
    await planPage.click('.official-item-panel__toggle');
    check(
      await eventually(async () =>
        /Made official/.test((await planPage.textContent('.official-item-panel__history')) ?? ''),
      ),
      'and its history, from when it was made official',
    );
    check(
      /Ada/.test((await planPage.textContent('.official-item-panel__history')) ?? ''),
      'which says who made each change',
    );
    const composer = planPage.locator('.item-comments__composer textarea').last();
    await composer.click();
    await composer.pressSequentially('It does.');
    await planPage.keyboard.press('Control+Enter');
    check(
      await eventually(
        async () => (await theStore.items.comments(workspaceId)).comments.length === 2,
      ),
      'and a comment made there is kept by the workspace',
    );
    await ada.click('.requirements-table__row:has-text("ENG-1")');
    check(
      await eventually(async () => {
        const text = (await ada.textContent('.requirements-view')) ?? '';
        return text.includes('Does the cart keep its items?') && text.includes('It does.');
      }),
      'the document the item came from shows the same discussion',
    );

    console.log('\n=== Being mentioned on an item with no document ===');
    const bo = await openBrowser();
    theStore.idp.setSubject('bo', 'Bo');
    theStore.idp.setClaims({ groups: [] });
    await bo.waitForSelector('.account-menu__sign-in');
    await Promise.all([bo.waitForNavigation(), bo.click('.account-menu__sign-in')]);
    await ready(bo);
    const people = await theStore.workspaces.listMembers(workspaceId);
    const adaId = people[0].userId;
    const boId = await bo.evaluate(
      async (origin) =>
        (
          (await (await fetch(`${origin}/v2/me`, { credentials: 'include' })).json()) as {
            user: { userId: string };
          }
        ).user.userId,
      theStore.origin,
    );
    await theStore.workspaces.putMember({
      workspaceId,
      userId: boId,
      role: 'editor',
      addedBy: adaId,
    });
    const said = await bo.evaluate(
      async ([origin, workspace, mentioned]) => {
        const response = await fetch(`${origin}/v2/workspaces/${workspace}/plan/comments`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            number: 4,
            text: '@Ada are these rotated?',
            mentions: [mentioned],
          }),
        });
        const body = (await response.json()) as {
          comments: { items: { id: string; text: string }[] };
        };
        return {
          status: response.status,
          id: body.comments?.items.find((c) => c.text === '@Ada are these rotated?')?.id ?? '',
        };
      },
      [theStore.origin, workspaceId, adaId],
    );
    check(
      said.status === 201 && said.id !== '',
      'someone mentions Ada on an item made in the workspace',
    );

    // From the document: the bell leads to the workspace's plan.
    await ada.keyboard.press('Escape');
    await ada.click('.notifications-menu__trigger');
    check(
      await eventually(async () =>
        /Workspace plan/.test((await ada.textContent('.notifications-menu__dropdown')) ?? ''),
      ),
      'her bell says so, and that it is on the workspace plan',
    );
    await Promise.all([ada.waitForNavigation(), ada.click('.notifications-menu__open')]);
    check(/plan\.html/.test(ada.url()), 'choosing it goes to the plan page');
    check(
      await eventually(async () =>
        ((await ada.textContent('body')) ?? '').includes('@Ada are these rotated?'),
      ),
      'which opens the item, at the comment',
    );
    check(
      await eventually(async () => !/[?&](item|comment)=/.test(ada.url())),
      'and takes the target out of the address',
    );
    check(
      (await ada.locator('.notifications-menu__trigger').count()) === 1,
      'the plan page has the bell too',
    );
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close().catch(() => {});
    await store?.stop().catch(() => {});
    servers?.stop();
  }
}

await run();
if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll workspace promotion browser checks passed.');
