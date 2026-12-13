/**
 * A workspace's cadence - its program increments, sprints and milestones -
 * in a browser.
 *
 * The editor from the dev server, the real store service with the workspace
 * API, and a real OIDC provider, as in verify-workspace-team-browser.ts.
 * Separate browser contexts stand in for separate people.
 *
 * What is proved here that the Node suites cannot:
 *   - a document outside a workspace plans against its own sprints;
 *   - the first document put in a workspace gives the workspace its
 *     cadence, and the Plan tab says whose sprints it is showing;
 *   - a second document with sprints of its own is not moved without being
 *     asked, and is moved when someone says so;
 *   - a change one person makes from one document reaches another person
 *     looking at a different document;
 *   - a viewer sees the cadence and cannot change it.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { type DevServers, startDevServers } from './lib/devServers';
import { startTestOidcProvider } from './lib/testIdentityProviders';
import {
  closeLocationMenu,
  closeWorkspaceSettings,
  createWorkspace,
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
import { createMemoryDocumentCatalog } from '../store/src/documentCatalog';
import { createMemoryWorkspacePlanStore } from '../store/src/workspacePlan';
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
    servers = await startDevServers({ vitePort: 5242, signalingPort: 14528, quiet: true });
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

    const openBoard = async (page: Page) => {
      await closeManager(page);
      await page.click('button[title^="Plan"]');
      await page.click('.plan-nav__item:has-text("Board")');
      await page.waitForSelector('.timeline-view');
    };
    /** The names of the program increments on the board, in order. */
    const increments = (page: Page) =>
      page.$$eval('.pi-card__name', (inputs) =>
        inputs.map((input) => (input as HTMLInputElement).value).join(', '),
      );
    const noticeOf = async (page: Page) =>
      (await page.locator('.plan-cadence-notice').count())
        ? ((await page.textContent('.plan-cadence-notice')) ?? '')
        : '';
    const newDocument = async (page: Page) => {
      await page.click('button[title="File"]');
      await Promise.all([
        page.waitForNavigation(),
        page.click('.export-menu__dropdown button:text-is("New")'),
      ]);
      await ready(page);
    };

    console.log('=== A document outside a workspace ===');
    const ada = await openBrowser();
    theStore.idp.setSubject('ada', 'Ada');
    theStore.idp.setClaims({ groups: [ADMIN_GROUP] });
    await ada.waitForSelector('.account-menu__sign-in');
    await Promise.all([ada.waitForNavigation(), ada.click('.account-menu__sign-in')]);
    await ready(ada);
    await createWorkspace(ada, 'Platform Team');
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const workspaceId = workspace.workspaceId;
    await theStore.workspaces.putGroupMapping({
      workspaceId,
      group: 'platform-eng',
      role: 'editor',
      addedBy: null,
    });
    await theStore.workspaces.putGroupMapping({
      workspaceId,
      group: 'auditors',
      role: 'viewer',
      addedBy: null,
    });

    await openBoard(ada);
    await ada.click('.timeline-view__add-pi');
    await ada.fill('.pi-card__name', 'PI Alpha');
    check(
      (await increments(ada)) === 'PI Alpha' && (await noticeOf(ada)) === '',
      'it plans against its own sprints, and the Plan tab claims no workspace for them',
    );
    check(
      (await theStore.plan.cadence(workspaceId)).increments.length === 0,
      'and the workspace has no cadence yet',
    );

    console.log('\n=== The first document in the workspace ===');
    await ada.fill('[aria-label="Diagram title"]', 'First document');
    await addToWorkspace(ada);
    const [first] = await theStore.catalog.listByWorkspace(workspaceId);
    await openBoard(ada);
    check(
      await eventually(async () => {
        const held = await theStore.plan.cadence(workspaceId);
        return held.increments.length === 1 && held.increments[0].name === 'PI Alpha';
      }),
      'gives the workspace its cadence',
    );
    check(
      await eventually(async () =>
        /sprints and milestones of the workspace/.test(await noticeOf(ada)),
      ),
      'and the Plan tab says it is now showing the sprints of the workspace',
    );
    check((await increments(ada)) === 'PI Alpha', 'which are the ones it had');
    await ada.fill('.pi-card__name', 'PI One');
    check(
      await eventually(
        async () => (await theStore.plan.cadence(workspaceId)).increments[0]?.name === 'PI One',
      ),
      'a change made now is a change to the workspace',
    );

    console.log('\n=== A second document, with sprints of its own ===');
    await newDocument(ada);
    await openBoard(ada);
    await ada.click('.timeline-view__add-pi');
    await ada.fill('.pi-card__name', 'Own PI');
    await ada.fill('[aria-label="Diagram title"]', 'Second document');
    await addToWorkspace(ada);
    await openBoard(ada);
    check(
      await eventually(async () => /plans against its own sprints/.test(await noticeOf(ada))),
      'is told the workspace has sprints, and is offered them',
    );
    await sleep(1500);
    check(
      (await increments(ada)) === 'Own PI' &&
        (await theStore.plan.cadence(workspaceId)).increments.length === 1,
      'and until someone says so it keeps its own, and the workspace keeps its own',
    );
    await ada.click('.plan-cadence-notice button');
    await ada.waitForSelector('.adopt-cadence-modal');
    check(
      (await ada.locator('.adopt-cadence-modal__row').count()) > 0 &&
        /PI One|Sprint/.test((await ada.textContent('.adopt-cadence-modal')) ?? ''),
      "the dialog shows which of its sprints goes to which of the workspace's",
    );
    await ada.click('.adopt-cadence-modal button:has-text("Use the workspace\'s sprints")');
    check(
      await eventually(async () => (await increments(ada)) === 'PI One'),
      "saying so puts the document on the workspace's sprints",
    );
    check(
      await eventually(async () =>
        /sprints and milestones of the workspace/.test(await noticeOf(ada)),
      ),
      'and the Plan tab says whose they are',
    );
    check(
      (await theStore.plan.cadence(workspaceId)).increments.length === 1,
      'the workspace has gained no increment from it',
    );

    console.log('\n=== Another editor, in the other document ===');
    const ben = await openBrowser();
    await signInAs(ben, 'ben', ['platform-eng']);
    await openDocument(ben, first.docId);
    await openBoard(ben);
    check(
      await eventually(async () => (await increments(ben)) === 'PI One'),
      'opens the first document and finds the same sprints',
    );
    await ben.fill('.pi-card__name', 'PI Renamed');
    check(
      await eventually(async () => (await increments(ada)) === 'PI Renamed'),
      'a change they make there appears for the person looking at the second document',
    );

    console.log('\n=== A viewer ===');
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['auditors']);
    await openDocument(vic, first.docId);
    await openBoard(vic);
    check(
      await eventually(async () => (await increments(vic)) === 'PI Renamed'),
      'sees the sprints',
    );
    check(
      await eventually(async () => /see them but not change them/.test(await noticeOf(vic))),
      'is told they cannot change them',
    );
    const seqBefore = (await theStore.plan.cadence(workspaceId)).seq;
    await vic.fill('.pi-card__name', 'Mallory');
    await vic.click('.timeline-view__add-pi');
    await sleep(3000);
    check(
      (await increments(vic)) === 'PI Renamed' &&
        (await increments(ben)) === 'PI Renamed' &&
        (await theStore.plan.cadence(workspaceId)).seq === seqBefore,
      'and what they try changes nothing, for them or for anyone else',
    );
    check(/view only/i.test((await vic.textContent('body')) ?? ''), 'the editor says why');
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
console.log('\nAll workspace cadence browser checks passed.');
