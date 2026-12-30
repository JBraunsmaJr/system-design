/**
 * A workspace's team, in a browser.
 *
 * The editor from the dev server, the real store service with the workspace
 * API, and a real OIDC provider, as in verify-trusted-workspace-browser.ts.
 * Separate browser contexts stand in for separate people.
 *
 * What is proved here that the Node suites cannot:
 *   - a document outside a workspace has a team of its own;
 *   - putting it in a workspace moves that team into the workspace's, and
 *     the Team page says whose team it is showing;
 *   - a second document in the workspace has the same team, without anyone
 *     having added anybody to it;
 *   - a change one person makes from one document reaches another person
 *     looking at a different document;
 *   - someone taken off the team is not put back by the document that
 *     brought them;
 *   - a viewer sees the team and cannot change it;
 *   - someone who has only opened the workspace's view, let in by a group,
 *     is on the team and can be mentioned;
 *   - an owner says which member an account is, and the member it had been
 *     given of its own is merged in, tickets and all;
 *   - the team is not one of the workspace's documents.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { type DevServers, startDevServers } from './lib/devServers';
import { startTestOidcProvider } from './lib/testIdentityProviders';
import {
  closeLocationMenu,
  closeWorkspaceSettings,
  createWorkspace,
  locationMenuPhase,
  openLocationMenu,
  showWorkspace,
} from './lib/locationMenu';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore';
import { createDocumentService } from '../store/src/documentService';
import { createHttpService, type StoreBackend } from '../store/src/httpService';
import { createMemoryUserDirectory } from '../store/src/userDirectory';
import { createSessionStore } from '../store/src/auth/sessions';
import { createProvider } from '../store/src/auth/providers';
import { createMemoryWorkspaceStore } from '../store/src/workspaces';
import { createMemoryDocumentCatalog, workspaceTeamLogId } from '../store/src/documentCatalog';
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
    servers = await startDevServers();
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
    const signInAs = async (page: Page, subject: string, groups: string[]) => {
      theStore.idp.setSubject(subject, subject[0].toUpperCase() + subject.slice(1));
      theStore.idp.setClaims({ groups });
      await openLocationMenu(page);
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__sign-in')]);
      await ready(page);
    };
    /** Puts the open document in the workspace, which opens the copy. */
    const addToWorkspace = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__add')]);
      await ready(page);
    };
    const openDocument = async (page: Page, docId: string) => {
      await page.goto(`${appOrigin}/system-design/?doc=${encodeURIComponent(docId)}`);
      await ready(page);
    };

    const openTeam = async (page: Page) => {
      await closeManager(page);
      await page.click('button[title^="Plan"]');
      await page.click('.plan-nav__item:has-text("Team")');
      await page.waitForSelector('.team-view');
    };
    /** The names on the Team page, in alphabetical order. */
    const members = (page: Page) =>
      page.$$eval('.team-member-card__name-input', (inputs) =>
        inputs
          .map((input) => (input as HTMLInputElement).value)
          .sort()
          .join(', '),
      );
    const addMember = async (page: Page, name: string) => {
      await page.click('.team-view__header-action');
      await page.fill('.member-form-card input[placeholder="e.g. Alex Smith"]', name);
      await page.click('.member-form-card button[type="submit"]');
    };
    const scopeOf = async (page: Page) =>
      (await page.locator('.team-view__scope').count())
        ? ((await page.textContent('.team-view__scope')) ?? '')
        : '';

    // --- A document of one's own ---------------------------------------------
    console.log('=== Signing in ===');
    {
      // An editor with no store has nowhere to sign in to, and says nothing.
      const alone = await browser!.newContext();
      contexts.push(alone);
      const page = await alone.newPage();
      await page.goto(`${appOrigin}/system-design/`);
      await ready(page);
      check(
        (await page.locator('.account-menu__sign-in, .account-menu__trigger').count()) === 0,
        'an editor with no store offers no sign-in',
      );
    }
    const ada = await openBrowser();
    await ada.waitForSelector('.account-menu__sign-in');
    check(
      /Sign in/.test((await ada.textContent('.account-menu__sign-in')) ?? ''),
      'an editor with a store that can sign people in says so in the toolbar',
    );
    theStore.idp.setSubject('ada', 'Ada');
    theStore.idp.setClaims({ groups: [ADMIN_GROUP] });
    await Promise.all([ada.waitForNavigation(), ada.click('.account-menu__sign-in')]);
    await ready(ada);
    await ada.waitForSelector('.account-menu__trigger');
    check(
      /Ada/.test((await ada.textContent('.account-menu__trigger')) ?? '') &&
        (await ada.locator('.account-menu__sign-in').count()) === 0,
      'the button signs them in, and the toolbar then shows who they are',
    );
    check(
      ((await ada.textContent('.location-switcher__trigger')) ?? '').trim() === 'This browser',
      'the breadcrumb says where the open document is kept',
    );
    check((await locationMenuPhase(ada)) === 'ready', 'and its menu leads to their workspaces');

    console.log('\n=== A document outside a workspace ===');
    await createWorkspace(ada, 'Platform Team');
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    await theStore.workspaces.putGroupMapping({
      workspaceId: workspace.workspaceId,
      group: 'platform-eng',
      role: 'editor',
      addedBy: null,
    });
    await theStore.workspaces.putGroupMapping({
      workspaceId: workspace.workspaceId,
      group: 'auditors',
      role: 'viewer',
      addedBy: null,
    });

    await openTeam(ada);
    await addMember(ada, 'Linus Local');
    check(
      (await members(ada)) === 'Linus Local' && (await scopeOf(ada)) === '',
      'it has a team of its own, and the Team page claims no workspace for it',
    );

    // --- Into the workspace -----------------------------------------------------
    console.log('\n=== Putting it in a workspace ===');
    await ada.fill('[aria-label="Diagram title"]', 'First document');
    await addToWorkspace(ada);
    const [first] = await theStore.catalog.listByWorkspace(workspace.workspaceId);
    await openTeam(ada);
    check(
      await eventually(async () => /Platform Team/.test(await scopeOf(ada))),
      'the Team page says it is now showing the team of the workspace',
    );
    check(
      await eventually(async () => (await members(ada)) === 'Ada, Linus Local'),
      "and the document's own team has moved into it, along with the person who is signed in",
    );
    await addMember(ada, 'Grace Shared');
    check(
      await eventually(async () => (await members(ada)) === 'Ada, Grace Shared, Linus Local'),
      'someone added now is added to the workspace team',
    );
    await ada.click('button[title^="Undo"]');
    check(
      await eventually(async () => (await members(ada)) === 'Ada, Linus Local'),
      'Undo in the toolbar takes a change to the workspace team back',
    );
    await ada.click('button[title^="Redo"]');
    check(
      await eventually(async () => (await members(ada)) === 'Ada, Grace Shared, Linus Local'),
      'and Redo brings it back',
    );
    await ada.click('.plan-nav__item:has-text("Board")');
    check(
      await eventually(async () => (await ada.locator('.timeline-view__my-work').count()) === 1),
      'the board offers "My work" to someone it knows as a team member',
    );
    await ada.click('.plan-nav__item:has-text("Team")');
    await ada.waitForSelector('.team-view');
    const logId = workspaceTeamLogId(workspace.workspaceId);
    check(
      await eventually(async () => (await theStore.documents.read(logId)).blobs.length > 0),
      'which the store holds',
    );

    // --- A second document ---------------------------------------------------------
    console.log('\n=== A second document in the workspace ===');
    await ada.click('button[title="File"]');
    await Promise.all([
      ada.waitForNavigation(),
      ada.click('.export-menu__dropdown button:text-is("New")'),
    ]);
    await ready(ada);
    await openTeam(ada);
    await sleep(1500);
    check(
      (await members(ada)) === '' && (await scopeOf(ada)) === '',
      'a new document, not yet in the workspace, has an empty team of its own',
    );
    await ada.fill('[aria-label="Diagram title"]', 'Second document');
    await addToWorkspace(ada);
    await openTeam(ada);
    check(
      (await eventually(async () => /Platform Team/.test(await scopeOf(ada)))) &&
        (await eventually(async () => (await members(ada)) === 'Ada, Grace Shared, Linus Local')),
      'in the workspace it has the same team as the first, with nobody added to it by hand',
    );
    const inWorkspace = await theStore.catalog.listByWorkspace(workspace.workspaceId);
    check(
      inWorkspace.length === 2 && inWorkspace.every((entry) => entry.docId !== logId),
      'the workspace lists its two documents, and the team is not one of them',
    );

    // --- Someone else, in the other document ----------------------------------------
    console.log('\n=== Another editor, in the other document ===');
    const ben = await openBrowser();
    await signInAs(ben, 'ben', ['platform-eng']);
    await openDocument(ben, first.docId);
    await openTeam(ben);
    check(
      await eventually(async () => (await members(ben)) === 'Ada, Ben, Grace Shared, Linus Local'),
      'opens the first document and finds the same team, which they have now joined',
    );
    const addedAt = Date.now();
    await addMember(ben, 'Hopper New');
    const arrived = await eventually(
      async () => (await members(ada)) === 'Ada, Ben, Grace Shared, Hopper New, Linus Local',
      3000,
    );
    check(arrived, `and it arrives promptly, not at the next poll (${Date.now() - addedAt} ms)`);
    check(
      await eventually(
        async () => (await members(ada)) === 'Ada, Ben, Grace Shared, Hopper New, Linus Local',
      ),
      'someone they add there appears for the person looking at the second document',
    );

    // The text new items start with is the workspace's too.
    await ben.click('.team-view__tab:has-text("Settings")');
    await ben.click('button:has-text("Add Template")');
    await ben.fill('.item-template__body', '## Steps by Ben');
    await ben.locator('.item-template__body').blur();
    await ada.click('button:has-text("Requirements")');
    await ada.waitForSelector('.requirements-view__search-input');
    check(
      await eventually(async () => {
        await ada.click('.add-item-dropdown__toggle-btn');
        await ada.click('.add-item-dropdown__item:has-text("Bug")');
        await sleep(500);
        return /Steps by Ben/.test((await ada.textContent('.requirements-view')) ?? '');
      }),
      'a template written from the first document is what a bug in the second starts with',
    );

    // A ticket of the workspace's, given to someone, reaches them.
    console.log('\n=== Being given a ticket ===');
    await ada.keyboard.press('Control+k');
    await ada.fill('.jump-dialog__input', 'Platform Team');
    await ada.waitForSelector('.jump-dialog__option');
    await ada.keyboard.press('Enter');
    const view = ada.locator('.workspace-page');
    await view.locator('.requirements-view__search-input').waitFor();
    check(
      (await view.locator('.notifications-menu__trigger').count()) === 1,
      "the workspace's view has the bell too",
    );
    const look = (bell: Element) => {
      const {
        width,
        height,
        borderTopWidth,
        borderTopColor,
        borderRadius,
        backgroundColor,
        color,
      } = getComputedStyle(bell);
      return [width, height, borderTopWidth, borderTopColor, borderRadius, backgroundColor, color];
    };
    const [bellInDocument, bellInWorkspace] = await Promise.all([
      ben.locator('.notifications-menu__trigger').first().evaluate(look),
      view.locator('.notifications-menu__trigger').evaluate(look),
    ]);
    check(
      bellInDocument.join() === bellInWorkspace.join(),
      `and it looks the same as a document's (${bellInWorkspace.join(' ')})`,
    );
    if (process.env.TEAM_OUT) {
      await ada.screenshot({ path: `${process.env.TEAM_OUT}/workspace-header.png` });
    }
    await view.locator('button:has(span:text-is("Cards"))').click();
    // An id has to have arrived from the store before one can be made.
    const ticket = view.locator('[data-requirement-id="WORK-1"]').first();
    await eventually(async () => {
      await view.locator('.add-item-dropdown__primary-btn').click();
      await sleep(400);
      return ticket.isVisible();
    });
    await ticket.locator('.member-picker__trigger').click();
    await ada.click('.member-picker__option:has-text("Ben")');
    const news = async () => {
      if ((await ben.locator('.notifications-menu__dropdown').count()) > 0) {
        await ben.click('.notifications-menu__trigger');
      }
      await ben.click('.notifications-menu__trigger');
      await sleep(400);
      return ((await ben.textContent('.notifications-menu__dropdown')) ?? '').replace(/\s+/g, ' ');
    };
    check(
      await eventually(async () => /Ada assigned you WORK-1/.test(await news())),
      'someone given one is told who gave them what',
    );
    if (process.env.TEAM_OUT) {
      await ben.screenshot({ path: `${process.env.TEAM_OUT}/team-assigned.png` });
    }
    await ben.click('.notifications-menu__open');
    check(
      await eventually(() =>
        ben.locator('.workspace-page [aria-label="Copy a link to WORK-1"]').first().isVisible(),
      ),
      "and choosing it opens the ticket in the workspace's view",
    );
    await ben.click('.workspace-page__close');
    await ada.click('.workspace-page__close');
    await openTeam(ada);
    await ben.click('.team-view__tab:has-text("Members")');

    // --- Leaving the team ------------------------------------------------------------
    console.log('\n=== Taking someone off the team ===');
    await ada.click('.team-member-card__delete-btn[title="Remove Linus Local"]');
    check(
      await eventually(async () => (await members(ben)) === 'Ada, Ben, Grace Shared, Hopper New'),
      'removing them from one document removes them from the other',
    );
    // The first document is the one that brought Linus. Opening it again
    // must not bring them back.
    await openDocument(ada, first.docId);
    await openTeam(ada);
    await eventually(async () => /Platform Team/.test(await scopeOf(ada)));
    await sleep(6000);
    check(
      (await members(ada)) === 'Ada, Ben, Grace Shared, Hopper New' &&
        (await members(ben)) === 'Ada, Ben, Grace Shared, Hopper New',
      'and reopening the document that first listed them does not put them back',
    );

    // --- A viewer ------------------------------------------------------------------------
    console.log('\n=== A viewer ===');
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['auditors']);
    await openDocument(vic, first.docId);
    await openTeam(vic);
    check(
      await eventually(async () => (await members(vic)) === 'Ada, Ben, Grace Shared, Hopper New'),
      'sees the team',
    );
    check(
      await eventually(async () => /see it but not change it/.test(await scopeOf(vic))),
      'is told they cannot change it',
    );
    const versionBefore = (await theStore.documents.head(logId)).version;
    await addMember(vic, 'Mallory');
    await vic.click('.team-member-card__delete-btn[title="Remove Grace Shared"]');
    await sleep(3000);
    check(
      (await members(vic)) === 'Ada, Ben, Grace Shared, Hopper New' &&
        (await members(ben)) === 'Ada, Ben, Grace Shared, Hopper New' &&
        (await theStore.documents.head(logId)).version === versionBefore,
      'and what they try changes nothing, for them or for anyone else',
    );
    check(/view only/i.test((await vic.textContent('body')) ?? ''), 'the editor says why');

    // --- Who is who --------------------------------------------------------------------------
    console.log('\n=== Accounts and team members ===');
    const accountOf = (page: Page, name: string) =>
      page
        .locator('.team-member-card')
        .filter({ has: page.locator(`.team-member-card__name-input[value="${name}"]`) });
    check(
      (await vic.locator('select.team-member-card__account').count()) === 0 &&
        (await eventually(async () =>
          /Ben/.test(
            (await accountOf(vic, 'Ben')
              .locator('.team-member-card__account-name')
              .textContent()) ?? '',
          ),
        )),
      'someone who is not an owner sees who signs in as whom, and cannot set it',
    );
    const dee = await openBrowser();
    await signInAs(dee, 'dee', ['platform-eng']);
    await showWorkspace(dee, 'Platform Team');
    await dee.click('.location-menu__workspace-page');
    await dee.waitForSelector('.workspace-page');
    check(
      await eventually(
        async () => (await members(ada)) === 'Ada, Ben, Dee, Grace Shared, Hopper New',
      ),
      'opening the workspace itself, through a group and with no document, puts them on the team',
    );
    await dee.click('.workspace-page .store-admin__tab:has-text("Board")');
    check(
      await eventually(
        async () => (await dee.locator('.workspace-page .timeline-view__my-work').count()) === 1,
      ),
      'and its board knows which work is theirs',
    );

    // Ada looks at the workspace: the team, then the ticket Ben was given.
    await ada.keyboard.press('Control+k');
    await ada.fill('.jump-dialog__input', 'Platform Team');
    await ada.waitForSelector('.jump-dialog__option');
    await ada.keyboard.press('Enter');
    await view.locator('.store-admin__tab:has-text("Team")').click();
    const hopper = accountOf(ada, 'Hopper New').locator('select').last();
    await hopper.waitFor();
    const benOption = await hopper.locator('option:has-text("Ben")').getAttribute('value');
    check(
      /Ben, now Ben/.test((await hopper.textContent()) ?? '') &&
        /Ada \(you\)/.test((await hopper.textContent()) ?? ''),
      'an owner can choose any of them, and sees which member each is now',
    );
    if (process.env.TEAM_OUT) {
      await ada.screenshot({ path: `${process.env.TEAM_OUT}/team-accounts.png` });
    }
    await ben.click('.notifications-menu__trigger');
    await ben.click('.notifications-menu__trigger');
    let asked = '';
    ada.once('dialog', (dialog) => {
      asked = dialog.message();
      void dialog.dismiss();
    });
    await hopper.selectOption(benOption);
    await sleep(500);
    check(
      /Merge that member into Hopper New/.test(asked) &&
        (await hopper.inputValue()) === '' &&
        /Ben/.test(await members(ada)),
      'it asks before merging the member the account already had, and no means no',
    );
    ada.once('dialog', (dialog) => void dialog.accept());
    await hopper.selectOption(benOption);
    check(
      (await eventually(async () => !/Ben/.test(await members(ada)))) &&
        (await eventually(
          async () => (await members(ben)) === 'Ada, Dee, Grace Shared, Hopper New',
        )) &&
        (await hopper.inputValue()) === benOption,
      'after yes there is one member, for everyone',
    );
    await view.locator('.store-admin__tab:has-text("Tickets")').click();
    check(
      await eventually(
        async () =>
          /Hopper New/.test(
            (await ticket.locator('.member-picker__trigger').getAttribute('title')) ?? '',
          ) || /Hopper New/.test((await ticket.textContent()) ?? ''),
      ),
      'and the ticket Ben had is theirs under the new name',
    );
    const box = ticket.locator('.item-comments__composer textarea').last();
    if (!(await box.isVisible())) await ticket.locator('[aria-label*="omment"]').first().click();
    await box.click();
    await box.pressSequentially('Over to you @de');
    check(
      await eventually(
        async () =>
          (
            await ada.locator('.item-comments__mentions [role="option"]').allTextContents()
          ).join() === 'Dee',
      ),
      'someone let in by a group can be mentioned without having commented',
    );
    await ada.keyboard.press('Escape');

    console.log('\n=== Signing out ===');
    await vic.click('.account-menu__trigger');
    await Promise.all([
      vic.waitForNavigation(),
      vic.click('.account-menu__dropdown button:has-text("Sign out")'),
    ]);
    await ready(vic);
    check(
      await eventually(async () => (await vic.locator('.account-menu__sign-in').count()) === 1),
      'signing out from the toolbar leaves the editor offering sign-in again',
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
console.log('\nAll workspace team browser checks passed.');
