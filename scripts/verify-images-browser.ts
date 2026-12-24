/**
 * Images in a real browser (docs/store-images.md):
 *
 *  - with no store, one is pasted, dropped and chosen into a description, and
 *    is there after a reload, in a saved file and in the exports;
 *  - with one, the images of a document that joins a workspace move to the
 *    store, another person sees them, someone who may only view adds none,
 *    and a ticket made the workspace's takes its images along;
 *  - one that cannot be fetched says so by name.
 *
 * Run with: npx tsx scripts/verify-images-browser.ts
 * IMAGES_OUT names a directory to save screenshots in.
 */
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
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
import { createMemoryDocumentCatalog, workspaceWorkLogId } from '../store/src/documentCatalog';
import { createImageStore, createMemoryImageRows } from '../store/src/images/imageStore';
import { createMemoryBucket } from '../store/src/images/bucket';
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

const work = mkdtempSync(join(tmpdir(), 'images-'));
const ADMIN_GROUP = 'notebook-admin';
const RELAY_SECRET = 'images-suite-secret-not-for-use-0123456789abcdef';
const OUT = process.env.IMAGES_OUT;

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
  const bucket = createMemoryBucket();
  const images = createImageStore({
    rows: createMemoryImageRows(
      async (id) =>
        (await workspaces.getWorkspace(id)) !== null ||
        (await documents.head(id, { includeDeleted: true }).catch(() => null)) !== null,
    ),
    bucket,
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
      images,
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
    workspaces,
    /** How many images a document or a workspace has. */
    async imageCount(id: string) {
      let count = 0;
      for await (const page of bucket.list(`images/${encodeURIComponent(id)}/`))
        count += page.length;
      return count;
    },
    async stop() {
      await new Promise<void>((done) => server.close(() => done()));
      await idp.close();
    },
  };
}

