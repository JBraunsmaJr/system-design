/**
 * Scrum mode on a workspace's board, in a real browser against a real store
 * and a GitLab that is not one (lib/fakeGitlab.ts):
 *
 *  - an owner connects the workspace to GitLab in its settings;
 *  - the presenter goes through the team: next, back, a jump, the arrow keys,
 *    someone who is off, and the wrap-up;
 *  - a person's tickets by status, or only the stuck ones with the reasons;
 *  - a ticket opens over it, with its merge requests and its comments, and
 *    the keys are then the dialog's;
 *  - who has gone, the order and the notes are there after a reload and for
 *    someone else, who may only view and marks nobody;
 *  - someone who goes live is followed: the person, the mode and the ticket;
 *  - the board's cards say what merge requests are waiting for, there and in
 *    a document, and Escape leaves Focus and not the workspace;
 *  - someone mentioned in the workspace's view is told and taken there, and
 *    an owner is told that the GitLab token runs out.
 *
 * Run with: npx tsx scripts/verify-scrum-browser.ts
 * SCRUM_OUT names a directory to save screenshots in.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { join } from 'node:path';
import * as Y from 'yjs';
import { type DevServers, startDevServers } from './lib/devServers';
import { startFakeGitlab } from './lib/fakeGitlab';
import {
  createWorkspace,
  openLocationMenu,
  openWorkspaceSettings,
  showSettings,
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
import { createGitlabClient } from '../store/src/gitlab';
import { createSecretBox } from '../store/src/secrets';
import { createV2Api } from '../store/src/v2/api';
import { linkAccount } from '../src/collab/trusted/workspaceTeam';
import { seedYjsRequirementsDoc } from '../src/collab/stores/yjsRequirementsStore';
import { seedYjsProgramIncrementsDoc } from '../src/collab/stores/yjsProgramIncrementsStore';
import { createYjsTeamStore } from '../src/collab/stores/yjsTeamStore';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../src/domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../src/domain/requirements/requirementsTypes';
import { isoDateOf } from '../src/domain/timeline/retrospective';
import { cellTexts, itemRow, openItem } from './lib/requirementsTable';

const MENU = 'button:is([class*="picker__trigger"])';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function eventually(test: () => Promise<boolean>, timeoutMs = 15000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await sleep(100);
  }
}

const ADMIN_GROUP = 'notebook-admin';
const OUT = process.env.SCRUM_OUT;
const DAY = 24 * 60 * 60 * 1000;

async function startStore(appOrigin: string, gitlabUrl: string) {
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
      gitlab: {
        client: createGitlabClient({ url: gitlabUrl }),
        secrets: createSecretBox('scrum-suite-key-0123456789abcdef012345'),
      },
    }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    idp,
    workspaces,
    async stop() {
      server.closeAllConnections();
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
  const gitlab = await startFakeGitlab();

  try {
    servers = await startDevServers();
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startStore(appOrigin, gitlab.url);
    const theStore = store;

    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });
    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1600, height: 900 } });
      await context.addInitScript({
        content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
      });
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      page.on('dialog', (dialog) => void dialog.accept());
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
    const send = (page: Page, workspaceId: string, log: 'work' | 'team', update: Uint8Array) =>
      api(page, 'POST', `/workspaces/${workspaceId}/${log}/updates`, {
        bytes: Buffer.from(update).toString('base64'),
      });
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `scrum-${name}.png`) });
    };

    // --- A workspace with a sprint under way -----------------------------------------
    const ada = await openBrowser();
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    const W = (await theStore.workspaces.listWorkspaces())[0].workspaceId;
    const vic = await openBrowser();
    await signInAs(vic, 'vic', []);
    const { user } = await api<{ user: { userId: string } }>(vic, 'GET', '/me');
    await api(ada, 'PUT', `/workspaces/${W}/members/${user.userId}`, { role: 'viewer' });

    const today = isoDateOf(Date.now());
    const mr = (iid: number) => `${gitlab.url}/platform/payments/-/merge_requests/${iid}`;
    const links = (...iids: number[]) => iids.map((iid) => ({ id: `l-${iid}`, url: mr(iid) }));
    const old = new Date(Date.now() - 12 * DAY).toISOString();
    const item = (id: string, extra: Partial<RequirementItem>): RequirementItem =>
      ({
        id,
        typeId: 'ticket',
        title: `Title of ${id}`,
        body: '',
        points: 3,
        sprintId: 's2',
        status: 'in-progress',
        history: [{ id: `h-${id}`, at: old, field: 'created' }],
        ...extra,
      }) as RequirementItem;
    const work = new Y.Doc();
    seedYjsRequirementsDoc(work, {
      items: [
        item('WORK-1', { assigneeId: 'm-alex', status: 'in-progress', links: links(1, 4) }),
        item('WORK-2', { assigneeId: 'm-alex', status: 'todo' }),
        item('WORK-3', { assigneeId: 'm-alex', sprintId: 's1' }),
        item('WORK-4', { assigneeId: 'm-alex', status: 'done', links: links(2) }),
        item('WORK-5', { assigneeId: 'm-priya', status: 'in-progress' }),
        item('WORK-6', { assigneeId: 'm-jo', status: 'todo' }),
        item('WORK-7', { assigneeId: 'm-sam', status: 'in-review', links: links(3) }),
        item('WORK-8', { status: 'todo' }),
      ],
      itemTypes: BUILT_IN_ITEM_TYPES,
      categories: [],
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      relationships: [{ id: 'r-1', typeId: 'blocks', fromItemId: 'WORK-1', toItemId: 'WORK-2' }],
      nextSequence: {},
    } as unknown as RequirementsDocument);
    seedYjsProgramIncrementsDoc(work, [
      {
        id: 'pi-1',
        name: 'PI 1',
        startDate: isoDateOf(Date.now() - 18 * DAY),
        sprints: [
          { id: 's1', name: 'Sprint 13', durationDays: 14 },
          { id: 's2', name: 'Sprint 14', durationDays: 14 },
        ],
      },
    ]);
    await send(ada, W, 'work', Y.encodeStateAsUpdate(work));
    // Something moves after that: the store records it.
    const before = Y.encodeStateVector(work);
    for (const each of work.getMap<Y.Map<unknown>>('items').values()) {
      if (each.get('id') === 'WORK-1') each.set('status', 'in-review');
    }
    await send(ada, W, 'work', Y.encodeStateAsUpdate(work, before));
    const teamDoc = new Y.Doc();
    const team = createYjsTeamStore(teamDoc);
    for (const [id, name] of [
      ['m-alex', 'Alex Rivera'],
      ['m-priya', 'Priya Shah'],
      ['m-jo', 'Jo Lindqvist'],
      ['m-sam', 'Sam Okafor'],
    ]) {
      team.addMember({ id, name, ptoSpans: [] });
    }
    team.addPtoSpan('m-jo', {
      id: 'p-1',
      startDate: today,
      endDate: today,
      startHalfDay: 'full',
      endHalfDay: 'full',
    });
    // Ada runs the scrum and is not on the team: opening the workspace would
    // otherwise add them.
    const { user: adaUser } = await api<{ user: { userId: string } }>(ada, 'GET', '/me');
    linkAccount(teamDoc, team, adaUser.userId, null);
    await send(ada, W, 'team', Y.encodeStateAsUpdate(teamDoc));

    gitlab.tokens.set('glpat-good', {
      scopes: ['read_api'],
      projects: ['platform/payments'],
      expiresAt: isoDateOf(Date.now() + 5 * DAY),
    });
    gitlab.requests.set('platform/payments!4', { approvalsLeft: 1 });
    gitlab.requests.set('platform/payments!5', {
      title: 'Draft: #WORK-6 | Pay later',
      draft: true,
    });
    gitlab.requests.set('platform/payments!1', {
      pipeline: 'failed',
      threads: [false, false, false, true],
    });
    gitlab.requests.set('platform/payments!2', { state: 'merged' });
    gitlab.requests.set('platform/payments!3', { state: 'merged' });

    // --- Connecting GitLab ------------------------------------------------------------
    console.log('=== An owner connects GitLab ===');
    await openWorkspaceSettings(ada, 'Platform Team', 'gitlab');
    await ada.waitForSelector('#workspace-gitlab-token');
    await ada.fill('#workspace-gitlab-token', 'glpat-bad');
    await ada.click('.workspace-gitlab button:has-text("Save")');
    check(
      await eventually(async () =>
        /refused this token/.test(
          (await ada.textContent('.workspace-gitlab [role="alert"]')) ?? '',
        ),
      ),
      'a token GitLab refuses is not saved, and it says why',
    );
    await ada.fill('#workspace-gitlab-token', 'glpat-good');
    await ada.click('.workspace-gitlab button:has-text("Save")');
    await ada.waitForSelector('[data-gitlab-token]');
    check(
      !(await ada.content()).includes('glpat-good'),
      'one it accepts is saved, and is nowhere on the page afterward',
    );
    await ada.click('.workspace-gitlab button:has-text("Test")');
    check(
      await eventually(async () =>
        /accepted the token/.test(
          (await ada.textContent('.workspace-gitlab [role="status"]')) ?? '',
        ),
      ),
      'and can be tried again',
    );
    await shot(ada, '01-settings');
    for (const section of ['general', 'members', 'documents', 'automation'] as const) {
      await showSettings(ada, section);
      check(
        (await ada.locator('.workspace-settings__section:visible').count()) === 1,
        `the settings show one section at a time (${section})`,
      );
      await shot(ada, `01-settings-${section}`);
    }
    await ada.setViewportSize({ width: 600, height: 800 });
    check(
      await ada.$eval(
        '.workspace-settings__content',
        (content) => content.scrollWidth <= content.clientWidth,
      ),
      'and fit a narrow window',
    );
    await shot(ada, '01-settings-narrow');
    await ada.setViewportSize({ width: 1600, height: 900 });

    // --- The board --------------------------------------------------------------------
    const openBoard = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await page.click('.location-menu__workspace-page');
      await page.waitForSelector('.workspace-page');
      await page.click('.workspace-page .store-admin__tab:has-text("Board")');
      await page.waitForSelector('.timeline-view__meetings');
    };
    const startScrum = async (page: Page) => {
      await page.click('.timeline-view__meetings .status-picker__trigger');
      await page.click('.status-picker__option:text-is("Scrum")');
    };
    const openScrum = async (page: Page) => {
      await openBoard(page);
      await startScrum(page);
      await page.waitForSelector('.scrum');
    };
    const text = async (page: Page, selector: string) =>
      ((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
    const heading = (page: Page) => text(page, '.scrum__who h1');
    const at = (page: Page, name: string) => eventually(async () => (await heading(page)) === name);
    const standing = (page: Page, id: string) => text(page, `[data-member="${id}"] small`);
    const card = (page: Page, id: string) => page.locator(`.scrum [data-ticket="${id}"]`);
    const next = (page: Page) => page.click('.scrum__next');

    console.log('\n=== The board ===');
    const badge = (page: Page, id: string) =>
      page
        .locator(`.pi-board-item:has(.pi-board-item__id:text-is("${id}"))`)
        .locator('.merge-request-badge');
    // Before the board, which has GitLab asked about some of them.
    const lines = (within: string) =>
      eventually(async () => {
        const said = await ada.locator(`${within} .item-links`).first().textContent();
        return /Pipeline failed/.test(said!) && /3 unresolved threads/.test(said!);
      });
    const layout = (name: string) => ada.click(`button:has(span:text-is("${name}"))`);
    await showWorkspace(ada, 'Platform Team');
    await ada.click('.location-menu__workspace-page');
    await ada.waitForSelector('.workspace-page .requirements-view__search-input');
    await openItem(ada, 'WORK-1', '.workspace-page');
    check(
      await lines('.workspace-page .requirements-table__detail'),
      "in the workspace's Tickets, an open row says what its merge requests are waiting for",
    );
    await ada.fill('.requirements-view__search-input', 'WORK-4');
    const closed = await openItem(ada, 'WORK-4', '.workspace-page');
    check(
      await eventually(async () =>
        /Merged/.test((await closed.locator('.item-links').first().textContent()) ?? ''),
      ),
      'also a ticket that is done, which the board does not ask about',
    );
    await ada.fill('.requirements-view__search-input', '');
    await ada.locator('.item-links').first().scrollIntoViewIfNeeded();
    await shot(ada, '00-tickets-open');
    // Closed again: a finished ticket that is open is not left out below.
    for (const id of ['WORK-1', 'WORK-4']) {
      await itemRow(ada, id, '.workspace-page').locator('.requirements-table__title').click();
    }
    await layout('Split');
    await ada.fill('.requirements-view__search-input', 'WORK-1');
    check(await lines('.requirement-page'), 'and so does the ticket opened as a page');
    await ada.locator('.item-links').first().scrollIntoViewIfNeeded();
    await shot(ada, '00-tickets-page');
    check(
      (await ada
        .locator('.requirement-page .item-links__list li')
        .first()
        .evaluate(
          (one) => /!1/.test(one.textContent!) && /Pipeline failed/.test(one.textContent!),
        )) && (await ada.locator('.requirement-page a:has-text("!1")').count()) === 1,
      'under the link it is about, which is there once',
    );
    check(
      await eventually(async () =>
        /GitLab checked /.test(await text(ada, '.requirement-page .gitlab-status')),
      ),
      'with how long ago GitLab was asked',
    );
    const asked = await text(ada, '.requirement-page .gitlab-status__text');
    await ada.click('.requirement-page .gitlab-status button:has-text("Refresh")');
    check(
      await eventually(async () =>
        /GitLab checked /.test(await text(ada, '.requirement-page .gitlab-status')),
      ),
      `and a way to ask again (${asked})`,
    );
    check(
      await eventually(
        async () =>
          (await ada
            .locator('.requirements-outline .merge-request-badge')
            .first()
            .getAttribute('aria-label')) === 'Pipeline failed +2 more',
      ),
      'the list beside it marks the ticket',
    );
    await layout('Table');
    const cells = await ada
      .locator('.workspace-page .requirements-table__row')
      .first()
      .locator('[role="cell"]')
      .allTextContents();
    check(
      /^Sprint 14 \| (AR)?Alex Rivera \| 3 pts \| Pipeline failed \+2 more$/.test(
        cells.slice(-4).join(' | '),
      ),
      `a line says when, who, how big, and what its merge requests wait for (${cells.slice(-4).join(' | ')})`,
    );
    check(
      (await ada.getAttribute('.requirements-view__search-input', 'placeholder')) ===
        'Search tickets...',
      "a workspace's are tickets",
    );
    await ada.locator('.workspace-page .requirements-table__row [aria-expanded]').first().click();
    check(await lines('.requirement-detail'), 'and one opened in the table');
    await shot(ada, '00-tickets-table');
    await ada.locator('.workspace-page .requirements-table__row [aria-expanded]').first().click();
    await ada.fill('.requirements-view__search-input', '');
    await shot(ada, '00-tickets-table-all');
    const shown = async (page: Page) =>
      (
        await page
          .locator('.workspace-page .requirements-table__row')
          .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-requirement-id')))
      ).join();
    const showDone = ada.locator('.requirements-view__show-done input');
    check(
      !(await shown(ada)).includes('WORK-4') &&
        /Show done \(1\)/.test((await ada.textContent('.requirements-view__show-done'))!) &&
        /^8 tickets/.test((await ada.textContent('.requirements-coverage'))!),
      `a finished ticket is left out, and counted (${await shown(ada)})`,
    );
    await ada.fill('.requirements-view__search-input', 'WORK-4');
    check(
      await eventually(async () => (await shown(ada)) === 'WORK-4'),
      'looking for it finds it all the same',
    );
    await ada.fill('.requirements-view__search-input', '');
    const row2 = ada.locator('.requirements-table__row[data-requirement-id="WORK-2"]');
    // Which is what it says before anyone points at it, and after.
    await ada.mouse.move(0, 0);
    const resting = await cellTexts(ada, 'WORK-1', '.workspace-page');
    const hadMenus = await itemRow(ada, 'WORK-1', '.workspace-page').locator(MENU).count();
    await itemRow(ada, 'WORK-1', '.workspace-page').hover();
    await itemRow(ada, 'WORK-1', '.workspace-page').locator(MENU).first().waitFor();
    const awake = await cellTexts(ada, 'WORK-1', '.workspace-page');
    check(
      hadMenus === 0 && resting.join() === awake.join(),
      `a row looks the same before and after it has its menus (${resting.filter((said, n) => said !== awake[n])} -> ${awake.filter((said, n) => said !== resting[n])})`,
    );
    const setStatus = async (name: string) => {
      await row2.locator('[aria-label^="Status"], .status-picker__trigger').last().click();
      await ada.click(`.status-picker__option:has-text("${name}")`);
    };
    await setStatus('Done');
    check(
      (await eventually(async () => /Done/.test((await row2.textContent())!))) &&
        (await row2.count()) === 1,
      'one finished here stays where it is',
    );
    await setStatus('To Do');
    await shot(ada, '00-tickets-open-only');
    await ada.click('[aria-label^="Group by"]');
    await ada.click('.status-picker__option:text-is("Sprint")');
    const sprints = await ada.locator('.requirements-table__section-label').allTextContents();
    check(
      sprints.join() === 'Sprint 14 (current),Sprint 13',
      `by sprint, the current one is first (${sprints.join()})`,
    );
    await shot(ada, '00-tickets-by-sprint');
    await ada.click('[aria-label^="Group by"]');
    await ada.click('.status-picker__option:text-is("Type")');
    await ada.click('.requirements-view__show-done');
    check(
      (await showDone.isChecked()) &&
        (await eventually(async () => (await shown(ada)).includes('WORK-4'))),
      'Show done lists the finished ones too',
    );
    const columnHead = (name: string) =>
      ada.locator(`.requirements-table__sort:text-is("${name}")`);
    await columnHead('Assignee').click();
    check(
      (await shown(ada)) === 'WORK-1,WORK-2,WORK-3,WORK-4,WORK-6,WORK-5,WORK-7,WORK-8',
      `a heading sorts by its column, what has none last (${await shown(ada)})`,
    );
    await columnHead('Assignee').click();
    check((await shown(ada)).startsWith('WORK-7,WORK-5,WORK-6'), 'again, the other way around');
    await columnHead('Merge requests').click();
    check(
      (await shown(ada)).startsWith('WORK-1,WORK-7'),
      'by merge requests, what is blocked comes first',
    );
    await shot(ada, '00-tickets-sorted');
    await columnHead('Merge requests').click();
    await columnHead('Merge requests').click();
    check((await shown(ada)).startsWith('WORK-1,WORK-2,WORK-3'), 'and a third time puts it back');
    const groupBy = async (name: string) => {
      await ada.click('[aria-label^="Group by"]');
      await ada.click(`.status-picker__option:text-is("${name}")`);
    };
    await groupBy('Assignee');
    const people = await ada.locator('.requirements-table__section-label').allTextContents();
    check(
      people.join() === 'Alex Rivera,Priya Shah,Jo Lindqvist,Sam Okafor,Unassigned',
      `tickets can be grouped by who has them (${people.join()})`,
    );
    await shot(ada, '00-tickets-grouped');
    await groupBy('Type');
    await ada.click('button:has(span:text-is("Filter"))');
    await ada.click('.requirements-filter-bar button:has-text("Merge requests")');
    await ada.click('.filter-menu__option:has-text("In review")');
    check((await shown(ada)) === '', 'none waits only for a review');
    await ada.click('.filter-menu__option:has-text("Blocked")');
    check((await shown(ada)) === 'WORK-1', 'the filter finds what is blocked');
    await shot(ada, '00-tickets-filtered');
    await ada.keyboard.press('Escape');
    await ada.click('.requirements-filter-bar__clear');
    await ada.click('button:has(span:text-is("Filter"))');
    const row8 = ada.locator('.requirements-table__row[data-requirement-id="WORK-8"]');
    const setPriority = async (name: string) => {
      await row8.hover();
      await row8.locator('[aria-label^="Priority"]').click();
      await ada.click(`.status-picker__option:text-is("${name}")`);
    };
    await setPriority('High');
    check(
      (await eventually(async () => /High/.test((await row8.textContent())!))) &&
        (await ada.locator('.requirements-table__row.is-expanded').count()) === 0,
      'a value is changed in its line, which stays closed',
    );
    await row8.locator('.sprint-picker__trigger').click();
    await ada.click('.sprint-picker__search');
    check(
      (await ada.locator('.requirements-table__row.is-expanded').count()) === 0,
      'also with a click in the menu it opened',
    );
    await shot(ada, '00-tickets-row-menu');
    await ada.keyboard.press('Escape');
    await setPriority('No priority');
    await ada.fill('.requirements-view__search-input', '');
    await ada.click('.workspace-page__close');

    await openBoard(ada);
    check(
      await eventually(
        async () => (await badge(ada, 'WORK-1').textContent()) === 'Pipeline failed +2 more',
      ),
      'a card says the worst its merge requests are waiting for, and how many more there are',
    );
    check(
      /3 unresolved threads\n.*Needs 1 more approval/.test(
        (await badge(ada, 'WORK-1').getAttribute('title')) ?? '',
      ),
      'pointed at, all of it, a merge request a line',
    );
    check(
      (await badge(ada, 'WORK-7').textContent()) === 'Merged' &&
        (await badge(ada, 'WORK-4').count()) === 0 &&
        (await badge(ada, 'WORK-2').count()) === 0,
      'merged under an open ticket is said, and a ticket that is done says nothing',
    );
    await shot(ada, '00-board');
    await ada.click('.timeline-view__focus');
    await ada.waitForSelector('.timeline-view--focus');
    await ada.keyboard.press('Escape');
    check(
      (await eventually(async () => (await ada.locator('.timeline-view--focus').count()) === 0)) &&
        (await ada.locator('.workspace-page').count()) === 1,
      'Escape leaves Focus, and not the workspace',
    );

    console.log('\n=== One person at a time ===');
    await startScrum(ada);
    await ada.waitForSelector('.scrum');
    check(await at(ada, 'Alex Rivera'), 'it opens on the first person');
    check(/Sprint 14/.test(await text(ada, '.scrum__sprint')), 'with the sprint that is running');
    const column = async (status: string) =>
      ada.$$eval(`.scrum [data-status="${status}"] [data-ticket]`, (cards) =>
        cards.map((each) => each.getAttribute('data-ticket')).join(),
      );
    check(
      (await column('todo')) === 'WORK-2' &&
        (await column('in-review')) === 'WORK-1' &&
        (await column('done')) === 'WORK-4',
      'their tickets are in columns by status',
    );
    check(
      (await ada.locator('.scrum__left-over [data-ticket="WORK-3"]').count()) === 1,
      'and what an earlier sprint left unfinished is beneath',
    );
    check(
      await eventually(async () =>
        /3 unresolved threads/.test((await card(ada, 'WORK-1').textContent()) ?? ''),
      ),
      'a ticket says what its merge request is waiting for',
    );
    check(
      /Pipelines failed: 1/.test(await text(ada, '.scrum__totals')) &&
        /Unresolved threads: 3/.test(await text(ada, '.scrum__totals')),
      'and above them is what that comes to',
    );
    check(
      (await card(ada, 'WORK-1').locator('.scrum-card__change').allTextContents()).join() ===
        'In Progress → In Review',
      'a ticket that moved since the last scrum says from where to where',
    );
    check(
      (await card(ada, 'WORK-3').locator('.scrum-card__change').count()) === 0,
      'and one that did not says nothing',
    );
    check((await standing(ada, 'm-jo')) === 'Off today', 'someone who is off is marked');
    await shot(ada, '02-status');
    await next(ada);
    check(
      (await at(ada, 'Priya Shah')) && (await standing(ada, 'm-alex')) === 'Done',
      'Next marks one person done and goes to the next',
    );
    check(
      /^1 of 3 done$/.test(await text(ada, '.scrum__bar [role="status"]')),
      'the count leaves out who is off',
    );
    await ada.click('.scrum__footer button:has-text("Back")');
    check(
      (await at(ada, 'Alex Rivera')) && (await standing(ada, 'm-priya')) === 'Waiting',
      'Back marks nobody',
    );
    await ada.click('.scrum__who button:has-text("Clear done mark")');
    check(
      await eventually(async () => (await standing(ada, 'm-alex')) === 'Now'),
      'a done mark can be cleared',
    );
    await ada.keyboard.press('ArrowRight');
    await at(ada, 'Priya Shah');
    await ada.keyboard.press('ArrowRight');
    check(await at(ada, 'Sam Okafor'), 'the arrow keys do the same, and someone off is passed by');
    await ada.click('[data-member="m-jo"]');
    check(
      (await at(ada, 'Jo Lindqvist')) && (await card(ada, 'WORK-6').count()) === 1,
      'but can still be picked',
    );

    // --- Over it -----------------------------------------------------------------------
    console.log('\n=== A ticket opened over it ===');
    await ada.click('[data-member="m-alex"]');
    await at(ada, 'Alex Rivera');
    await card(ada, 'WORK-1').click();
    await ada.waitForSelector('.requirement-detail-modal');
    check(
      await eventually(async () =>
        /Pipeline failed/.test(
          (await ada.textContent('.requirement-detail-modal .item-links')) ?? '',
        ),
      ),
      'its dialog has the merge request in full',
    );
    await ada.locator('.requirement-detail-modal .item-links').scrollIntoViewIfNeeded();
    await shot(ada, '03-ticket');
    await ada.keyboard.press('ArrowRight');
    await ada.locator('.requirement-detail-modal textarea').last().click();
    await ada.keyboard.type('Waiting on the pipeline');
    await ada.keyboard.press('ArrowLeft');
    await ada.locator('.requirement-detail-modal button:text-is("Comment")').last().click();
    check(
      await eventually(async () => {
        const said = await api<{ comments: { items: { itemId: string; text: string }[] } }>(
          ada,
          'GET',
          `/workspaces/${W}/work/comments`,
        );
        return said.comments.items.some(
          (each) => each.itemId === 'WORK-1' && each.text === 'Waiting on the pipeline',
        );
      }),
      'a comment written there is on the ticket',
    );
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    check(
      (await ada.locator('.scrum').count()) === 1 && (await heading(ada)) === 'Alex Rivera',
      'Escape closes the ticket and not the scrum, and its arrow keys moved nobody',
    );

    // --- Stuck ------------------------------------------------------------------------
    console.log('\n=== Only what is stuck ===');
    await ada.click('.scrum__modes button:has-text("Stuck")');
    const stuck = await ada.$$eval('.scrum__stuck [data-ticket]', (cards) =>
      cards.map((each) => each.getAttribute('data-ticket')).join(),
    );
    check(stuck === 'WORK-1,WORK-2,WORK-3', `what cannot go on comes first (${stuck})`);
    const reasons = (await card(ada, 'WORK-1').textContent()) ?? '';
    check(
      /Pipeline failed/.test(reasons) && /In Review for less than a day/.test(reasons),
      'with why, and how long it has been where it is',
    );
    const requests = await card(ada, 'WORK-1').locator('.merge-requests__one').allTextContents();
    check(
      requests.length === 2 &&
        /!1.*Pipeline failed/.test(requests[0]) &&
        !/approval/.test(requests[0]) &&
        /!4.*Needs 1 more approval/.test(requests[1]) &&
        !/Pipeline/.test(requests[1]),
      `of its two merge requests, which one each problem is about (${requests.join(' | ')})`,
    );
    check(
      /Blocked by WORK-1/.test((await card(ada, 'WORK-2').textContent()) ?? '') &&
        /Left over from Sprint 13/.test((await card(ada, 'WORK-3').textContent()) ?? ''),
      'blocked, or left over',
    );
    await shot(ada, '04-stuck');
    check(
      (await standing(ada, 'm-sam')) === '1 stuck',
      'a merged merge request on an open ticket counts',
    );
    await next(ada);
    check(await at(ada, 'Sam Okafor'), 'someone with nothing stuck is passed by');
    await ada.click('.scrum__modes button:has-text("Status")');

    // --- Notes, and the end ------------------------------------------------------------
    console.log('\n=== Notes, and the wrap-up ===');
    await ada.fill('.scrum__note-input', 'Ask infra for a second staging cluster');
    await ada.keyboard.press('ArrowRight');
    check((await heading(ada)) === 'Sam Okafor', 'typing a note moves nobody');
    await ada.keyboard.press('Enter');
    await ada.fill('.scrum__note-input', 'Book the demo room');
    await ada.click('.scrum__notes button:has-text("Add")');
    check(
      await eventually(async () => (await ada.locator('.scrum-note').count()) === 2),
      'notes are added',
    );
    await ada.locator('.scrum-note:has-text("Book the demo room") input').check();
    await ada.click('[data-member="wrap-up"]');
    check(await at(ada, 'Wrap-up'), 'the last stop is the wrap-up');
    check(
      (await card(ada, 'WORK-8').count()) === 1 &&
        (await ada.locator('.scrum__open-notes li').count()) === 1,
      'with the tickets nobody has, and the notes still open',
    );
    const missing = await text(ada, '.scrum__who .scrum__dim');
    check(missing === 'Not gone yet: Sam Okafor', `it says who has not gone (${missing})`);
    await shot(ada, '05-wrap-up');

    // --- The order --------------------------------------------------------------------
    console.log('\n=== The order ===');
    const order = (page: Page) =>
      page.$$eval('.scrum-person', (people) =>
        people.map((each) => each.getAttribute('data-member')).join(),
      );
    await ada.click('.scrum__bar button:has-text("Start over")');
    await at(ada, 'Alex Rivera');
    check((await ada.locator('.scrum-person.is-done').count()) === 0, 'it can be started over');
    await next(ada);
    await at(ada, 'Priya Shah');
    const inOrder = await order(ada);
    await ada.click('.scrum__shuffle .toggle-slider');
    check(
      await eventually(async () => (await order(ada)) !== inOrder),
      'shuffling partway changes who is to come',
    );
    const mixed = await order(ada);
    check(mixed.startsWith('m-alex,m-priya,'), 'and not who has gone or is up now');

    // --- Someone else, and later --------------------------------------------------------
    console.log('\n=== After a reload, and for someone who may only view ===');
    await sleep(600);
    await ada.reload();
    await ready(ada);
    await openScrum(ada);
    check(
      (await at(ada, 'Priya Shah')) &&
        (await order(ada)) === mixed &&
        (await standing(ada, 'm-alex')) === 'Done',
      'it picks up where it was, in the same order',
    );
    await openScrum(vic);
    check(
      (await eventually(async () => (await order(vic)) === mixed)) &&
        (await vic.locator('.scrum-note').count()) === 2,
      'a viewer sees the same, and the notes',
    );
    check(
      (await vic.locator('.scrum__note-input').count()) === 0 &&
        (await vic.locator('.scrum-note input').first().isDisabled()) &&
        (await vic.locator('.scrum__shuffle input').isDisabled()),
      'and is not offered what they may not change',
    );
    const was = await heading(vic);
    await next(vic);
    await eventually(async () => (await heading(vic)) !== was);
    await sleep(500);
    check(
      (await heading(vic)) !== was && (await vic.locator('.scrum-person.is-done').count()) === 1,
      'they can move through it, and mark nobody',
    );

    // --- Following it --------------------------------------------------------------------
    console.log('\n=== Someone goes live ===');
    const live = (page: Page) => page.locator('.scrum__share');
    check((await live(vic).count()) === 0, 'someone who may only view cannot');
    await vic.keyboard.press('Escape');
    await vic.click('.workspace-page .store-admin__tab:has-text("Tickets")');
    await live(ada).click();
    check(
      await eventually(async () => /^Live/.test(((await live(ada).textContent()) ?? '').trim())),
      'an editor can, from the scrum',
    );
    const banner = vic.locator('.live-banner');
    check(
      await eventually(async () => (await banner.textContent())!.includes('is running the scrum')),
      'the others are told, whichever tab they are on',
    );
    await shot(vic, '06-banner');
    await banner.locator('button:has-text("Follow along")').click();
    await vic.waitForSelector('.scrum');
    const together = (name: string) => at(vic, name);
    check(
      (await together(await heading(ada))) &&
        /Following Ada/.test(await text(vic, '.scrum__following')),
      'following along opens it where they are',
    );
    const doneBefore = await ada.locator('.scrum-person.is-done').count();
    await next(ada);
    const second = await heading(ada);
    check(await together(second), `and goes where they go (${second})`);
    await ada.click('[data-member="m-alex"]');
    await together('Alex Rivera');
    await card(ada, 'WORK-1').click();
    check(
      await eventually(
        async () =>
          (await vic.locator('.requirement-detail-modal:has-text("WORK-1")').count()) === 1,
      ),
      'a ticket they open opens',
    );
    await shot(vic, '07-following');
    await ada.keyboard.press('Escape');
    check(
      await eventually(async () => (await vic.locator('.requirement-detail-modal').count()) === 0),
      'and closes when they close it',
    );
    await card(ada, 'WORK-1').click();
    const draft = vic.locator('.requirement-detail-modal .item-comments__composer textarea').last();
    await draft.click();
    await draft.pressSequentially('Half a thought');
    await ada.keyboard.press('Escape');
    await ada.click('.scrum__modes button:has-text("Stuck")');
    await eventually(async () => (await vic.locator('.scrum__stuck').count()) === 1);
    check(
      (await vic.locator('.scrum__stuck').count()) === 1 &&
        (await draft.inputValue()) === 'Half a thought',
      'the mode follows too, and a ticket someone is writing on stays open',
    );
    await draft.fill('');
    await vic.keyboard.press('Escape');
    await vic.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    await ada.click('.scrum__modes button:has-text("Status")');
    await vic.click('[data-member="m-sam"]');
    const rejoin = vic.locator('.scrum__bar button:has-text("Follow Ada")');
    check(
      (await at(vic, 'Sam Okafor')) && (await rejoin.count()) === 1,
      'someone who looks elsewhere is on their own',
    );
    await ada.click('[data-member="m-priya"]');
    await sleep(1000);
    check((await heading(vic)) === 'Sam Okafor', 'and is left there');
    await rejoin.click();
    check(await together('Priya Shah'), 'until they follow again');
    check(
      (await ada.locator('.scrum-person.is-done').count()) === doneBefore + 1,
      'only the presenter marked anyone done',
    );
    await live(ada).click();
    check(
      (await eventually(async () =>
        /Ada stopped presenting/.test(await text(vic, '.scrum__following')),
      )) && (await heading(vic)) === 'Priya Shah',
      'when they stop it says so, and stays where it was',
    );
    await vic.keyboard.press('Escape');
    await vic.waitForSelector('.scrum', { state: 'detached' });

    // --- Being told ----------------------------------------------------------------------
    console.log('\n=== Mentions, and the token running out ===');
    await vic.click('.pi-board-item:has(.pi-board-item__id:text-is("WORK-2"))');
    const comment = vic
      .locator('.requirement-detail-modal .item-comments__composer textarea')
      .last();
    await comment.click();
    await comment.pressSequentially('Can this wait, @a');
    await vic.waitForSelector('.item-comments__mentions [role="option"]');
    await vic.keyboard.press('Enter');
    await vic.keyboard.press('Control+Enter');
    check(
      await eventually(async () => (await vic.textContent('.item-comments__mention')) === '@Ada'),
      "someone can be mentioned in the workspace's own view",
    );
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.scrum', { state: 'detached' });
    const bell = async () => {
      if ((await ada.locator('.notifications-menu__dropdown').count()) === 0) {
        await ada.click('.workspace-page .notifications-menu__trigger');
      }
    };
    const notice = (words: string) => ada.locator(`.notifications-menu__open:has-text("${words}")`);
    await bell();
    check(
      (await eventually(async () => (await notice('mentioned you on WORK-2').count()) === 1)) &&
        (await notice('GitLab token expires').count()) === 1,
      'they are told, and an owner is told the token runs out',
    );
    await shot(ada, '08-notifications');
    await notice('mentioned you on WORK-2').click();
    check(
      await eventually(
        async () =>
          (await ada.locator('.workspace-page .item-comments__mention:visible').count()) === 1 &&
          (await ada.textContent('.store-admin__tab.is-current')) === 'Tickets',
      ),
      'the mention opens the ticket, from another tab too, at the comment',
    );
    await bell();
    await notice('GitLab token expires').click();
    check(
      await eventually(async () => ada.locator('[data-gitlab-token]').isVisible()),
      "and the warning opens the workspace's settings, where it is replaced",
    );
    await shot(ada, '09-token');
    await ada.keyboard.press('Escape');

    // --- In a document ---------------------------------------------------------------------
    console.log('\n=== The same ticket in a document ===');
    await ada.click('.workspace-page__close');
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    await ada.click('button[title^="Requirements"]');
    await ada.click('[aria-label="Add tickets from the workspace"]');
    await ada.locator('.workspace-items__row:has-text("WORK-1") input').check();
    await ada.click('.workspace-items button:has-text("Add 1 to this document")');
    await openItem(ada, 'WORK-1', '.app');
    check(
      await lines('.app .requirements-table__detail'),
      "a document's Requirements tab says what a workspace ticket's merge requests wait for",
    );
    await ada.click('button:has-text("Plan")');
    check(
      await eventually(async () =>
        /Pipeline failed/.test((await badge(ada, 'WORK-1').textContent())!),
      ),
      "a document's board says what its merge requests are waiting for",
    );
    const inDialog = () =>
      eventually(async () =>
        /3 unresolved threads/.test(
          (await ada.textContent('.requirement-detail-modal .item-links')) ?? '',
        ),
      );
    await ada.click('.pi-board-item:has(.pi-board-item__id:text-is("WORK-1"))');
    check(await inDialog(), 'as does the ticket opened from it');
    await shot(ada, '10-document');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    await ada.click('.plan-nav__item:has-text("Breakdown")');
    // Tied to no objective, it is folded away.
    await ada.click('button:has-text("Unfold all")');
    await ada.locator('[data-breakdown-item="WORK-1"]').first().click();
    check(await inDialog(), 'and from the Breakdown');
    await ada.keyboard.press('Escape');
    await openScrum(ada);

    // --- By itself -----------------------------------------------------------------------
    console.log('\n=== GitLab moves tickets by itself ===');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.scrum', { state: 'detached' });
    await ada.click('.workspace-page__close');
    // The ticket they were writing on.
    await vic.keyboard.press('Escape');
    await vic.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    const status = async (page: Page) =>
      (await page.textContent('.gitlab-status [role="status"]')) ?? '';
    check(
      await eventually(async () => /GitLab checked /.test(await status(vic))),
      'the board says when GitLab was asked',
    );
    await openWorkspaceSettings(ada, 'Platform Team', 'gitlab');
    const automation = ada.locator('[data-gitlab-automation]');
    const toggle = (words: string) =>
      automation.locator(`section[aria-label="${words}"] .toggle-switch`);
    await toggle('Link by title').click();
    check(
      await eventually(async () => /Linked 1 merge request/.test(await automation.innerText())),
      'linking by title says what it linked',
    );
    await toggle('Move tickets').click();
    const confirm = automation.locator('.workspace-gitlab__confirm');
    await confirm.waitFor();
    const planned = await confirm.innerText();
    check(
      /WORK-6 .+ to In Progress platform\/payments !5/.test(planned),
      `moving tickets says first which would move (${planned.split('\n').slice(0, 5).join(' / ')})`,
    );
    await confirm.scrollIntoViewIfNeeded();
    await shot(ada, '11-moves');
    await confirm.locator('button:has-text("Turn on")').click();
    check(
      await eventually(async () => /Moved \d+ ticket/.test(await automation.innerText())),
      'and moves them once that is agreed to',
    );
    check(
      (await ada.textContent('[data-gitlab-webhook-url]'))!.endsWith(
        `/v2/workspaces/${W}/gitlab/webhook`,
      ),
      'the webhook address is there to copy',
    );
    await ada.fill('#workspace-gitlab-webhook', 'a-secret-token-0123');
    await automation.locator('form button:has-text("Save")').click();
    await ada.waitForSelector('[data-gitlab-webhook]');
    await ada.locator('[data-gitlab-webhook]').scrollIntoViewIfNeeded();
    await shot(ada, '12-webhook');

    /** GitLab calls about the merge request of WORK-6, which is now so. */
    const becomes = (more: { pipeline?: string }) => {
      gitlab.requests.set('platform/payments!5', { title: '#WORK-6 | Pay later', ...more });
      return fetch(`${theStore.origin}/v2/workspaces/${W}/gitlab/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-gitlab-token': 'a-secret-token-0123' },
        body: JSON.stringify({
          object_kind: 'merge_request',
          project: { path_with_namespace: 'platform/payments' },
          object_attributes: { iid: 5, title: '#WORK-6 | Pay later' },
        }),
      });
    };
    check((await becomes({})).status === 200, 'GitLab can call it');
    const ready6 = vic.locator(
      '.pi-board-item:has(.pi-board-item__id:text-is("WORK-6")):has-text("Ready to merge")',
    );
    check(
      await eventually(async () => (await ready6.count()) > 0, 45_000),
      'and someone looking at the board sees it without doing anything',
    );
    check(
      await eventually(async () => /last event/.test(await status(vic)), 45_000),
      'with when GitLab last called',
    );
    await shot(vic, '13-board');
    await vic.click('.pi-board-item:has(.pi-board-item__id:text-is("WORK-6"))');
    check(
      await eventually(async () => {
        const said = (await vic.textContent('.requirement-detail-modal .item-links')) ?? '';
        const why = (await vic.textContent('.merge-requests__moved')) ?? '';
        return (
          /Linked by its title/.test(said) && /payments !5\) moved this to In Review/.test(why)
        );
      }),
      'the ticket says who moved it, and why the link is there',
    );
    await shot(vic, '14-ticket');

    // --- Someone who may only look ------------------------------------------------------
    console.log('\n=== Someone who may only look ===');
    // What on screen offers to change something. Commenting is for everyone.
    const offers = (page: Page) =>
      page.evaluate(() => {
        const found: string[] = [];
        const changes =
          /^(add|new|delete|remove|edit|write|assign|reserve|select|move|mark|manage|convert|child|double-click)\b/i;
        const all = document.querySelectorAll<HTMLElement>(
          '.workspace-page :is(button, input, textarea, [draggable="true"], .requirement-body__placeholder), .requirement-detail-modal :is(button, input, textarea, .requirement-body__placeholder)',
        );
        for (const each of all) {
          if (each.closest('.item-comments')) continue;
          // Settings of this browser's own.
          if (
            each.closest(
              '.workspace-page__landing, .breakdown__check, .requirements-view__show-done',
            )
          )
            continue;
          if (each.getClientRects().length === 0) continue;
          const name = (each.getAttribute('aria-label') ?? each.textContent ?? '').trim();
          if (each instanceof HTMLInputElement || each instanceof HTMLTextAreaElement) {
            const looks = /search|filter/i.test(`${each.className} ${each.placeholder}`);
            if (!each.readOnly && !each.disabled && !looks)
              found.push(`box: ${name || each.className || each.outerHTML.slice(0, 160)}`);
          } else if (each.draggable) {
            found.push(`drag: ${name.slice(0, 20)}`);
          } else if (!(each as HTMLButtonElement).disabled) {
            if (changes.test(name) || /picker__trigger/.test(each.className)) {
              if (
                !each.closest(
                  '.requirements-view__group-by, .backlog-panel__plan, .timeline-view__meetings',
                )
              )
                found.push(name);
            }
          }
        }
        return found;
      });
    const onlyLooks = async (where: string) => {
      const found = await offers(vic);
      check(found.length === 0, `${where} offers nothing that is refused (${found.join(', ')})`);
    };
    await onlyLooks('a ticket');
    check(
      /Jo Lindqvist/.test(await text(vic, '.requirement-detail-modal__pickers')) &&
        /3 pts/.test(await text(vic, '.requirement-detail-modal__pickers')),
      'and still says who has it, and how big it is',
    );
    await vic.keyboard.press('Escape');
    await onlyLooks('the board');
    await vic.locator('.pi-card__sprints-toggle').last().click();
    await onlyLooks("the board's list of sprints");
    await shot(vic, '15-board-viewer');
    await vic.click('.workspace-page .store-admin__tab:has-text("Tickets")');
    await vic.waitForSelector('.requirements-view__search-input');
    for (const name of ['Table', 'Split']) {
      await vic.click(`button:has(span:text-is("${name}"))`);
      if (name === 'Table') {
        await vic.locator('.requirements-table__row [aria-expanded]').first().click();
      }
      await onlyLooks(`Tickets as ${name}`);
      await shot(vic, `15-tickets-viewer-${name.toLowerCase()}`);
    }
    for (const name of ['Retro', 'Breakdown', 'Gantt', 'Team', 'Demos', 'Documents']) {
      await vic.click(`.workspace-page .store-admin__tab:has-text("${name}")`);
      await sleep(200);
      await onlyLooks(name);
      if (name === 'Team') {
        await vic.click('.team-view__tab:has-text("Capacity by sprint")');
        await onlyLooks("the team's capacity");
        await vic.click('.team-view__tab:has-text("Settings")');
        await onlyLooks("the team's settings");
        await shot(vic, '15-team-viewer');
      }
    }
    await openScrum(ada);
    // The board is still there beneath it.
    check((await offers(ada)).length > 0, 'where someone who may change things is offered them');

    // --- Told by the bell --------------------------------------------------------------
    console.log('\n=== What GitLab needs of someone ===');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.scrum', { state: 'detached' });
    const beforeJo = Y.encodeStateVector(teamDoc);
    linkAccount(teamDoc, team, adaUser.userId, 'm-jo');
    await send(ada, W, 'team', Y.encodeStateAsUpdate(teamDoc, beforeJo));
    await becomes({ pipeline: 'failed' });
    check(
      await eventually(async () => {
        await bell();
        if ((await notice('The pipeline failed on WORK-6').count()) === 1) return true;
        await ada.keyboard.press('Escape');
        await ada.click('.workspace-page .notifications-menu__trigger');
        return false;
      }, 20_000),
      'whoever has a ticket is told its pipeline failed',
    );
    await shot(ada, '16-bell');
    await notice('The pipeline failed on WORK-6').click();
    check(
      await eventually(
        async () => (await ada.textContent('.store-admin__tab.is-current')) === 'Tickets',
      ),
      'and it opens the ticket',
    );
    const myWork = ada.locator('button[aria-pressed]:has-text("My work")');
    await myWork.click();
    await ada.click('button:has(span:text-is("Table"))');
    check(
      await eventually(async () => (await shown(ada)) === 'WORK-6'),
      `My work shows only what they have (${await shown(ada)})`,
    );
    await shot(ada, '16-my-work');
    await myWork.click();
    check((await shown(ada)).split(',').length === 8, 'and everything again');
    await ada.click('.workspace-page .store-admin__tab:has-text("Board")');
    await startScrum(ada);
    await ada.waitForSelector('.scrum');

    // --- GitLab stops -----------------------------------------------------------------
    console.log('\n=== When GitLab refuses ===');
    gitlab.tokens.clear();
    await sleep(5200); // Past what is given again to someone who asks for it fresh.
    await ada.click('.scrum__bar button:has-text("Refresh")');
    check(
      await eventually(async () =>
        /refused the workspace/.test(await text(ada, '.scrum__bar .scrum-issue')),
      ),
      'that is said at the top, and the scrum goes on',
    );
    await ada.keyboard.press('Escape');
    check(
      (await eventually(async () => (await ada.locator('.scrum').count()) === 0)) &&
        (await ada.locator('.workspace-page').count()) === 1,
      'Escape leaves for the board',
    );
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await store?.stop();
    servers?.stop();
    await gitlab.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll scrum checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
