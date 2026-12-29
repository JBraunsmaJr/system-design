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
 *    someone else, who may only view and marks nobody.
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
    const links = (iid: number) => [{ id: 'l-1', url: mr(iid) }];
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
        item('WORK-1', { assigneeId: 'm-alex', status: 'in-progress', links: links(1) }),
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
    await send(ada, W, 'team', Y.encodeStateAsUpdate(teamDoc));

    gitlab.tokens.set('glpat-good', { scopes: ['read_api'], projects: ['platform/payments'] });
    gitlab.requests.set('platform/payments!1', {
      pipeline: 'failed',
      threads: [false, false, false, true],
    });
    gitlab.requests.set('platform/payments!2', { state: 'merged' });
    gitlab.requests.set('platform/payments!3', { state: 'merged' });

    // --- Connecting GitLab ------------------------------------------------------------
    console.log('=== An owner connects GitLab ===');
    await openWorkspaceSettings(ada, 'Platform Team');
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
    await ada.locator('.workspace-gitlab').scrollIntoViewIfNeeded();
    await shot(ada, '01-settings');

    // --- The board --------------------------------------------------------------------
    const openBoard = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await page.click('.location-menu__workspace-page');
      await page.waitForSelector('.workspace-page');
      await page.click('.workspace-page .store-admin__tab:has-text("Board")');
      await page.waitForSelector('.timeline-view__scrum');
    };
    const openScrum = async (page: Page) => {
      await openBoard(page);
      await page.click('.timeline-view__scrum');
      await page.waitForSelector('.scrum');
    };
    const text = async (page: Page, selector: string) =>
      ((await page.locator(selector).first().textContent()) ?? '').replace(/\s+/g, ' ').trim();
    const heading = (page: Page) => text(page, '.scrum__who h1');
    const at = (page: Page, name: string) => eventually(async () => (await heading(page)) === name);
    const standing = (page: Page, id: string) => text(page, `[data-member="${id}"] small`);
    const card = (page: Page, id: string) => page.locator(`.scrum [data-ticket="${id}"]`);
    const next = (page: Page) => page.click('.scrum__next');

    console.log('\n=== One person at a time ===');
    await openScrum(ada);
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
          (await ada.textContent('.requirement-detail-modal .merge-requests')) ?? '',
        ),
      ),
      'its dialog has the merge request in full',
    );
    await ada.locator('.requirement-detail-modal .merge-requests').scrollIntoViewIfNeeded();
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
