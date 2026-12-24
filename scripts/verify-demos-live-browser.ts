/**
 * Following a demo live, in a browser (docs/demos.md, "Live presentation").
 *
 * The editor from the dev server and the real store service with the
 * workspace API and a real OIDC provider, each on its own origin. Separate
 * browser contexts are separate people: an owner, an editor and a viewer of
 * a workspace, and someone who is in no workspace at all.
 *
 * What is proved here:
 *   - an editor presents a demo live and the others are told, whatever view
 *     they are in, and can follow along;
 *   - a viewer follows too - through the store, not the document's live
 *     session - and sees each beat as the presenter reaches it;
 *   - a follower can browse on their own and rejoin;
 *   - a viewer is not offered a way to present, and the store refuses one
 *     who tries anyway;
 *   - another editor can take over, and everyone follows them instead;
 *   - when the presenter stops, followers are told;
 *   - someone outside the workspace, or not signed in, learns nothing.
 *
 * Run with: npx tsx scripts/verify-demos-live-browser.ts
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
import { createDocumentService, type DocumentRecord } from '../store/src/documentService';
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
const RELAY_SECRET = 'demos-live-suite-relay-secret-0123456789abcdef';
const OUT = process.env.DEMOS_OUT;
const FILE = join(mkdtempSync(join(tmpdir(), 'demos-live-')), 'with-demo.json');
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
    servers = await startDevServers({ vitePort: 5236, signalingPort: 14522, quiet: true });
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startStore(appOrigin);
    const theStore = store;

    const sockets = new Map<Page, string[]>();
    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript({
        content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
      });
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      const opened: string[] = [];
      sockets.set(page, opened);
      page.on('websocket', (socket) => opened.push(socket.url()));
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
      await openWorkspaceSettings(page, 'Platform Team');
      await page.waitForSelector('.trusted-workspace__open');
      await Promise.all([page.waitForNavigation(), page.click('.trusted-workspace__open')]);
      await ready(page);
    };
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `live-${name}.png`) });
    };

    const banner = (page: Page) => page.locator('.live-banner');
    const bannerText = async (page: Page) =>
      ((await banner(page).count()) ? ((await banner(page).textContent()) ?? '') : '').trim();
    const progress = async (page: Page) =>
      ((await page.textContent('.demo-player__progress')) ?? '').trim();
    const following = async (page: Page) =>
      ((await page.locator('.demo-player__following').count())
        ? ((await page.textContent('.demo-player__following')) ?? '')
        : ''
      ).trim();
    const present = async (page: Page) => {
      await page.click('button[title^="Demos"]');
      await page.waitForSelector('.demos-segments');
      await page.click('.demos-outline__actions button:has-text("Present")');
      await page.waitForSelector('.demo-player');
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

    // --- Setting up: a workspace document with a demo, and three people --------
    console.log('=== A workspace document with a demo ===');
    const ada = await openBrowser();
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await ada.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await ada.click('button[title^="Demos"]');
    await ada.waitForSelector('.demos-segments');
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    const [entry] = await theStore.catalog.listByWorkspace(workspace.workspaceId);
    const docId = entry.docId;
    const at = `/documents/${docId}/presentation`;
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
    await ada.click('button[title^="Demos"]');
    await ada.waitForSelector('.demos-segments');
    const total = Number(((await ada.textContent('.demos-preview__count')) ?? '').split('/')[1]);
    check(total === 8, `the document in the workspace has the demo, all ${total} beats of it`);

    const ben = await openBrowser();
    await signInAs(ben, 'ben', ['platform-eng']);
    await openShared(ben);
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openShared(vic);
    check(
      (await eventually(async () => {
        await vic.click('button[title^="Demos"]');
        return (await vic.locator('.demos-segment').count()) > 0;
      })) && (await bannerText(vic)) === '',
      'a viewer has the demo, and with nobody presenting is told nothing',
    );
    await vic.click('button[title^="Requirements"]').catch(() => {});

    const version = async () =>
      ((await theStore.documents.head(docId, { includeDeleted: true })) as DocumentRecord).version;
    const versionBefore = await version();

    // --- Presenting ------------------------------------------------------------
    console.log('\n=== An editor presents live ===');
    await present(ada);
    const goLive = ada.locator('.demo-player__share');
    check(
      (await goLive.count()) === 1 && /Go live/.test((await goLive.textContent()) ?? ''),
      'the presenter is offered "Go live"',
    );
    check(
      /including people who can only view it/.test((await goLive.getAttribute('title')) ?? ''),
      'which says who will be able to follow',
    );
    await sleep(600);
    check(
      (await bannerText(vic)) === '' && (await bannerText(ben)) === '',
      'presenting without going live tells nobody: it is a rehearsal',
    );
    await goLive.click();
    check(
      await eventually(async () => /Live/.test((await goLive.textContent()) ?? '')),
      'going live shows as live',
    );
    check(
      await eventually(async () =>
        /Ada is presenting\s+Sign-in review/.test(await bannerText(vic)),
      ),
      `a viewer is told who is presenting what, in whatever view they are in ("${await bannerText(vic)}")`,
    );
    check(
      await eventually(async () => /Ada is presenting/.test(await bannerText(ben))),
      'and so is an editor',
    );
    check((await bannerText(ada)) === '', 'the presenter is not told about their own');
    await shot(vic, '01-banner');

    console.log('\n=== A viewer follows ===');
    await banner(vic).locator('button:has-text("Follow along")').click();
    await vic.waitForSelector('.demo-player');
    check(
      (await progress(vic)) === `1 / ${total}` && /Following Ada/.test(await following(vic)),
      'following opens the demo on the beat the presenter is on',
    );
    check((await banner(vic).count()) === 0, 'and the notice goes away');
    check(
      (await vic.locator('.demo-player__share').count()) === 0,
      'a follower is not offered "Go live"',
    );
    await ada.keyboard.press('ArrowRight');
    await ada.keyboard.press('ArrowRight');
    check(
      await eventually(async () => (await progress(vic)) === `3 / ${total}`, 8000),
      `when the presenter moves, the viewer's screen follows (${await progress(vic)})`,
    );
    const sameBeat = async (a: Page, b: Page) =>
      (await a.textContent('.demo-player__bottom')) ===
      (await b.textContent('.demo-player__bottom'));
    check(await sameBeat(ada, vic), 'to the same beat, shown from their own copy of the document');
    await shot(vic, '02-following');
    await ada.keyboard.press('ArrowLeft');
    check(
      await eventually(async () => (await progress(vic)) === `2 / ${total}`, 8000),
      'going back is followed too',
    );

    console.log('\n=== Browsing on your own, and rejoining ===');
    await vic.keyboard.press('End');
    check(
      (await progress(vic)) === `${total} / ${total}` &&
        /Browsing on your own/.test(await following(vic)),
      'a follower who moves by themselves is left to it',
    );
    await ada.keyboard.press('ArrowRight');
    await ada.keyboard.press('ArrowRight');
    check(
      await eventually(async () => /Rejoin Ada at 4/.test(await following(vic)), 8000),
      'and is shown where the presenter has got to',
    );
    check((await progress(vic)) === `${total} / ${total}`, 'without being pulled there');
    await vic.click('.demo-player__following button');
    check(
      (await eventually(async () => (await progress(vic)) === `4 / ${total}`)) &&
        /Following Ada/.test(await following(vic)),
      'rejoining goes to where the presenter is now',
    );

    console.log('\n=== What a viewer may not do ===');
    check(
      !sockets.get(vic)!.some((url) => url.startsWith(servers!.relayUrl.replace(/^http/, 'ws'))),
      "the viewer followed without being in the document's live session",
    );
    const forged = await ask(vic, 'PUT', at, { demoId: 'x', beatKey: 'y', beatIndex: 0 });
    const ended = await ask(vic, 'DELETE', at);
    check(
      forged.status === 403 && ended.status === 403,
      'the store refuses a viewer who tries to present, or to end the presentation',
    );
    check((await progress(vic)) === `4 / ${total}`, 'and nothing changed for anyone');
    await vic.keyboard.press('Escape');
    await vic.waitForSelector('.demo-player', { state: 'detached' });
    await present(vic);
    check(
      (await vic.locator('.demo-player__share').count()) === 0,
      'presenting to themselves, a viewer is not offered "Go live"',
    );
    await vic.keyboard.press('Escape');
    check(
      await eventually(async () => /Ada is presenting/.test(await bannerText(vic))),
      'having left, they are offered the presentation again',
    );

    console.log('\n=== Nobody else learns anything ===');
    const oz = await openBrowser();
    const anonymous = await ask(oz, 'GET', at);
    check(anonymous.status === 401, 'someone not signed in is refused');
    await signInAs(oz, 'oz', []);
    const outside = await ask(oz, 'GET', at);
    const waiting = await ask(oz, 'GET', `${at}?since=0&wait=5`);
    check(
      outside.status === 404 &&
        waiting.status === 404 &&
        !/Sign-in|demo-|Ada/.test(outside.text + waiting.text),
      'someone outside the workspace is told there is no such document, and nothing about it',
    );
    check((await bannerText(oz)) === '', 'and their editor shows no presentation');

    console.log('\n=== Another editor takes over ===');
    await present(ben);
    const benLive = ben.locator('.demo-player__share');
    check(
      /Ada is presenting now/.test((await benLive.getAttribute('title')) ?? ''),
      'an editor about to go live is told someone already is',
    );
    await ben.keyboard.press('ArrowRight');
    await benLive.click();
    check(
      await eventually(async () => /Go live/.test((await goLive.textContent()) ?? '')),
      'the first presenter is no longer live',
    );
    check(
      await eventually(async () => /Ben is presenting/.test(await bannerText(ada))),
      'and is told who is presenting now',
    );
    check(
      await eventually(async () => /Ben is presenting/.test(await bannerText(vic))),
      'as is everyone else',
    );
    await banner(vic).locator('button:has-text("Follow along")').click();
    check(
      await eventually(async () => (await progress(vic)) === `2 / ${total}`),
      'following now follows the new presenter',
    );

    console.log('\n=== The presenter stops ===');
    await ben.keyboard.press('Escape');
    check(
      await eventually(async () => /Ben stopped presenting/.test(await following(vic))),
      'followers are told the presentation is over',
    );
    check((await progress(vic)) === `2 / ${total}`, 'and are left on the beat it ended on');
    check(
      await eventually(async () => (await bannerText(ada)) === ''),
      'the notice goes away for everyone else',
    );
    const afterwards = JSON.parse((await ask(vic, 'GET', at)).text) as {
      presentation: { live: boolean; position: unknown };
    };
    check(
      !afterwards.presentation.live && afterwards.presentation.position === null,
      'and the store says nobody is presenting',
    );
    check(
      (await version()) === versionBefore,
      'none of it changed the document: presenting is not an edit',
    );

    // --- Feedback ------------------------------------------------------------------
    console.log('\n=== A viewer leaves feedback ===');
    const feedbackAt = `/documents/${docId}/feedback`;
    const kept = async (page: Page) =>
      (
        JSON.parse((await ask(page, 'GET', feedbackAt)).text) as {
          feedback: {
            items: {
              id: string;
              text: string;
              status: string;
              requirementId: string | null;
              author: { name: string };
              place: { beatIndex: number; demoTitle: string; quote?: string };
            }[];
          };
        }
      ).feedback.items;
    const composer = (page: Page) => page.locator('.demo-player__feedback');
    // Selecting text on the beat says what the feedback is about.
    await vic.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('.demo-player__caption-title')!);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await vic.click('.demo-player__feedback-toggle');
    check(
      await eventually(
        async () =>
          ((await composer(vic).locator('.demo-feedback-composer__quote q').count())
            ? await composer(vic).locator('.demo-feedback-composer__quote q').textContent()
            : '') === 'Request arrives',
        5000,
      ),
      'text selected on the beat is offered as what the feedback is about',
    );
    await composer(vic).locator('textarea').fill('The token step went by too fast.');
    await vic.keyboard.press('ArrowRight');
    await vic.keyboard.press('End');
    check(
      (await progress(vic)) === `2 / ${total}`,
      'while typing feedback, the keys are the text’s and the demo stays where it is',
    );
    await composer(vic).locator('.demo-feedback-composer__send').click();
    check(
      await eventually(async () =>
        /Sent/.test(
          (await composer(vic).locator('.demo-feedback-composer__status').textContent()) ?? '',
        ),
      ),
      'someone who may only view the document leaves feedback from the presentation',
    );
    const [said] = await kept(vic);
    check(
      said?.text === 'The token step went by too fast.' &&
        said.author.name === 'Vic' &&
        said.place.beatIndex === 1 &&
        said.place.demoTitle === 'Sign-in review' &&
        said.place.quote === 'Request arrives' &&
        said.status === 'open',
      'the store has it, with who said it, the beat it was said on and the text it is about',
    );
    check(
      (await composer(vic).locator('.demo-feedback-composer__quote').count()) === 0 &&
        /too fast/.test((await composer(vic).locator('.demo-player__said').textContent()) ?? ''),
      'once sent, it is listed with what has been said about the beat, and the quote is let go',
    );

    // The presenter, still presenting, sees it arrive.
    await ada.keyboard.press('Home');
    await ada.keyboard.press('ArrowRight');
    check(
      await eventually(
        async () =>
          ((await ada.locator('.demo-player__feedback-count').count())
            ? await ada.textContent('.demo-player__feedback-count')
            : '') === '1',
        12000,
      ),
      'someone else in the presentation sees, on that beat, that feedback has been left',
    );
    await ada.click('.demo-player__feedback-toggle');
    check(
      /Vic/.test((await ada.textContent('.demo-player__said')) ?? '') &&
        /Request arrives/.test((await ada.textContent('.demo-player__said')) ?? '') &&
        /too fast/.test((await ada.textContent('.demo-player__said')) ?? ''),
      'and reads it there, with what it quotes, without leaving the presentation',
    );
    await shot(ada, '05-feedback-live');
    await ada.click('.demo-player__feedback-toggle');
    await composer(vic).locator('textarea').focus();
    await vic.keyboard.press('Escape');
    check(
      (await composer(vic).count()) === 0 && (await vic.locator('.demo-player').count()) === 1,
      'Escape puts the feedback away, not the presentation',
    );
    await shot(vic, '03-feedback-sent');
    await vic.keyboard.press('Escape');
    await vic.waitForSelector('.demo-player', { state: 'detached' });

    console.log('\n=== An editor reviews it ===');
    await ada.keyboard.press('Escape');
    await ada.waitForSelector('.demo-player', { state: 'detached' });
    const feedbackButton = ada.locator('.demos-outline__feedback');
    check(
      await eventually(async () => /Feedback 1/.test((await feedbackButton.textContent()) ?? '')),
      'the Demos view shows that there is feedback to read',
    );
    await feedbackButton.click();
    check(
      (await feedbackButton.getAttribute('aria-pressed')) === 'true',
      'the Feedback button shows that its panel is open',
    );
    const items = (page: Page) => page.locator('.demo-feedback__item');
    check(
      (await eventually(async () => (await items(ada).count()) === 1)) &&
        /Vic/.test((await items(ada).first().textContent()) ?? '') &&
        /too fast/.test((await items(ada).first().textContent()) ?? ''),
      'the panel lists it with its author',
    );
    check(
      (await items(ada).first().locator('.demo-feedback__quote').textContent()) ===
        'Request arrives',
      'and the text it is about',
    );
    await ada.click('.demos-segment >> nth=0');
    await items(ada).first().locator('.demo-feedback__place').click();
    check(
      await eventually(
        async () =>
          ((await ada.textContent('.demos-preview__count')) ?? '').replace(/\s/g, '') ===
          `2/${total}`,
      ),
      'and its place goes to the beat it was said on',
    );
    await shot(ada, '04-feedback-panel');
    await items(ada).first().locator('button:has-text("Resolve")').click();
    check(
      (await eventually(async () => (await kept(ada))[0]?.status === 'resolved')) &&
        (await eventually(async () => (await items(ada).count()) === 0)),
      'an editor resolves it, and it leaves the open list',
    );
    check(
      (await version()) === versionBefore,
      'none of this changed the document: feedback is kept beside it',
    );
    await ada.click('.demo-feedback__filter:has-text("Resolved")');
    await items(ada).first().locator('button:has-text("Reopen")').click();
    check(await eventually(async () => (await kept(ada))[0]?.status === 'open'), 'and reopens it');

    // Selecting with the mouse, on the kinds of beat that have text.
    const panelQuote = async () =>
      (await ada.locator('.demo-feedback .demo-feedback-composer__quote q').count())
        ? ((await ada.textContent('.demo-feedback .demo-feedback-composer__quote q')) ?? '')
        : '';
    await ada.click('.demos-segment >> nth=2');
    await ada.dblclick('.demos-preview__frame .demo-code__text >> nth=0');
    const codeQuote = await eventually(async () => (await panelQuote()) !== '', 5000);
    check(
      codeQuote,
      `a word of code can be selected to give feedback on ("${await panelQuote()}")`,
    );
    await ada.click('.demos-segment >> nth=0');
    check(
      await eventually(async () => (await panelQuote()) === '', 5000),
      'a selection belongs to its beat: another beat starts without one',
    );
    // On the text itself: the heading is wider than its words.
    const inText = await ada.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('.demos-preview__frame .demo-slide__title')!);
      const box = range.getClientRects()[0];
      return { x: box.left + 12, y: box.top + box.height / 2 };
    });
    await ada.mouse.dblclick(inText.x, inText.y);
    check(
      await eventually(async () => (await panelQuote()) !== '', 5000),
      `and so can a word of a slide ("${await panelQuote()}")`,
    );
    await ada.click('.demo-feedback .demo-feedback-composer__quote button');
    check((await panelQuote()) === '', 'which can be let go of');
    await ada.click('.demo-feedback__filter:has-text("All")');
    await items(ada).first().locator('button:has-text("Make a requirement")').click();
    check(
      await eventually(async () => /^REQ-/.test((await kept(ada))[0]?.requirementId ?? '')),
      'an editor makes a requirement of it, and the feedback records which',
    );
    const requirementId = (await kept(ada))[0].requirementId!;
    check(
      await eventually(async () =>
        ((await items(ada).first().locator('.demo-feedback__linked').textContent()) ?? '').includes(
          requirementId,
        ),
      ),
      'which the panel shows',
    );
    check(
      (await items(ada).first().locator('button:has-text("Make a requirement")').count()) === 0,
      'and does not offer to make twice',
    );
    await ada.click('button[title^="Requirements"]');
    check(
      await eventually(async () =>
        /The token step went by too fast\./.test((await ada.textContent('body')) ?? ''),
      ),
      'the requirement is in the Requirements view, titled with what was said',
    );

    console.log('\n=== What a viewer may do with feedback ===');
    await vic.click('button[title^="Demos"]');
    await vic.waitForSelector('.demos-segments');
    await vic.click('.demos-outline__feedback');
    await vic.click('.demo-feedback__filter:has-text("All")');
    check(
      (await eventually(async () => (await items(vic).count()) === 1)) &&
        (await items(vic)
          .locator('button:has-text("Resolve"), button:has-text("Reopen")')
          .count()) === 0 &&
        (await items(vic).locator('button:has-text("Make a requirement")').count()) === 0,
      'a viewer reads the feedback and is not offered resolving it or making requirements',
    );
    const refused = await ask(vic, 'PATCH', `${feedbackAt}/${said.id}`, { status: 'resolved' });
    check(refused.status === 403, 'and the store refuses a viewer who tries anyway');
    await vic.click('.demos-segment >> nth=0');
    await vic
      .locator('.demo-feedback .demo-feedback-composer__text')
      .fill('And one from the panel.');
    await vic.click('.demo-feedback .demo-feedback-composer__send');
    check(
      await eventually(async () => (await items(vic).count()) === 2),
      'a viewer leaves feedback from the panel too',
    );
    await ben.click('button[title^="Demos"]');
    await ben.waitForSelector('.demos-segments');
    check(
      await eventually(
        async () => /Feedback 2/.test((await ben.textContent('.demos-outline__feedback')) ?? ''),
        15000,
      ),
      'which other people see without doing anything',
    );
    await items(vic).nth(1).locator('.demo-feedback__remove').click();
    check(
      (await eventually(async () => (await items(vic).count()) === 1)) &&
        (await kept(vic)).length === 1,
      'and removes their own',
    );
    const outsideFeedback = await ask(oz, 'GET', feedbackAt);
    const outsideLeft = await ask(oz, 'POST', feedbackAt, {
      text: 'Hello',
      place: { demoId: 'x', beatKey: 'y', beatIndex: 0 },
    });
    check(
      outsideFeedback.status === 404 &&
        outsideLeft.status === 404 &&
        !/too fast|Vic/.test(outsideFeedback.text),
      'someone outside the workspace can neither read the feedback nor leave any',
    );

    // --- Without a store: a session started by link --------------------------------
    console.log('\n=== In a session started by link, with no store ===');
    const peer = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      contexts.push(context);
      const page = await context.newPage();
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      await page.goto(`${appOrigin}/system-design/`);
      await page.waitForSelector('.collab-panel__trigger');
      return page;
    };
    const host = await peer();
    await host.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await host.click('button[title^="Demos"]');
    await host.waitForSelector('.demos-segments');
    await present(host);
    check(
      (await host.locator('.demo-player__share').count()) === 0,
      'alone in a document there is nobody to present to, and "Go live" is not offered',
    );
    await host.keyboard.press('Escape');

    await host.click('.collab-panel__trigger');
    const settings = host.locator('.collab-panel__settings-toggle');
    await settings.waitFor();
    if ((await settings.getAttribute('aria-expanded')) !== 'true') await settings.click();
    await host.fill('#collab-panel-signaling-url', servers.relayUrl);
    await host.click('.collab-panel__primary-action:not(.collab-panel__resume)');
    await host.click('.collab-panel__trigger');
    await host.waitForSelector('.collab-panel__room-code');
    await host.click('.collab-panel__copy-button');
    await host.waitForSelector('.app-toast', { timeout: 15000 });
    const link = await host.evaluate(() => navigator.clipboard.readText());
    await host.keyboard.press('Escape');

    const guest = await peer();
    await guest.click('.collab-panel__trigger');
    await guest.fill('.collab-panel__join-input', link);
    await guest.click('.collab-panel__join-button');
    await guest.keyboard.press('Escape');
    check(
      await eventually(async () => {
        await guest.click('button[title^="Demos"]');
        return (await guest.locator('.demos-segment').count()) === 5;
      }),
      'someone joining the session receives the demo',
    );

    await present(host);
    const hostLive = host.locator('.demo-player__share');
    check(
      /Everyone in this session can follow/.test((await hostLive.getAttribute('title')) ?? ''),
      'in a session, "Go live" is offered, and says the session will see it',
    );
    await hostLive.click();
    check(
      await eventually(async () => /is presenting\s+Sign-in review/.test(await bannerText(guest))),
      `the other person is told (${await bannerText(guest)})`,
    );
    await banner(guest).locator('button:has-text("Follow along")').click();
    await guest.waitForSelector('.demo-player');
    await host.keyboard.press('ArrowRight');
    await host.keyboard.press('ArrowRight');
    check(
      await eventually(async () => (await progress(guest)) === `3 / ${total}`, 8000),
      'and follows the presenter from beat to beat',
    );

    // The guest takes over from inside the Demos tab.
    await guest.keyboard.press('Escape');
    await present(guest);
    await guest.locator('.demo-player__share').click();
    check(
      await eventually(async () => /Go live/.test((await hostLive.textContent()) ?? '')),
      'when the other person goes live, the first stops being',
    );
    check(
      await eventually(async () => /is presenting/.test(await bannerText(host))),
      'and is offered theirs',
    );
    await guest.keyboard.press('Escape');
    check(
      await eventually(async () => (await bannerText(host)) === ''),
      'which ends when they leave the presentation',
    );

    console.log('\n=== Feedback where there is no store ===');
    await present(guest);
    await guest.keyboard.press('ArrowRight');
    await guest.click('.demo-player__feedback-toggle');
    await guest.locator('.demo-player__feedback textarea').fill('Could this slide come first?');
    await guest.keyboard.press('Control+Enter');
    check(
      await eventually(async () =>
        /Sent/.test((await guest.textContent('.demo-feedback-composer__status')) ?? ''),
      ),
      'in a session by link, feedback is left the same way',
    );
    await host.keyboard.press('Escape');
    await host.waitForSelector('.demo-player', { state: 'detached' });
    check(
      await eventually(async () =>
        /Feedback 1/.test((await host.textContent('.demos-outline__feedback')) ?? ''),
      ),
      'and reaches the other person as part of the document',
    );
    await host.click('.demos-outline__feedback');
    check(
      /Could this slide come first\?/.test((await host.textContent('.demo-feedback__item')) ?? ''),
      'who reads it in the panel',
    );
    await host.click('.demo-feedback__item button:has-text("Resolve")');
    await guest.keyboard.press('Escape');
    await guest.keyboard.press('Escape');
    await guest.waitForSelector('.demo-player', { state: 'detached' });
    check(
      await eventually(async () =>
        /^Feedback$/.test(((await guest.textContent('.demos-outline__feedback')) ?? '').trim()),
      ),
      'and resolves it, for both of them',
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
console.log('\nAll live demo checks passed.');
