/**
 * Vulnerability scans of a workspace's services, in a real browser against a
 * real store:
 *
 *  - scans of two services are imported for a release, and a third service
 *    shows as not scanned;
 *  - what a vulnerability is and what fixes it is read in the app, from the
 *    release, a ticket and the history, with nothing asked of another site;
 *  - a ticket is made for what was found, and importing a scan again makes
 *    no second scan or ticket;
 *  - a decision is recorded, and stands in the next release;
 *  - shipping is warned about and not stopped; a vulnerability published
 *    after is added to the shipped release, beside what stood when it shipped;
 *  - a ticket says how to fix each vulnerability once, with a priority;
 *  - the Security tab lists everything that was found, to filter and act on;
 *  - Ctrl+K finds a vulnerability, in the workspace and in a document;
 *  - its demo says what its own view does, and can leave security out;
 *  - someone who may only view sees it and can change nothing;
 *  - a document in no workspace shows nothing of it, and a file saved from
 *    one that is in a workspace has nothing of it.
 *
 * Run with: npx tsx scripts/verify-workspace-security-browser.ts
 * SECURITY_OUT names a directory to save screenshots in.
 */
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import type { AddressInfo } from 'net';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
async function eventually(test: () => Promise<boolean>, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

const ADMIN_GROUP = 'notebook-admin';
const RELAY_SECRET = 'workspace-security-suite-secret-0123456789abcdef';
const OUT = process.env.SECURITY_OUT;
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

/** As GitHub writes them, with an image that must not be fetched. */
const ADVISORY = [
  '### Impact',
  'A crafted certificate writes past the end of a buffer.',
  '',
  '![diagram](https://images.example/overflow.png)',
  '',
  '### Workarounds',
  '- Turn off `client_auth`.',
].join('\n');

/** As the others do: one long paragraph. */
const PARAGRAPH =
  'An issue was discovered in how a renegotiated session is resumed. By default, if the library is given a session whose ticket was issued under another configuration, it will drop the earlier verification result. However, it does so incorrectly: the result is kept in a second structure that is not cleared, and __proto__ style names are not checked. An attacker who can open many connections can use this to have a revoked certificate accepted, and therefore to pose as a client that no longer has access. Services that do not ask clients for a certificate are unaffected, as are the ones that keep no sessions. Restarting the service clears what is kept, and limits it until it can be upgraded.';

/** A Trivy report of `artifact`, with one entry for each vulnerability. */
const trivy = (artifact: string, createdAt: string, found: [string, string, string][]) =>
  JSON.stringify({
    SchemaVersion: 2,
    CreatedAt: createdAt,
    ArtifactName: artifact,
    ArtifactType: 'container_image',
    Metadata: { RepoDigests: [`${artifact.split(':')[0]}@sha256:${'ab'.repeat(32)}`] },
    Results: [
      {
        Target: artifact,
        Class: 'os-pkgs',
        Type: 'debian',
        Vulnerabilities: found.map(([id, pkg, severity]) => ({
          VulnerabilityID: id,
          PkgName: pkg,
          InstalledVersion: '1.0.0',
          ...(severity === 'LOW' ? {} : { FixedVersion: '1.0.1' }),
          Severity: severity,
          Title: `${pkg}: a flaw`,
          Status: severity === 'LOW' ? 'will_not_fix' : 'fixed',
          Description: severity === 'CRITICAL' ? ADVISORY : PARAGRAPH,
          CVSS: { nvd: { V3Score: 9.8, V3Vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' } },
          PublishedDate: '2026-08-20T00:00:00Z',
          CweIDs: ['CWE-787'],
          References: [`https://nvd.nist.gov/vuln/detail/${id}`],
          PrimaryURL: `https://avd.aquasec.com/nvd/${id.toLowerCase()}`,
        })),
      },
    ],
  });

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  const contexts: BrowserContext[] = [];
  let store: Awaited<ReturnType<typeof startStore>> | undefined;
  const folder = mkdtempSync(join(tmpdir(), 'security-scans-'));
  const scanFile = (name: string, content: string) => {
    const path = join(folder, name);
    writeFileSync(path, content);
    return path;
  };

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
    /** What was asked of anything but this computer. */
    const outside: string[] = [];
    const openBrowser = async (): Promise<Page> => {
      const context = await browser!.newContext({ viewport: { width: 1440, height: 950 } });
      await context.addInitScript({
        content: `window.__APP_CONFIG__ = Object.assign({}, window.__APP_CONFIG__, { STORE_URL: ${JSON.stringify(theStore.origin)}, RELAY: ${JSON.stringify(servers!.relayUrl)} });`,
      });
      contexts.push(context);
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
      page.on('request', (request) => {
        const { protocol, hostname } = new URL(request.url());
        if (/^(http|ws)/.test(protocol) && !['localhost', '127.0.0.1'].includes(hostname)) {
          outside.push(request.url());
        }
      });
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
    const shot = async (page: Page, name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `security-${name}.png`) });
    };
    const openWorkspace = async (page: Page) => {
      await showWorkspace(page, 'Platform Team');
      await page.click('.location-menu__workspace-page');
      await page.waitForSelector('.workspace-page');
    };
    const tab = (page: Page, name: string) =>
      page.click(`.workspace-page .store-admin__tab:text-is("${name}")`);
    const addRelease = async (page: Page, name: string, date: string) => {
      await page.click('button:has-text("Add Marker")');
      await page.click('.add-milestone-modal__type-btn:has-text("Release")');
      await page.fill('#milestone-name', name);
      await page.fill('#milestone-date', date);
      await page.click('.add-milestone-modal__form button[type="submit"]');
      await page.waitForSelector('.add-milestone-modal', { state: 'detached' });
      // It opens once it is made.
      await page.waitForSelector('.release-section');
      await closeRelease(page);
    };
    const openRelease = async (page: Page, name: string) => {
      await page.click(`.milestones-section__chip:has-text("${name}")`);
      await page.waitForSelector('.release-section');
    };
    const closeRelease = async (page: Page) => {
      await page.keyboard.press('Escape');
      await page.waitForSelector('.milestone-detail-modal__header', { state: 'detached' });
    };
    const section = (page: Page) => page.locator('.security-section');
    const service = (page: Page, name: string) =>
      page.locator(`.security-section [data-service="${name}"]`);
    const says = (page: Page, name: string, words: RegExp) =>
      eventually(async () => words.test((await service(page, name).textContent()) ?? ''));
    const pickFiles = async (page: Page, files: string[]) => {
      await page.setInputFiles('.security-dialog input[type="file"]', files);
      await page.waitForSelector('.security-file');
    };
    const importAll = async (page: Page) => {
      await page.click('.security-dialog button:has-text("Import ")');
      await page.waitForSelector('.security-dialog', { state: 'detached' });
    };

    // --- Services and scans --------------------------------------------------------
    console.log('=== Scans are imported for a release ===');
    const ada = await openBrowser();
    await signInAs(ada, 'ada', [ADMIN_GROUP]);
    await createWorkspace(ada, 'Platform Team');
    await ada.keyboard.press('Escape');
    await openWorkspace(ada);
    await tab(ada, 'Board');
    await addRelease(ada, 'Orders one', '2026-10-01');
    await addRelease(ada, 'Orders two', '2026-12-01');
    await tab(ada, 'Security');
    await shot(ada, '00-empty');
    await ada.click('button:has-text("Add service")');
    await ada.fill('#new-service-name', 'Shipping');
    await ada.click('button:has-text("Save Service")');
    check(
      await eventually(
        async () => (await ada.locator('[data-tracked-service="Shipping"]').count()) === 1,
      ),
      'a service can be added before it is scanned',
    );
    const orders1 = scanFile(
      'orders-1.json',
      trivy('ghcr.io/acme/orders:1.0', '2026-09-01T10:00:00Z', [
        ['CVE-2026-0001', 'openssl', 'CRITICAL'],
        ['CVE-2026-0002', 'openssl', 'HIGH'],
        ['CVE-2026-0003', 'curl', 'LOW'],
      ]),
    );
    const billing1 = scanFile(
      'billing-1.json',
      trivy('ghcr.io/acme/billing:1.0', '2026-09-01T11:00:00Z', []),
    );
    const wrong = scanFile('notes.json', '{"hello":"world"}');
    await tab(ada, 'Board');
    await openRelease(ada, 'Orders one');
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [orders1, billing1, wrong]);
    check(
      await eventually(async () =>
        /Trivy/.test((await ada.textContent('[data-scan-file="notes.json"]')) ?? ''),
      ),
      'a file that is not a scan says so, and does not stop the others',
    );
    check(
      (await ada.inputValue('[aria-label="Name of the new service for orders-1.json"]')) ===
        'orders',
      'a new service is suggested by the image’s name',
    );
    await shot(ada, '01-import');
    await importAll(ada);
    check(
      (await says(ada, 'orders', /1 Critical/)) && (await says(ada, 'orders', /1 High/)),
      'a service shows what its scan found, by severity',
    );
    check(
      await says(ada, 'billing', /No vulnerabilities/),
      'one whose scan found nothing says that',
    );
    check(await says(ada, 'Shipping', /Not scanned/), 'and one with no scan is not scanned');
    check(
      /1 critical finding is still open\. Not scanned: Shipping\./.test(
        (await ada.textContent('[data-shipping-concerns]')) ?? '',
      ),
      'shipping it is warned about',
    );
    await service(ada, 'orders').locator('.security-service__toggle').click();
    check(
      (await service(ada, 'orders').locator('[data-finding]').count()) === 2,
      'critical and high are listed first',
    );
    await service(ada, 'orders').locator('button:has-text("of lower severity")').click();
    check(
      (await service(ada, 'orders').locator('[data-finding]').count()) === 3,
      'and the rest when asked for',
    );
    await shot(ada, '02-release');

    // --- About a vulnerability -------------------------------------------------------
    console.log('\n=== A vulnerability is read about in the app ===');
    const about = ada.locator('.vulnerability');
    await ada.click('[aria-label="About CVE-2026-0001 in openssl"]');
    const facts = (await about.textContent()) ?? '';
    check(
      /Upgrade openssl1\.0\.01\.0\.1or later/.test(facts) &&
        /9\.8CVSS, from NVD/.test(facts) &&
        /NetworkAttacked from/.test(facts) &&
        /Published Aug 20, 2026/.test(facts),
      'it says what fixes it and how bad it is',
    );
    check(
      /writes past the end of a buffer/.test(facts) &&
        (await about.locator('h3:text-is("Workarounds")').count()) === 1 &&
        (await about.locator('li code:text-is("client_auth")').count()) === 1,
      'and what it is, laid out as it was written',
    );
    check((await about.locator('img').count()) === 0, 'with no image from another site');
    await shot(ada, '08-vulnerability');
    const links = about.locator('.vulnerability__references a');
    check(!(await links.first().isVisible()), 'its references are out of the way');
    await about.locator('summary:has-text("References (2)")').click();
    check(await links.first().isVisible(), 'until asked for');
    await ada.keyboard.press('Escape');
    await ada.click('[aria-label="About CVE-2026-0002 in openssl"]');
    const clipped = about.locator('.vulnerability__text--clipped');
    check(
      (await clipped.count()) === 1 && /__proto__/.test((await clipped.textContent()) ?? ''),
      'a long description is cut short, and plain text is left as it is',
    );
    await shot(ada, '11-long');
    await about.locator('button:text-is("Read more")').click();
    check((await clipped.count()) === 0, 'and can be read whole');
    await ada.keyboard.press('Escape');
    await ada.click('[aria-label="About CVE-2026-0003 in curl"]');
    check(
      /No fixed version of curl.*will not fix/.test((await about.textContent()) ?? ''),
      'one with no fix says so, and why',
    );
    await shot(ada, '12-no-fix');
    await ada.click('.security-dialog button:text-is("Decide")');
    await ada.click('.security-dialog button:text-is("Description and fix")');
    check((await about.count()) === 1, 'it can be read while deciding');
    await ada.keyboard.press('Escape');
    check(
      (await about.count()) === 0 && (await ada.locator('.security-dialog').count()) === 1,
      'and Escape goes back to the decision',
    );
    await ada.keyboard.press('Escape');

    // --- Tickets --------------------------------------------------------------------
    console.log('\n=== A ticket is made for what was found ===');
    await ada.click('[aria-label="Select CVE-2026-0001 in openssl"]');
    await ada.click('[aria-label="Select CVE-2026-0002 in openssl"]');
    await section(ada).locator('button:has-text("Create tickets")').click();
    await shot(ada, '06-tickets');
    check(
      (await ada.locator('[aria-label="Tickets to create"] li').count()) === 1,
      'two findings in one package make one ticket',
    );
    await ada.click('.security-dialog button:text-is("Create tickets")');
    check(
      await eventually(
        async () =>
          (await service(ada, 'orders').locator('button:text-is("WORK-1")').count()) === 2,
      ),
      'each finding shows its ticket, numbered like any other of the workspace',
    );
    check(
      (await ada
        .locator('[aria-label="Work in this release"] [data-release-item="WORK-1"]')
        .count()) === 1,
      'and it ships in the release',
    );
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [orders1]);
    check(
      /Already imported/.test((await ada.textContent('.security-file')) ?? '') &&
        (await ada.locator('.security-dialog button:has-text("Import 0")').isDisabled()),
      'the same scan again is known, and not imported twice',
    );
    await ada.keyboard.press('Escape');
    check(
      (await ada.locator('.security-dialog').count()) === 0 &&
        (await ada.locator('.release-section').count()) === 1,
      'Escape closes that dialog and not the release',
    );
    await ada.click('[aria-label="Select CVE-2026-0001 in openssl"]');
    await section(ada).locator('button:has-text("Create tickets")').click();
    check(
      /already cover/.test((await ada.textContent('.security-dialog')) ?? ''),
      'a finding with an open ticket gets no second one',
    );
    await ada.keyboard.press('Escape');

    // --- Decisions --------------------------------------------------------------------
    console.log('\n=== A decision is recorded ===');
    await ada.click('[aria-label^="Decision on CVE-2026-0002"]');
    await ada.click('.security-dialog .status-picker__trigger');
    await ada.click('.status-picker__option:has-text("Not affected")');
    const save = ada.locator('.security-dialog button:has-text("Save decision")');
    check(await save.isDisabled(), 'one that needs a reason cannot be saved without it');
    await ada.fill('.security-dialog textarea', 'That code is never called.');
    await shot(ada, '07-decision');
    await save.click();
    check(
      await says(ada, 'orders', /1 not affected/),
      'it no longer counts, and the release says how many do not',
    );
    check(
      !/1 High/.test(
        (await service(ada, 'orders').locator('.severity-counts').textContent()) ?? '',
      ),
      'and its figures follow',
    );
    const before = async () =>
      (
        await ada.locator('.security-services .milestone-detail-modal__work-row').allTextContents()
      ).join('|');

    // --- The demo ----------------------------------------------------------------------
    console.log('\n=== The release’s demo ===');
    await ada.click('.release-section__demo');
    await ada.waitForSelector('[data-release-stop="security"]');
    check(
      /2 outstanding · 2 of 3 services scanned/.test(
        (await ada.textContent('[data-release-stop="security"]')) ?? '',
      ),
      'it says what the release does: one critical and one low, and one service not scanned',
    );
    await ada.click('[data-release-stop="security"]');
    await ada.waitForSelector('.release-demo__stage .demo-plan');
    check(
      await eventually(async () =>
        /orders.*1 critical, 1 low/s.test((await ada.textContent('.release-demo__stage')) ?? ''),
      ),
      'its slide shows where each service stands',
    );
    await shot(ada, '03-demo');
    await ada.fill('.release-demo__note', 'One to go.');
    await ada.click('label:has-text("Show security") input');
    check(
      (await ada.locator('[data-release-stop="security"]').count()) === 0 &&
        !/outstanding/.test((await ada.textContent('.release-demo__stage')) ?? ''),
      'security can be left out of it',
    );
    await ada.click('label:has-text("Show security") input');
    await ada.click('[data-release-stop="security"]');
    check((await ada.inputValue('.release-demo__note')) === 'One to go.', 'and its note is kept');
    await ada.keyboard.press('Escape');

    // --- Shipping -----------------------------------------------------------------------
    console.log('\n=== The release ships ===');
    await ada.click('.release-section__ship');
    check(
      await eventually(async () =>
        /When it shipped: 1 critical, 1 low outstanding/.test(
          (await section(ada).textContent()) ?? '',
        ),
      ),
      'an open critical does not stop it',
    );
    check(
      (await section(ada).locator('button:has-text("Import scans")').count()) === 1,
      'and scans can still be imported for it',
    );
    const frozen = await before();
    check(/1 Critical/.test(frozen) && /1 not affected/.test(frozen), 'it shows what stood');
    await closeRelease(ada);

    console.log('\n=== The next release ===');
    await openRelease(ada, 'Orders two');
    const orders2 = scanFile(
      'orders-2.json',
      trivy('ghcr.io/acme/orders:2.0', '2026-11-01T10:00:00Z', [
        ['CVE-2026-0001', 'openssl', 'CRITICAL'],
        ['CVE-2026-0002', 'openssl', 'HIGH'],
        ['CVE-2026-0009', 'bash', 'HIGH'],
      ]),
    );
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [orders2]);
    check(
      (await ada.locator('[aria-label="Service for orders-2.json: orders"]').count()) === 1,
      'the service is known by what it was called before',
    );
    await importAll(ada);
    check(
      await says(ada, 'orders', /1 new · 2 carried over · 1 resolved · 1 not affected/),
      'it says what is new, carried over and resolved, and the decision stands',
    );
    await shot(ada, '04-next');
    await ada.click('.release-section__demo');
    await ada.click('[data-release-stop="security"]');
    const stage = ada.locator('.release-demo__stage');
    check(
      (await eventually(async () => /1 resolved/.test((await stage.textContent()) ?? ''))) &&
        !/CVE-/.test((await stage.textContent()) ?? ''),
      'its demo counts what was resolved and does not name it',
    );
    await ada.click('label:has-text("List what was resolved (1)") input');
    check(
      await eventually(async () =>
        /Vulnerabilities resolved.*1 resolved.*CVE-2026-\d+.* · orders/s.test(
          (await stage.textContent()) ?? '',
        ),
      ),
      'unless it is asked to, on a slide of its own',
    );
    await shot(ada, '21-demo-resolved');
    await ada.click('.release-demo button:has-text("Create demo")');
    await ada.waitForSelector('.release-demo', { state: 'detached' });
    const listing = ada.locator('.demo-check:has-text("List each vulnerability resolved") input');
    check(
      await eventually(async () => await listing.isChecked()),
      'the demo made from it keeps that choice, to be changed there too',
    );
    await shot(ada, '22-demo-segment');
    await tab(ada, 'Board');
    await openRelease(ada, 'Orders two');
    await closeRelease(ada);
    await openRelease(ada, 'Orders one');
    await eventually(async () => (await before()) === frozen);
    check((await before()) === frozen, 'the release that shipped shows what it did');
    await closeRelease(ada);
    check(
      (await ada.locator('.filter-menu__trigger[aria-label^="Filter by service"]').count()) === 1,
      'the board can be filtered by service',
    );
    await tab(ada, 'Security');
    await ada.click('.security-pages button:has-text("Services")');
    await ada.click('[data-tracked-service="orders"] button:has-text("History")');
    check(
      await eventually(
        async () =>
          (await ada.locator('.security-dialog tbody tr').count()) === 4 &&
          (await ada.locator('.security-dialog td:text-is("Reported")').count()) === 6,
      ),
      'a service’s history shows each finding in each release',
    );
    const backdrop = await ada.locator('.modal-overlay').last().boundingBox();
    check(backdrop?.width === 1440, 'in a dialog over the whole page');
    await shot(ada, '05-history');
    await ada.click('[aria-label="About CVE-2026-0009 in bash"]');
    check(/Upgrade bash/.test((await about.textContent()) ?? ''), 'each to be read about');
    await ada.keyboard.press('Escape');
    check(
      (await ada.locator('.security-dialog').count()) === 1,
      'and closed without closing the history',
    );
    await ada.keyboard.press('Escape');

    await tab(ada, 'Tickets');
    await ada.click('[data-requirement-id="WORK-1"]');
    await ada.click('.security-ticket-facts');
    check(
      await eventually(async () =>
        /Upgrade openssl.*buffer/s.test((await about.textContent()) ?? ''),
      ),
      'whoever has the ticket reads what to fix and how',
    );
    check(
      (await ada.locator('[data-ticket-finding]').count()) === 2,
      'for each finding it is to fix',
    );
    await shot(ada, '09-ticket');
    await ada.keyboard.press('Escape');

    // --- Published after it shipped ---------------------------------------------------
    console.log('\n=== A vulnerability is published after a release shipped ===');
    const again = scanFile(
      'orders-1-again.json',
      trivy('ghcr.io/acme/orders:1.0', '2026-12-01T10:00:00Z', [
        ['CVE-2026-0001', 'openssl', 'CRITICAL'],
        ['CVE-2026-0050', 'libcrypto3', 'CRITICAL'],
        ['CVE-2026-0050', 'libssl3', 'CRITICAL'],
        ['CVE-2026-0050', 'libtls3', 'CRITICAL'],
      ]),
    );
    // A release is taken to ship at the end of its day.
    await ada.clock.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await tab(ada, 'Board');
    await openRelease(ada, 'Orders one');
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [again]);
    await importAll(ada);
    check(
      (await says(ada, 'orders', /4 Critical.*3 since it shipped/)) &&
        /When it shipped: 1 critical, 1 low outstanding/.test(
          (await section(ada).textContent()) ?? '',
        ),
      'the shipped release shows it, and what stood when it shipped',
    );
    await service(ada, 'orders').locator('.security-service__toggle').click();
    check(
      (await service(ada, 'orders').locator('.security-new:text-is("Since shipping")').count()) ===
        3,
      'each finding that came since says so',
    );
    for (const name of ['libcrypto3', 'libssl3', 'libtls3']) {
      await ada.click(`[aria-label="Select CVE-2026-0050 in ${name}"]`);
    }
    await shot(ada, '13-since-shipping');
    await section(ada).locator('button:has-text("Create tickets")').click();
    await ada.click('.security-dialog .status-picker__trigger');
    await ada.click('.status-picker__option:has-text("Service")');
    check(
      /3 findings · Critical priority/.test(
        (await ada.textContent('[aria-label="Tickets to create"]')) ?? '',
      ),
      'one ticket for the service, as urgent as the worst of them',
    );
    await shot(ada, '14-one-ticket');
    await ada.click('.security-dialog button:text-is("Create tickets")');
    await ada.waitForSelector('.security-dialog', { state: 'detached' });
    await closeRelease(ada);
    await tab(ada, 'Tickets');
    const ticket = await eventually(
      async () => (await ada.locator('[data-requirement-id="WORK-2"]').count()) > 0,
    );
    check(ticket, 'the ticket is made');
    await ada.click('[data-requirement-id="WORK-2"]');
    const said = ada.locator('.requirement-body').first();
    check(
      await eventually(async () => {
        const words = (await said.textContent()) ?? '';
        return (
          /Upgrade libcrypto3, libssl3, libtls3 from 1\.0\.0 to 1\.0\.1 or later/.test(words) &&
          words.split('CVE-2026-0050').length === 2
        );
      }),
      'its description says how to fix it, once',
    );
    await shot(ada, '15-ticket-body');
    await ada.click('.security-ticket-facts');
    check(
      (await ada.locator('[data-ticket-finding]').count()) === 1 &&
        (await eventually(async () =>
          /Upgrade libcrypto3, libssl3, libtls3/.test((await about.textContent()) ?? ''),
        )),
      'one vulnerability in three packages is read about once',
    );
    await shot(ada, '16-ticket-once');
    await ada.keyboard.press('Escape');

    console.log('\n=== A newer scan no longer reports what a ticket covers ===');
    const fixedScan = scanFile(
      'orders-1-fixed.json',
      trivy('ghcr.io/acme/orders:1.0', '2026-12-02T10:00:00Z', [
        ['CVE-2026-0001', 'openssl', 'CRITICAL'],
      ]),
    );
    await tab(ada, 'Board');
    await openRelease(ada, 'Orders one');
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [fixedScan]);
    const closing = ada.locator('[aria-label="Tickets to close"] li');
    check(
      (await closing.count()) === 1 && /WORK-2/.test((await closing.first().textContent()) ?? ''),
      'the import says which ticket it closes, and not the one still reported',
    );
    await shot(ada, '19-closes');
    await importAll(ada);
    const settled = section(ada).locator('[data-settled-tickets]');
    const removeScan = section(ada).locator('[aria-label="Remove this scan of orders"]');
    check(await says(ada, 'orders', /1 Critical/), 'the scan is in');
    check((await settled.count()) === 0, 'and no ticket is left open with nothing to fix');
    const cleanScan = scanFile(
      'orders-1-clean.json',
      trivy('ghcr.io/acme/orders:1.0', '2026-12-03T10:00:00Z', []),
    );
    await section(ada).locator('button:has-text("Import scans")').click();
    await pickFiles(ada, [cleanScan]);
    await ada.click('.security-dialog label:has-text("Mark 1 ticket as Done") input');
    await importAll(ada);
    check(
      await eventually(async () => /WORK-1/.test((await settled.textContent()) ?? '')),
      'told not to, it leaves the ticket open, and the release says nothing is left to fix',
    );
    await shot(ada, '20-settled');
    await settled.locator('button:has-text("Mark as Done")').click();
    check(await eventually(async () => (await settled.count()) === 0), 'and closes it from there');
    await removeScan.click();
    await says(ada, 'orders', /1 Critical/);
    await removeScan.click();
    check(
      await eventually(async () => {
        const words = (await section(ada).textContent()) ?? '';
        return /WORK-1 is closed/.test(words) && /WORK-2 is closed/.test(words);
      }),
      'with those scans taken back, both are closed and flagged',
    );
    await closeRelease(ada);

    console.log('\n=== Jump to a vulnerability ===');
    const jumpTo = async (page: Page, words: string) => {
      await page.keyboard.press('Control+k');
      await page.fill('.jump-dialog__input', words);
    };
    await jumpTo(ada, 'cve-2026-0050');
    check(
      await eventually(
        async () =>
          (await ada.locator('.jump-dialog__option:has-text("CVE-2026-0050")').count()) === 1,
      ),
      'it is found by its id, once',
    );
    await shot(ada, '17-jump');
    await ada.keyboard.press('Enter');
    await ada.waitForSelector('[data-vulnerable-service="orders"]');
    check(
      /Open · Reported in Orders one · Tickets: WORK-2/.test(
        (await ada.textContent('[data-vulnerable-service="orders"]')) ?? '',
      ),
      'it opens with where it is and what is being done about it',
    );
    await shot(ada, '18-overview');
    await ada.click('[data-vulnerable-service="orders"] button:text-is("Orders one")');
    await ada.waitForSelector('.release-section');
    check(
      (await ada.locator('.security-dialog').count()) === 0,
      'and goes from there to the release',
    );
    await closeRelease(ada);
    await jumpTo(ada, 'cve-2026-0009');
    await ada.click('.jump-dialog__option:has-text("CVE-2026-0009")');
    await ada.click('[data-vulnerable-service="orders"] button:text-is("Orders two")');
    check(
      await eventually(async () =>
        /Orders two/.test((await ada.textContent('.milestone-detail-modal__header')) ?? ''),
      ),
      'also with the board already open',
    );
    await closeRelease(ada);

    // --- Every finding ------------------------------------------------------------------
    console.log('\n=== The workspace’s findings ===');
    await tab(ada, 'Security');
    check(
      (await ada.locator('[data-tracked-service="orders"]').count()) === 1,
      'the tab is as it was left',
    );
    await ada.click('.security-pages button:has-text("Findings")');
    const line = (page: Page, id: string) => page.locator(`[data-vulnerability="${id}"]`);
    check(
      await eventually(async () => (await ada.locator('[data-vulnerability]').count()) === 3),
      'each outstanding vulnerability is one line: not the one that does not affect it',
    );
    check(
      /libcrypto3, libssl3, libtls3.*1\.0\.1.*orders.*Orders one.*Open.*WORK-2/.test(
        (await line(ada, 'CVE-2026-0050').textContent()) ?? '',
      ),
      'with its packages, fix, service, release, decision and ticket',
    );
    await shot(ada, '19-findings');
    const pickFilter = async (name: string, option: string) => {
      await ada.click(`.filter-menu__trigger[aria-label^="Filter by ${name}"]`);
      await ada.click(`.filter-menu__option:has-text("${option}")`);
      await ada.keyboard.press('Escape');
      await ada.mouse.click(700, 940);
    };
    await pickFilter('ticket', 'No ticket');
    check(
      (await ada.locator('[data-vulnerability]').count()) === 1 &&
        (await line(ada, 'CVE-2026-0009').count()) === 1,
      'those without a ticket can be found',
    );
    await ada.click('[aria-label="Select CVE-2026-0009"]');
    await shot(ada, '21-selected');
    await ada.click('.security-chosen button:has-text("Create tickets")');
    await ada.click('.security-dialog button:text-is("Create tickets")');
    check(
      await eventually(async () => (await ada.locator('[data-vulnerability]').count()) === 0),
      'a ticket can be made from there',
    );
    await shot(ada, '20-none-match');
    await ada.click('button:text-is("Clear filters")');
    await ada.click('[aria-label^="Decision on CVE-2026-0050"]');
    await ada.click('.security-dialog .status-picker__trigger');
    await ada.click('.status-picker__option:has-text("Fix planned")');
    await ada.click('.security-dialog button:has-text("Save decision")');
    check(
      await eventually(async () =>
        /Fix planned/.test((await line(ada, 'CVE-2026-0050').textContent()) ?? ''),
      ),
      'and a decision taken, for every package at once',
    );
    await ada.click('[aria-label="About CVE-2026-0009"]');
    await ada.click('[data-vulnerable-service="orders"] button:text-is("WORK-3")');
    await ada.waitForSelector('[data-requirement-id="WORK-3"]');
    check(
      await eventually(async () =>
        /Orders two/.test((await ada.textContent('.workspace-page')) ?? ''),
      ),
      'its ticket is for the release it can still be fixed in',
    );
    await ada.fill('.requirements-view__search-input', '');

    // --- Someone who may only view -------------------------------------------------------
    console.log('\n=== Someone who may only view ===');
    const workspace = (await theStore.workspaces.listWorkspaces())[0];
    await theStore.workspaces.putGroupMapping({
      workspaceId: workspace.workspaceId,
      group: '/auditors',
      role: 'viewer',
      addedBy: null,
    });
    const vic = await openBrowser();
    await signInAs(vic, 'vic', ['/auditors']);
    await openWorkspace(vic);
    await tab(vic, 'Board');
    await openRelease(vic, 'Orders two');
    check(await says(vic, 'orders', /1 new · 2 carried over/), 'sees where the release stands');
    await service(vic, 'orders').locator('.security-service__toggle').click();
    check(
      (await service(vic, 'orders').locator('[data-finding]').count()) === 3 &&
        (await section(vic).locator('input, button:has-text("Import scans")').count()) === 0 &&
        (await section(vic).locator('[aria-label^="Decision on"]').count()) === 0,
      'and is offered no change to it',
    );
    await closeRelease(vic);
    await tab(vic, 'Security');
    check(
      (await eventually(async () => (await line(vic, 'CVE-2026-0050').count()) === 1)) &&
        (await vic.locator('.security-findings input, [aria-label^="Decision on"]').count()) === 0,
      'and sees every finding, with nothing to change',
    );

    // --- Documents -------------------------------------------------------------------------
    console.log('\n=== In documents ===');
    await ada.click('.workspace-page__close');
    await ada.setInputFiles('input[type="file"][accept^="application/json"]', SHOWCASE);
    await ada.waitForSelector('.react-flow__node');
    const toBoard = async (page: Page) => {
      await page.click('button[title^="Plan"]');
      await page.waitForSelector('.milestones-section__chip');
    };
    await toBoard(ada);
    await openRelease(ada, 'Checkout v2 GA');
    await sleep(1000);
    check(
      (await section(ada).count()) === 0,
      'a document in no workspace shows nothing about security',
    );
    await closeRelease(ada);
    await showWorkspace(ada, 'Platform Team');
    await Promise.all([ada.waitForNavigation(), ada.click('.trusted-workspace__add')]);
    await ready(ada);
    if (await ada.locator('button:has-text("Not now")').count()) {
      await ada.click('button:has-text("Not now")');
    }
    await ada.click('button:has-text("Requirements")');
    check(
      await eventually(async () => {
        await ada.click('.add-item-dropdown__toggle-btn', { timeout: 2000 });
        return (await ada.locator('.add-item-dropdown__menu').count()) === 1;
      }, 5000).then(
        async () => !/Security/.test((await ada.textContent('.add-item-dropdown__menu')) ?? ''),
      ),
      'a document does not offer security items of its own',
    );
    await ada.keyboard.press('Escape');
    await ada.click('[aria-label="Add tickets from the workspace"]');
    await ada.waitForSelector('.workspace-items__row');
    await ada.click('.workspace-items__row:has-text("WORK-1") input[type="checkbox"]');
    await ada.click('.workspace-items button:has-text("Add 1 to this document")');
    await ada.fill('.requirements-view__search-input', 'WORK-1');
    check(
      await eventually(
        async () => (await ada.locator('[data-requirement-id="WORK-1"]').count()) > 0,
      ),
      'it can use a security ticket of its workspace',
    );
    await ada.locator('[data-requirement-id="WORK-1"]').first().click();
    await shot(ada, '10-document');
    await ada.locator('.security-ticket-facts').first().click();
    check(
      await eventually(async () => /Upgrade openssl/.test((await about.textContent()) ?? '')),
      'and what it is to fix can be read there too',
    );
    await ada.keyboard.press('Escape');
    await jumpTo(ada, 'cve-2026-0050');
    await ada.click('.jump-dialog__option:has-text("CVE-2026-0050")');
    check(
      await eventually(async () =>
        /Upgrade libcrypto3.*Tickets: WORK-2/.test(
          (await ada.textContent('[data-vulnerable-service="orders"]')) ?? '',
        ),
      ),
      'a vulnerability can be jumped to from a document of the workspace',
    );
    await ada.keyboard.press('Escape');
    check(
      outside.length === 0,
      `nothing was asked of another site ${outside.slice(0, 3).join(' ')}`,
    );
    const [download] = await Promise.all([
      ada.waitForEvent('download'),
      ada.evaluate(() => {
        // The picker for where to save cannot be used here.
        delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
        document
          .querySelector<HTMLElement>('button[aria-label^="Save"], button[title^="Save"]')!
          .click();
      }),
    ]);
    const saved = join(folder, 'saved.json');
    await download.saveAs(saved);
    const content = readFileSync(saved, 'utf8');
    check(
      content.includes('WORK-1') &&
        !content.includes('CVE-') &&
        !content.includes('securityFindings'),
      'and its file has the ticket and nothing of what was found',
    );
  } catch (error) {
    failures++;
    console.error('  FAIL:', error);
    if (OUT) {
      for (const [i, context] of contexts.entries()) {
        await context.pages()[0]?.screenshot({ path: join(OUT, `security-failed-${i}.png`) });
      }
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close();
    await store?.stop();
    await servers?.stop();
    rmSync(folder, { recursive: true, force: true });
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll workspace security checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