/** A document with two tickets and nothing else. */
const FILE = join(work, 'images.json');
{
  const file = JSON.parse(readFileSync('fixtures/schema-0.10.json', 'utf8'));
  file.title = 'Image Notes';
  file.requirements.comments = [];
  file.requirements.items = file.requirements.items.filter(
    (item: { id: string }) => item.id !== 'OBJ-1',
  );
  file.demos = undefined;
  file.demoMedia = undefined;
  writeFileSync(FILE, JSON.stringify(file));
}

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  let store: Awaited<ReturnType<typeof startStore>> | undefined;
  try {
    servers = await startDevServers({ vitePort: 5279, signalingPort: 14565, quiet: true });
    browser = await chromium.launch({ headless: true });
    const appOrigin = servers.appUrl;
    store = await startStore(appOrigin);
    const theStore = store;

    const ready = (page: Page) =>
      page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
        timeout: 20000,
      });
    const openBrowser = async (withStore: boolean): Promise<Page> => {
      const context: BrowserContext = await browser!.newContext({
        viewport: { width: 1440, height: 900 },
      });
      if (withStore) {
        await context.addInitScript({
          content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
        });
      }
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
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
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `images-${name}.png`) });
    };
    const openFile = async (page: Page, path: string) => {
      await page.setInputFiles('input[type="file"][accept^="application/json"]', path);
    };
    const toRequirements = async (page: Page) => {
      await page.click('button[title^="Requirements"]');
      await page.waitForSelector('.requirements-view__search-input');
      await page.click('button:has(span:text-is("Cards"))');
      await page.waitForSelector('[data-requirement-id]');
    };
    const card = (page: Page, id: string) => page.locator(`[data-requirement-id="${id}"]`).first();
    /** How many images of a card are drawn, as opposed to only there. */
    const drawn = (page: Page, id: string) =>
      card(page, id)
        .locator('.requirement-body img.document-image')
        .evaluateAll((all) => all.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length);
    const shows = (page: Page, id: string, count: number) =>
      eventually(async () => (await drawn(page, id)) === count);
    const edit = async (page: Page, id: string) => {
      await card(page, id)
        .locator('.requirement-card__body-wrap')
        .dblclick({
          position: { x: 5, y: 5 },
        });
      const area = card(page, id).locator('.requirement-editor__textarea');
      await area.waitFor();
      await area.press('Control+End');
      return area;
    };
    /** A picture with `label` on it, drawn in the page. */
    const picture = async (page: Page, label: string, width: number, height: number) => {
      const url = await page.evaluate(
        ([text, w, h]) => {
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const context = canvas.getContext('2d')!;
          const fill = context.createLinearGradient(0, 0, w, h);
          fill.addColorStop(0, '#4f46e5');
          fill.addColorStop(1, '#0d9488');
          context.fillStyle = fill;
          context.fillRect(0, 0, w, h);
          context.fillStyle = '#fff';
          context.font = `${h / 4}px sans-serif`;
          context.fillText(text, w / 10, h / 2);
          return canvas.toDataURL('image/png');
        },
        [label, width, height] as const,
      );
      return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    };
    /** Pastes or drops a file onto a textarea, as the browser would. */
    const give = async (
      page: Page,
      area: Locator,
      how: 'paste' | 'drop',
      name: string,
      bytes: Buffer,
    ) => {
      const data = await page.evaluateHandle(
        ([base64, called]) => {
          const transfer = new DataTransfer();
          const raw = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          transfer.items.add(new File([raw], called, { type: 'image/png' }));
          return transfer;
        },
        [bytes.toString('base64'), name] as const,
      );
      await area.evaluate(
        (element, [kind, transfer]) => {
          const options = { bubbles: true, cancelable: true };
          element.dispatchEvent(
            kind === 'paste'
              ? new ClipboardEvent('paste', { ...options, clipboardData: transfer as DataTransfer })
              : new DragEvent('drop', { ...options, dataTransfer: transfer as DataTransfer }),
          );
        },
        [how, data] as const,
      );
    };
    const choose = async (page: Page, button: Locator, name: string, bytes: Buffer) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
      await chooser.setFiles({ name, mimeType: 'image/png', buffer: bytes });
    };
    const has = (area: Locator, text: RegExp) =>
      eventually(async () => text.test(await area.inputValue()));

    // --- No store ------------------------------------------------------------------
    console.log('=== With no store ===');
    const solo = await openBrowser(false);
    await openFile(solo, FILE);
    await solo.waitForSelector('.react-flow__node');
    await toRequirements(solo);
    const small = await picture(solo, 'Pasted', 600, 300);
    const area = await edit(solo, 'REQ-1');
    await give(solo, area, 'paste', 'Sign in [v2].png', small);
    check(
      await has(area, /!\[Sign in v2\]\(image:[0-9a-f]{64}\)/),
      'a pasted image is in the text by its name and its hash',
    );
    await area.press('End');
    await area.press('Enter');
    await give(solo, area, 'drop', 'Wide.png', await picture(solo, 'Dropped', 4000, 1000));
    check(await has(area, /!\[Wide\]/), 'so is a dropped one');
    await area.press('Enter');
    await choose(
      solo,
      card(solo, 'REQ-1').locator('button[aria-label="Image"]'),
      'Chosen.png',
      await picture(solo, 'Chosen', 500, 250),
    );
    check(
      (await has(area, /!\[Chosen\]/)) && (await area.isVisible()),
      'and a chosen one, with the text still open after',
    );
    await shot(solo, '01-editing');
    await area.press('Escape');
    check(await shows(solo, 'REQ-1', 3), 'the description shows all three');
    const widths = await card(solo, 'REQ-1')
      .locator('.requirement-body img')
      .evaluateAll((all) => all.map((e) => (e as HTMLImageElement).naturalWidth));
    check(
      widths.join() === '600,2560,500',
      `a very large one is scaled down (${widths.join()} pixels wide)`,
    );
    await shot(solo, '02-shown');

    const composer = card(solo, 'REQ-1').locator('.item-comments__composer textarea').last();
    if ((await composer.count()) === 0) {
      await card(solo, 'REQ-1').locator('button[aria-label*="omment"]').first().click();
    }
    await composer.click();
    await composer.pressSequentially('Like this: ');
    await give(solo, composer, 'paste', 'Sign in.png', small);
    check(await has(composer, /Like this: !\[Sign in\]/), 'a comment takes one too');
    await composer.press('Control+Enter');
    check(
      await eventually(
        async () => (await solo.locator('.item-comments__thread img.document-image').count()) === 1,
      ),
      'and shows it',
    );
    await shot(solo, '03-comment');

    // --- Demos -----------------------------------------------------------------------
    await solo.click('button[title^="Demos"]');
    await solo.click('button:has-text("New demo")');
    await solo.click('.demos-add button:has-text("Slide")');
    const slide = solo.locator('.demo-editor textarea').first();
    await slide.waitFor();
    await slide.click();
    await choose(
      solo,
      solo.locator('.demo-editor button:has-text("Add image to the text")'),
      'On a slide.png',
      small,
    );
    check(
      await eventually(
        async () => (await solo.locator('.demos-preview .demo-stage img').count()) === 1,
      ),
      'a slide shows one in its text',
    );
    await shot(solo, '04-slide');

    // --- Reload, files, exports --------------------------------------------------------
    console.log('\n=== Kept, saved and exported ===');
    await sleep(2500);
    await solo.reload();
    await ready(solo);
    await toRequirements(solo);
    check(await shows(solo, 'REQ-1', 3), 'they are there after a reload');

    const save = async (choice: string) => {
      await solo.click('button[title="Save"]');
      await solo.waitForSelector('.markdown-images');
      await shot(solo, '05-save');
      const [download] = await Promise.all([
        solo.waitForEvent('download'),
        solo.click(`.markdown-images__option:has-text("${choice}")`),
      ]);
      const path = join(work, download.suggestedFilename());
      await download.saveAs(path);
      return path;
    };
    const zipPath = await save('Zip file');
    const zipped = Object.keys(unzipSync(new Uint8Array(readFileSync(zipPath))));
    check(
      zipPath.endsWith('.zip') && zipped.filter((n) => n.includes('/images/')).length === 3,
      `saving gives a zip with the images in it (${zipped.join(', ')})`,
    );
    const jsonPath = await save('One .json file');
    check(
      Object.keys(JSON.parse(readFileSync(jsonPath, 'utf8')).images).length === 3,
      'or one file with them written in',
    );
    for (const path of [zipPath, jsonPath]) {
      const other = await openBrowser(false);
      await openFile(other, path);
      await other.waitForSelector('.react-flow__node');
      await toRequirements(other);
      check(
        await shows(other, 'REQ-1', 3),
        `opened in another browser, the ${path.split('.').pop()} shows them all`,
      );
      await other.context().close();
    }

    await solo.click('button[title^="Solution Requirement Document"]');
    await solo.waitForSelector('.srd-pdf-preview__pages canvas', { timeout: 60000 });
    const exportAs = async (button: string, choice?: string) => {
      const downloading = solo.waitForEvent('download', { timeout: 60000 });
      await solo.click(`button:has-text("${button}")`);
      if (choice) await solo.click(`.markdown-images__option:has-text("${choice}")`);
      return readFileSync((await (await downloading).path())!);
    };
    const imagesInPdf = (pdf: Buffer) => {
      const raw = pdf.toString('latin1');
      return [...raw.matchAll(/\/Subtype\s*\/Image[\s\S]{0,200}?\/Width (\d+)/g)].map((m) => +m[1]);
    };
    const pdf = await exportAs('Export PDF');
    if (OUT) writeFileSync(join(OUT, 'images.pdf'), pdf);
    const inPdf = imagesInPdf(pdf);
    check(
      [600, 2560, 500].every((width) => inPdf.includes(width)),
      `the PDF has the three (images ${inPdf.join()} pixels wide)`,
    );
    const parsed = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
    let stray = 0;
    let words = '';
    for (let n = 1; n <= parsed.numPages; n++) {
      for (const item of (await (await parsed.getPage(n)).getTextContent()).items) {
        if (!('str' in item) || !item.str.trim()) continue;
        words += item.str;
        if (item.transform[5] > 36 && item.transform[5] < 80) stray++;
      }
    }
    check(stray === 0 && !words.includes('[Wide]'), 'in the place of their names, on the page');
    const markdown = unzipSync(new Uint8Array(await exportAs('Export Markdown', 'Zip file')));
    const mdName = Object.keys(markdown).find((name) => name.endsWith('.md'))!;
    const md = strFromU8(markdown[mdName]);
    check(
      /!\[Wide\]\(images\/[^)]+\)/.test(md) && !md.includes('image:'),
      'the Markdown has them as files',
    );

    // --- A workspace --------------------------------------------------------------------
    console.log('\n=== The document joins a workspace ===');
    const ada = await openBrowser(true);
    ada.on('dialog', (dialog) => void dialog.accept());
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await openFile(ada, jsonPath);
    await ada.waitForSelector('.react-flow__node');
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    const W = (await theStore.workspaces.listWorkspaces())[0].workspaceId;
    const D = new URL(ada.url()).searchParams.get('doc') ?? '';
    const stored = (of: string) => theStore.imageCount(of);
    check(
      await eventually(async () => (await stored(D)) === 3),
      `its images move to the store (${await stored(D)})`,
    );
    await toRequirements(ada);
    check(await shows(ada, 'REQ-1', 3), 'and still show');
    const adding = await edit(ada, 'TICKET-1');
    await give(ada, adding, 'paste', 'Added.png', await picture(ada, 'Added', 400, 200));
    check(await has(adding, /!\[Added\]/), 'one added now is in the text');
    await adding.press('Escape');
    check((await stored(D)) === 4, 'and in the store');
    await sleep(2500);

    await theStore.workspaces.putGroupMapping({
      workspaceId: W,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    const vic = await openBrowser(true);
    await signInAs(vic, 'vic', ['/auditors']);
    await vic.goto(ada.url());
    await ready(vic);
    await toRequirements(vic);
    check(
      (await shows(vic, 'REQ-1', 3)) && (await shows(vic, 'TICKET-1', 1)),
      'someone else sees them all',
    );
    check(
      (await vic
        .locator('button[aria-label="Add an image"], button[aria-label="Image"]')
        .count()) === 0,
      'and, only viewing, is not offered to add one',
    );
    await shot(vic, '06-viewer');
    const outside = await fetch(`${theStore.origin}/v2/documents/${D}/images/${'0'.repeat(64)}`);
    check(outside.status === 401, 'without a session the store gives none');

    // --- Promotion -----------------------------------------------------------------------
    console.log('\n=== Its ticket becomes the workspace\u2019s ===');
    await ada.click('button[aria-pressed]:has-text("Select")');
    await ada.click('[aria-label="Select TICKET-1"]');
    const move = ada.locator('.bulk-edit-bar button:has-text("Move to workspace")');
    await eventually(async () => move.isEnabled());
    await move.click();
    await card(ada, 'WORK-1').waitFor({ timeout: 20000 });
    check((await stored(workspaceWorkLogId(W))) === 1, 'its image goes to the workspace');
    check(await shows(ada, 'WORK-1', 1), 'and shows in the ticket');

    // --- A copy ------------------------------------------------------------------------
    console.log('\n=== The document is copied into the browser ===');
    await openLocationMenu(ada);
    await ada.click('.location-menu__storage button, button.location-menu__storage');
    await ada.click('.document-manager__row.is-current .document-manager__duplicate');
    const copied = ada.locator('.document-manager__row:has-text("Copy of Image Notes")');
    await copied.waitFor();
    await Promise.all([ada.waitForNavigation(), copied.locator('.document-manager__open').click()]);
    await ready(ada);
    await toRequirements(ada);
    check(
      (await shows(ada, 'REQ-1', 3)) && new URL(ada.url()).searchParams.get('doc') !== D,
      'the copy has the images itself',
    );

    // --- Not available ------------------------------------------------------------------
    console.log('\n=== One that cannot be fetched ===');
    const storeImages = `${theStore.origin}/v2/**/images/*`;
    await vic.context().route(storeImages, (route) => route.abort());
    await vic.reload();
    await ready(vic);
    await toRequirements(vic);
    const absent = card(vic, 'REQ-1').locator(
      '.requirement-body .document-image--absent:not(.is-loading)',
    );
    check(
      (await eventually(async () => (await absent.count()) === 3)) &&
        /Wide/.test((await absent.allTextContents()).join()),
      'out of reach, its name is shown in its place',
    );
    await shot(vic, '07-absent');
    await vic.context().unroute(storeImages);
    check(
      await eventually(async () => (await drawn(vic, 'REQ-1')) === 3, 25000),
      'and the image, once it can be fetched again',
    );
  } finally {
    await browser?.close();
    servers?.stop();
    await store?.stop();
  }
  if (failures > 0) {
    console.error(`\n${failures} failed.`);
    process.exit(1);
  }
  console.log('\nAll image browser checks passed.');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
