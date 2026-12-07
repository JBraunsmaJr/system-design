/**
 * Comments on a workspace document, mentions and notifications, in a browser.
 *
 * The editor from the dev server, the real store service with the workspace
 * API, and a real OIDC provider, as in verify-workspace-team-browser.ts.
 * Separate browser contexts stand in for separate people.
 *
 * What is proved here that the Node suites cannot:
 *   - an item's comments take the whole width of the item, not one column;
 *   - typing "@" in a comment offers the people the document is shared
 *     with, and choosing one mentions them;
 *   - the person mentioned sees a count on the bell, in whatever document
 *     they have open;
 *   - choosing the notification opens the document, the item and the
 *     comment, and marks it read;
 *   - a notification can be marked unread again and dismissed, and the
 *     store remembers both.
 *
 * Run with: npx tsx scripts/verify-comments-browser.ts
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
    directory,
    workspaces,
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
    servers = await startDevServers({ vitePort: 5231, signalingPort: 14517, quiet: true });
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
    const closeAll = async (page: Page) => {
      await closeLocationMenu(page);
      await closeWorkspaceSettings(page);
    };
    const badge = async (page: Page) =>
      (await page.locator('.notifications-menu__badge').count())
        ? ((await page.textContent('.notifications-menu__badge')) ?? '').trim()
        : '';
    const shot = (page: Page, name: string) =>
      process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null;

    console.log('=== A document in a workspace, shared with two people ===');
    const ada = await openBrowser();
    theStore.idp.setSubject('ada', 'Ada');
    theStore.idp.setClaims({ groups: [ADMIN_GROUP] });
    await Promise.all([ada.waitForNavigation(), ada.click('.account-menu__sign-in')]);
    await ready(ada);
    await createWorkspace(ada, 'Platform Team');
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    await closeAll(ada);
    await ada.evaluate(`window.__PERF__.loadFixture("small")`);
    await addToWorkspace(ada);
    const docId = new URL(ada.url()).searchParams.get('doc') ?? '';
    check(docId !== '', 'the document is in the workspace');

    // Ed signs in, which is how the store comes to know him, and is then
    // added to the workspace as someone who may only read.
    const ed = await openBrowser();
    await signInAs(ed, 'ed', []);
    const edUser = (await theStore.directory.listUsers()).find((u) => u.displayName === 'Ed')!;
    await theStore.workspaces.putMember({
      workspaceId: workspace.workspaceId,
      userId: edUser.userId,
      role: 'viewer',
      addedBy: null,
    });
    await closeAll(ed);
    check(
      (await ed.locator('.notifications-menu__trigger').count()) === 1 && (await badge(ed)) === '',
      'someone signed in has a bell, with nothing on it yet',
    );

    console.log('\n=== Commenting, and mentioning someone ===');
    await closeAll(ada);
    await ada.click('button[title^="Requirements"]');
    // The document has no requirements yet: the first one is opened as it
    // is added.
    await ada.click('.add-item-dropdown__primary-btn');
    await ada.waitForSelector('.item-comments');
    const itemId = (await ada.evaluate(() => {
      const panel = document.querySelector('.item-comments');
      return panel?.closest('[data-requirement-id]')?.getAttribute('data-requirement-id') ?? '';
    })) as string;
    const widths = (await ada.evaluate(() => {
      const panel = document.querySelector('.item-comments')!;
      const holder = panel.closest('.requirement-detail, .requirement-page')!;
      const style = getComputedStyle(holder);
      const inner =
        holder.getBoundingClientRect().width -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      return { panel: panel.getBoundingClientRect().width, inner };
    })) as { panel: number; inner: number };
    check(
      widths.panel > widths.inner * 0.9,
      `the comments take the whole width of the item (${Math.round(widths.panel)} of ${Math.round(widths.inner)}px)`,
    );
    const input = ada.locator('.item-comments__composer textarea').last();
    await input.click();
    await input.pressSequentially('Is this right, @e');
    await ada.waitForSelector('.item-comments__mentions [role="option"]');
    check(
      (await ada.locator('.item-comments__mentions [role="option"]').allTextContents()).join() ===
        'Ed',
      'typing "@" offers the people the document is shared with, and not oneself',
    );
    await shot(ada, 'mention-list');
    await ada.keyboard.press('Enter');
    check(
      (await input.inputValue()) === 'Is this right, @Ed ',
      'choosing someone puts their name in the comment',
    );
    await input.pressSequentially('?');
    await ada.keyboard.press('Control+Enter');
    await ada.waitForSelector('.item-comments__mention');
    check(
      ((await ada.textContent('.item-comments__mention')) ?? '') === '@Ed' &&
        (await input.inputValue()) === '',
      'the comment is kept, and shows who it mentions',
    );
    await shot(ada, 'comment');
    check((await badge(ada)) === '', 'whoever wrote it is not told about it');

    // In every layout: the comments as wide as what holds them, and each
    // thread and the box to type in as wide as the comments.
    for (const layout of ['Table', 'Cards', 'Split']) {
      await ada.click(`.requirements-view button:has-text("${layout}")`);
      // The table and the outline open an item when it is chosen; a card
      // is open already.
      if ((await ada.locator('.item-comments').count()) === 0) {
        await ada
          .locator('.requirements-table__row, .requirements-outline__select')
          .first()
          .click();
      }
      await ada.waitForSelector('.item-comments__thread');
      const sizes = (await ada.evaluate(() => {
        const panel = document.querySelector('.item-comments')!;
        const holder = panel.parentElement!;
        const style = getComputedStyle(holder);
        return {
          holder:
            holder.getBoundingClientRect().width -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) -
            parseFloat(style.borderLeftWidth) -
            parseFloat(style.borderRightWidth),
          panel: panel.getBoundingClientRect().width,
          thread: panel.querySelector('.item-comments__thread')!.getBoundingClientRect().width,
          input: panel.querySelector('.item-comments__composer textarea')!.getBoundingClientRect()
            .width,
          page: document.querySelector('.requirements-view')!.getBoundingClientRect().width,
        };
      })) as Record<string, number>;
      const full = (part: number, whole: number) => Math.abs(part - whole) < 2;
      check(
        full(sizes.panel, sizes.holder) &&
          full(sizes.thread, sizes.panel) &&
          full(sizes.input, sizes.panel) &&
          sizes.panel > sizes.page * 0.5,
        `${layout}: comments fill their container (${Math.round(sizes.panel)} of ${Math.round(sizes.holder)}px; page ${Math.round(sizes.page)}px)`,
      );
      await shot(ada, `layout-${layout.toLowerCase()}`);
    }

    console.log('\n=== Being told ===');
    await ed.reload();
    await ready(ed);
    check(
      await eventually(async () => (await badge(ed)) === '1'),
      'the person mentioned sees a count on the bell, with another document open',
    );
    await ed.click('.notifications-menu__trigger');
    await ed.waitForSelector('.notifications-menu__item');
    const said = ((await ed.textContent('.notifications-menu__item')) ?? '').replace(/\s+/g, ' ');
    check(
      said.includes(`Ada mentioned you on ${itemId}`) &&
        said.includes('Is this right, @Ed ?') &&
        said.includes('Platform Team') &&
        (await ed.locator('.notifications-menu__item.is-unread').count()) === 1,
      'the notification says who, on what, and how the comment begins',
    );
    await shot(ed, 'notifications');
    await Promise.all([ed.waitForNavigation(), ed.click('.notifications-menu__open')]);
    await ready(ed);
    check(
      new URL(ed.url()).searchParams.get('doc') === docId,
      'choosing it opens the document it is about',
    );
    check(
      await eventually(
        async () =>
          (await ed.locator('.item-comments__mention').count()) === 1 &&
          !new URL(ed.url()).searchParams.has('comment'),
      ),
      'and the item, with the comment on screen',
    );
    await shot(ed, 'arrived');
    check(
      await eventually(async () => (await badge(ed)) === ''),
      'which marks it read: the bell has no count',
    );
    check(
      (await ed.locator('.item-comments__delete').count()) === 0 &&
        (await ed.locator('.item-comments__composer textarea').count()) > 0,
      'someone who may only read can reply and cannot delete',
    );

    console.log('\n=== Read, unread, dismissed ===');
    await ed.click('.notifications-menu__trigger');
    await ed.waitForSelector('.notifications-menu__item');
    check(
      (await ed.locator('.notifications-menu__item.is-unread').count()) === 0,
      'it is still listed, as read',
    );
    await ed.click('.notifications-menu__action[aria-label="Mark as unread"]');
    check(await eventually(async () => (await badge(ed)) === '1'), 'it can be marked unread again');
    await ed.reload();
    await ready(ed);
    check(await eventually(async () => (await badge(ed)) === '1'), 'which the store remembers');
    await ed.click('.notifications-menu__trigger');
    await ed.waitForSelector('.notifications-menu__item');
    await ed.click('.notifications-menu__action[aria-label="Dismiss"]');
    check(
      await eventually(
        async () =>
          (await ed.locator('.notifications-menu__item').count()) === 0 &&
          (await ed.locator('.notifications-menu__empty').count()) === 1 &&
          (await badge(ed)) === '',
      ),
      'and dismissed, which empties the list',
    );
    check(
      (await ada.locator('.item-comments__mention').count()) === 1,
      'the comment itself is untouched',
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
console.log('\nAll comment and notification browser checks passed.');
