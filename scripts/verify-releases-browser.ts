/**
 * Releases, in a real browser:
 *
 *  - a release marker says what ships in it, and takes the work and epics
 *    already associated with it;
 *  - work under an epic takes the epic's target release, and can name its
 *    own or none;
 *  - done work with no release is listed, to be added or said to ship in none;
 *  - marking a release as shipped is one action, and makes its done work
 *    delivered;
 *  - work still open when its release ships is flagged and moved on;
 *  - work can name the release it was found in;
 *  - all of it is kept across a reload.
 *
 * Run with: npx tsx scripts/verify-releases-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * RELEASES_OUT, a folder, keeps screenshots.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';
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
async function eventually(test: () => Promise<boolean>, timeoutMs = 10000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

const OUT = process.env.RELEASES_OUT;
const BETA = 'Order events beta';
const GA = 'Checkout v2 GA';
const SEARCH = 'Search v3';

const chip = (p: Page, name: string) => p.locator(`.milestones-section__chip:has-text("${name}")`);
const inRelease = (p: Page) =>
  p.$$eval('.release-section [aria-label="Work in this release"] [data-release-item]', (rows) =>
    rows.map((row) => row.getAttribute('data-release-item') ?? ''),
  );
const summary = async (p: Page) =>
  (await p.textContent('.release-section [data-release-summary]')) ?? '';

async function openRelease(p: Page, name: string) {
  await chip(p, name).click();
  await p.waitForSelector('.release-section');
}
async function closeDialog(p: Page) {
  await p.keyboard.press('Escape');
  await p.waitForSelector('.milestone-detail-modal__header, .requirement-detail-modal', {
    state: 'detached',
  });
}
async function choose(p: Page, trigger: string, option: string) {
  await p.click(trigger);
  await p.click(`.status-picker__dropdown .status-picker__option:has-text("${option}")`);
}

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    servers = await startDevServers();
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    p.on('pageerror', (e) => {
      failures++;
      console.error(`  FAIL: page threw: ${e.message}`);
    });
    const shot = async (name: string) => {
      if (OUT) await p.screenshot({ path: join(OUT, `releases-${name}.png`) });
    };

    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    // The showcase, with two demos for a release's outline to link to.
    const file = JSON.parse(readFileSync(resolve('northwind-showcase.json'), 'utf8'));
    file.demos = [
      { id: 'demo-a', title: 'Catalog tour', createdAt: '2026-09-01T09:00:00.000Z', segments: [] },
      {
        id: 'demo-b',
        title: 'Order pipeline walkthrough',
        createdAt: '2026-09-02T09:00:00.000Z',
        segments: [],
      },
    ];
    await p.setInputFiles('input[type="file"][accept^="application/json"]', {
      name: 'showcase.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await p.waitForSelector('.react-flow__node');
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');

    console.log('=== What ships in a release ===');
    await openRelease(p, BETA);
    check(
      /No work ships in this release yet/.test(await summary(p)),
      'a release says so while nothing ships in it',
    );
    check(
      (await p.locator('.release-section__ship').count()) === 1,
      'and offers to be marked as shipped',
    );
    await p.click('.release-section__adopt');
    check(
      await eventually(async () => {
        const ids = await inRelease(p);
        return ids.includes('TICKET-2') && ids.includes('TICKET-1');
      }),
      'the work associated with the marker goes in, and the work under its epic with it',
    );
    const fromEpic = async (id: string) =>
      (await p
        .locator(`.release-section [data-release-item="${id}"] .release-section__from-epic`)
        .count()) === 1;
    check(
      (await fromEpic('TICKET-1')) && !(await fromEpic('TICKET-2')),
      'work that takes its epic’s target says so; work put in by name does not',
    );
    check(/\d+ of \d+ done/.test(await summary(p)), `it counts what is done (${await summary(p)})`);
    await shot('01-release');

    console.log('\n=== Done work with no release ===');
    const waiting = () =>
      p.locator('.release-section [aria-label="Done, with no release"] [data-release-item]');
    const before = await waiting().count();
    check(before > 1, `done work with no release is listed (${before})`);
    const excluded = (await waiting().first().getAttribute('data-release-item'))!;
    await waiting().first().locator('input[type="checkbox"]').check();
    await p.click('.release-section__unassigned-actions button:has-text("No release")');
    check(
      await eventually(async () => (await waiting().count()) === before - 1),
      `${excluded}, said to ship in no release, leaves the list`,
    );
    const added = (await waiting().first().getAttribute('data-release-item'))!;
    await waiting().first().locator('input[type="checkbox"]').check();
    await p.click('.release-section__unassigned-actions button:has-text("Add")');
    check(
      await eventually(async () => (await inRelease(p)).includes(added)),
      `${added}, added from the list, ships in the release`,
    );

    console.log('\n=== A ticket names its own release ===');
    await p.click('.release-section [data-release-item="TICKET-1"] button:has-text("View Item")');
    await p.waitForSelector('.requirement-detail-modal');
    const releaseTrigger = '.requirement-detail-modal [aria-label^="Release this ships in"]';
    check(
      /\(epic\)/.test((await p.textContent(releaseTrigger)) ?? ''),
      'a ticket that takes its epic’s release shows which, and that it is the epic’s',
    );
    await choose(p, releaseTrigger, 'No release');
    check(
      await eventually(async () => /No release/.test((await p.textContent(releaseTrigger)) ?? '')),
      'it can be said to ship in none',
    );
    await closeDialog(p);
    await openRelease(p, BETA);
    check(!(await inRelease(p)).includes('TICKET-1'), 'and is then not in the release');

    console.log('\n=== Shipping ===');
    await p.click('.release-section__ship');
    await p.waitForSelector('.release-section__state--shipped');
    check(
      /delivered/.test(await summary(p)),
      `marked as shipped in one action, its done work is delivered (${await summary(p)})`,
    );
    check(
      (await p.inputValue('.release-section [aria-label="Shipped on"]')).length === 10,
      'the day it shipped is today, and can be changed',
    );
    await shot('02-shipped');
    await p.click('.release-section [data-release-item="TICKET-2"] button:has-text("View Item")');
    await p.waitForSelector('.requirement-detail-modal');
    check(
      (await p.locator('.requirement-detail-modal [data-delivered="TICKET-2"]').count()) === 1,
      'a done ticket in it is marked Delivered',
    );
    check(
      (await p
        .locator('.requirement-detail-modal [aria-label^="Release this was found in"]')
        .count()) === 0,
      'a ticket is not asked where it was found: that is said of bugs',
    );
    await shot('03-ticket');
    await closeDialog(p);
    await showFinished(p);
    // The showcase's own bug type, which is told by its BUG prefix.
    const bug = p.locator('.pi-board-column .pi-board-item', {
      has: p.locator('.pi-board-item__id:text-is("BUG-1")'),
    });
    check(
      (await bug.locator('.pi-board-item__id svg[aria-label="Bug"]').count()) === 1,
      'a bug is marked as one on its card',
    );
    await bug.click();
    await p.waitForSelector('.requirement-detail-modal');
    await choose(p, '.requirement-detail-modal [aria-label^="Release this was found in"]', GA);
    await shot('03-bug');
    await closeDialog(p);
    await closeDialog(p);
    await p.fill('.backlog-panel input[type="search"], .backlog-panel input', '');
    check(
      (await chip(p, BETA).locator('.milestones-section__chip-shipped').count()) === 1,
      'the marker shows that it shipped',
    );

    console.log('\n=== Open work when a release ships ===');
    await openRelease(p, GA);
    check(
      await eventually(
        async () =>
          (await p
            .locator('.release-section [aria-label="Found in this release"] [data-release-item]')
            .count()) === 1,
      ),
      'a release lists what was found in it',
    );
    await p.click('.release-section__adopt');
    await eventually(async () => (await inRelease(p)).includes('TICKET-19'));
    const open = (await inRelease(p)).length;
    await p.click('.release-section__ship');
    await p.waitForSelector('.release-section__flag');
    check(
      /still open when this shipped/.test((await p.textContent('.release-section__flag')) ?? ''),
      'work still open when its release ships is flagged',
    );
    await shot('04-flagged');
    await p.click('.release-section [data-release-item="TICKET-19"] button:has-text("View Item")');
    await p.waitForSelector('.requirement-detail-modal');
    check(
      /Missed/.test((await p.textContent('.requirement-detail-modal .delivered-badge')) ?? ''),
      'and says so on the ticket',
    );
    await closeDialog(p);
    await openRelease(p, GA);
    await choose(p, '.release-section__flag .status-picker__trigger', SEARCH);
    check(
      await eventually(async () => (await p.locator('.release-section__flag').count()) === 0),
      'moved to another release, the flag is gone',
    );
    const left = (await inRelease(p)).length;
    check(left < open, `and only what was done stays in the shipped release (${open} -> ${left})`);
    await closeDialog(p);
    await openRelease(p, SEARCH);
    check(
      (await inRelease(p)).includes('TICKET-19'),
      'the open work is in the release it moved to',
    );

    console.log('\n=== An epic ships in pieces ===');
    await p.click(
      '.milestone-detail-modal__work-row[title^="EPIC-3"] button:has-text("View Item")',
    );
    await p.waitForSelector('.requirement-detail-modal');
    const targetTrigger = '.requirement-detail-modal [aria-label^="Target release"]';
    await choose(p, targetTrigger, SEARCH);
    check(
      await eventually(
        async () =>
          (await p.locator('.requirement-detail-modal [data-epic-delivery]').count()) === 1,
      ),
      'an epic names a target release, and says how much of its work has shipped',
    );
    check(
      /0\/\d+ shipped/.test(
        (await p.textContent('.requirement-detail-modal [data-epic-delivery]')) ?? '',
      ),
      'none of it yet, its release still to ship',
    );
    await closeDialog(p);

    console.log('\n=== The release demo ===');
    await openRelease(p, BETA);
    await p.click('.release-section__demo');
    await p.waitForSelector('.release-demo');
    const part = p.locator('.release-demo [data-release-demo-epic="EPIC-2"]');
    check(
      (await part.count()) === 1 &&
        (await part.locator('[data-release-demo-list="shipped"] li').count()) > 0,
      'the outline of a release goes epic by epic, with what shipped',
    );
    check(
      (await p.locator('.release-demo [data-release-demo-list="slipped"] li').count()) > 0,
      'and what slipped',
    );
    await part.locator('.release-demo__note').fill('Show an order going through the outbox.');
    await choose(
      p,
      '.release-demo [data-release-demo-epic="EPIC-2"] [aria-label^="Demo to show for this"]',
      'Order pipeline walkthrough',
    );
    check(
      await eventually(
        async () =>
          (await part.locator('button:has-text("Open Order pipeline walkthrough")').count()) === 1,
      ),
      'an epic is given a note and one of the document’s demos',
    );
    await shot('05-demo-outline');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.release-demo', { state: 'detached' });
    check(
      (await p.locator('.release-section').count()) === 1,
      'Escape closes the outline and leaves the release open',
    );
    await p.click('.release-section__demo');
    await p.waitForSelector('.release-demo');
    check(
      (await part.locator('.release-demo__note').inputValue()) ===
        'Show an order going through the outbox.',
      'the note is kept with the release',
    );
    await part.locator('button:has-text("Open Order pipeline walkthrough")').click();
    await p.waitForSelector('.demos-outline__picker');
    check(
      (await p.inputValue('.demos-outline__picker')) === 'demo-b',
      'opening the demo goes to the Demos tab with that demo chosen',
    );
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');

    console.log('\n=== Kept ===');
    await sleep(1500);
    await p.reload();
    await p.waitForSelector('.collab-panel__trigger');
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');
    check(
      await eventually(
        async () =>
          (await chip(p, BETA).locator('.milestones-section__chip-shipped').count()) === 1,
      ),
      'a release is still shipped after a reload',
    );
    await openRelease(p, BETA);
    check(
      (await inRelease(p)).includes('TICKET-2') && !(await inRelease(p)).includes('TICKET-1'),
      'and holds the same work',
    );
    await p.click('.release-section button:has-text("Not shipped")');
    check(
      await eventually(async () => (await p.locator('.release-section__ship').count()) === 1),
      'a release marked as shipped by mistake can be put back',
    );
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll release checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
