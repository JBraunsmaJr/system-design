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
const BIG = 'Everything at once';

const chip = (p: Page, name: string) => p.locator(`.milestones-section__chip:has-text("${name}")`);
/** Opens one of the release's lists, all of it. */
const showList = async (p: Page, title: string, label = title) => {
  const box = p.locator(`[data-section="${title}"]`);
  if ((await box.count()) === 0) return;
  const toggle = box.locator('.collapsible-section__toggle');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const more = box.locator(`[aria-label="Show more: ${label}"]`);
  while ((await more.count()) > 0) await more.click();
};
const inRelease = async (p: Page) => {
  await showList(p, 'In this release', 'Work in this release');
  return p.$$eval(
    '.release-section [aria-label="Work in this release"] [data-release-item]',
    (rows) => rows.map((row) => row.getAttribute('data-release-item') ?? ''),
  );
};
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
    // The showcase, with two demos for a release to play and to be put in.
    const file = JSON.parse(readFileSync(resolve('northwind-showcase.json'), 'utf8'));
    file.demos = [
      { id: 'demo-a', title: 'Catalog tour', createdAt: '2026-09-01T09:00:00.000Z', segments: [] },
      {
        id: 'demo-b',
        title: 'Order pipeline walkthrough',
        createdAt: '2026-09-02T09:00:00.000Z',
        segments: [
          {
            id: 'seg-b',
            kind: 'slide',
            title: 'An order, end to end',
            layout: 'title',
            body: '',
          },
        ],
      },
    ];
    // A release with more in it than a slide has room for, all of it long.
    file.milestones.push({
      id: 'ms-big',
      type: 'release',
      name: BIG,
      scheduledAt: '2026-10-30',
      shippedAt: '2026-10-30',
    });
    const long =
      'with a title so long that it has to take a second line on the slide it is shown on';
    for (let e = 0; e < 8; e++) {
      const epic = `EPIC-9${e}`;
      file.requirements.items.push({
        id: epic,
        typeId: 'epic',
        title: `Epic ${e} ${long}`,
        body: '',
      });
      for (let t = 0; t < 20; t++) {
        const id = `TICKET-9${e}${String(t).padStart(2, '0')}`;
        file.requirements.items.push({
          id,
          typeId: 'ticket',
          title: `Work ${t} ${long}`,
          body: '',
          points: 3,
          status: t < 10 ? 'done' : 'todo',
          releaseId: 'ms-big',
        });
        file.requirements.relationships.push({
          id: `big-${id}`,
          typeId: 'parent-of',
          fromItemId: epic,
          toItemId: id,
        });
      }
    }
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
    const box = p.locator('[data-section="Done, with no release"]');
    check(
      (await waiting().count()) === 0 && /\d+ to sort out/.test((await box.textContent()) ?? ''),
      'closed to begin with, its header says how much is in it',
    );
    await box.locator('.collapsible-section__toggle').click();
    check((await waiting().count()) <= 10, 'opened, it starts with no more than ten');
    await showList(p, 'Done, with no release');
    await shot('01-lists');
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
    await inRelease(p);
    await p
      .locator('[aria-label="Work in this release"] [data-release-item="TICKET-2"]')
      .getByRole('button', { name: 'View Item' })
      .click();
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
    await showList(p, 'Found in this release');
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
    await showList(p, 'Associated Requirement Items & Epics', 'Associated items');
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
    const stops = () =>
      p.$$eval('[data-release-stop]', (all) =>
        all.map((one) => one.getAttribute('data-release-stop')),
      );
    const stage = () => p.textContent('.release-demo .demo-stage');
    await p.waitForSelector('.release-demo .demo-plan__release-epics');
    check(
      (await stops()).join() === 'overview,epic:EPIC-2,epic:__other,next',
      `the demo of a release goes epic by epic, then what is next (${(await stops()).join()})`,
    );
    check(/Delivered/.test((await stage()) ?? ''), 'its first slide says what was delivered');
    const fits = () =>
      p.$eval('.release-demo .demo-plan', (el) => el.scrollHeight <= el.clientHeight + 1);
    check(await fits(), 'and fits the stage');
    await shot('05-demo-overview');
    await p.click('[data-release-stop="next"]');
    check(
      /What’s next: Checkout v2 GA/.test((await stage()) ?? ''),
      `what is next is the next version up (${(await stage())?.slice(0, 60)})`,
    );
    await shot('06-demo-next');
    const nextTrigger = '.release-demo [aria-label^="What the demo ends on"]';
    await choose(p, nextTrigger, SEARCH);
    check(
      (await eventually(async () => /What’s next: Search v3/.test((await stage()) ?? ''))) &&
        /TICKET-19/.test((await stage()) ?? ''),
      'or the release chosen, with the work that is in it',
    );
    await choose(p, nextTrigger, 'Nothing');
    check(
      await eventually(async () => !(await stops()).includes('next')),
      'and it can be left out',
    );
    await choose(p, nextTrigger, 'Next release');
    await p.click('[data-release-stop="epic:EPIC-2"]');
    check(
      /TICKET-2/.test((await stage()) ?? '') && !/TICKET-21/.test((await stage()) ?? ''),
      'an epic shows the work delivered, and not what slipped',
    );
    const note = p.locator('.release-demo__note');
    await note.fill('Show an order going through the outbox.');
    await choose(
      p,
      '.release-demo [aria-label^="Demo to play after this"]',
      'Order pipeline walkthrough',
    );
    check(
      await eventually(
        async () =>
          (await p.locator('[aria-label="Then plays Order pipeline walkthrough"]').count()) === 1,
      ),
      'an epic is given a note and one of the document’s demos to play',
    );
    await shot('07-demo-epic');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.release-demo', { state: 'detached' });
    check(
      (await p.locator('.release-section').count()) === 1,
      'Escape closes it and leaves the release open',
    );
    await p.click('.release-section__demo');
    await p.click('[data-release-stop="epic:EPIC-2"]');
    check(
      (await note.inputValue()) === 'Show an order going through the outbox.',
      'the note is kept with the release',
    );
    await p.click('.release-demo button:has-text("Create demo")');
    await p.waitForSelector('.demos-view .demo-plan__release-epics');
    check(
      (await p.inputValue('.demos-outline__title')) === 'Order events beta 1.4.0 demo',
      'creating a demo of it goes to the Demos tab, with that demo open on the release',
    );
    await shot('08-demos-tab');
    const next = () => p.click('.demos-preview [aria-label="Next beat"]');
    await next();
    check(
      (await p.textContent('.demos-preview__caption-narration')) ===
        'Show an order going through the outbox.',
      'its note is said while the epic is shown',
    );
    await next();
    check(
      /An order, end to end/.test((await p.textContent('.demos-preview .demo-stage')) ?? ''),
      'and the demo it names plays next',
    );
    await p.click('.demos-outline__actions button:has-text("Present")');
    await p.waitForSelector('.demo-player');
    await shot('09-present');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.demo-player', { state: 'detached' });
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');
    await openRelease(p, BETA);
    await p.click('.release-section__demo');
    await p.waitForSelector('.release-demo button:has-text("Open Order events beta 1.4.0 demo")');
    check(
      (await p.locator('.release-demo button:has-text("Create demo")').count()) === 0,
      'a release that is in a demo offers to open it',
    );
    await choose(p, nextTrigger, SEARCH);
    await p.click('.release-demo button:has-text("Open Order events beta 1.4.0 demo")');
    await p.waitForSelector('.demos-view .demo-plan__release-epics');
    const endsOn = p.locator('.demos-inspector select', {
      has: p.locator('option[value="following"]'),
    });
    check(
      /Search v3/.test((await endsOn.locator('option:checked').textContent()) ?? ''),
      'and what is chosen as next there is what the demo ends on',
    );
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');
    await openRelease(p, BETA);
    await p.click('.release-section__demo');
    await choose(p, '.release-demo [aria-label^="Add this release to a demo"]', 'Catalog tour');
    await p.waitForSelector('.demos-view .demo-plan__release-epics');
    check(
      (await p.inputValue('.demos-outline__picker')) === 'demo-a',
      'and can be put in another one as well',
    );
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.milestones-section__chip');

    console.log('\n=== A release with a lot in it ===');
    await openRelease(p, BIG);
    await p.click('.release-section__demo');
    await p.waitForSelector('.release-demo .demo-plan__release-epics');
    await choose(p, nextTrigger, GA);
    const listed = new Set<string>();
    const cut: string[] = [];
    const seen = new Set<string>();
    for (let at = 1; ; at++) {
      // Everything drawn is inside the slide, not only what can scroll.
      const { inside, ids, epics } = await p.$eval('.release-demo .demo-stage', (stage) => {
        const bottom = stage.getBoundingClientRect().bottom;
        const parts = [...stage.querySelectorAll('li, p, .demo-plan__tile')];
        return {
          inside: parts.every((part) => part.getBoundingClientRect().bottom <= bottom),
          ids: [...stage.querySelectorAll('.demo-plan__line .demo-plan__id')].map(
            (id) => id.textContent ?? '',
          ),
          epics: [...stage.querySelectorAll('.demo-plan__release-epics .demo-plan__id')].map(
            (id) => id.textContent ?? '',
          ),
        };
      });
      if (!inside) cut.push(String(at));
      ids.forEach((id) => seen.add(id));
      epics.forEach((id) => listed.add(id));
      if (at === 2) await shot('10-big-overview');
      if (at === 3) await shot('10-big-epic');
      const on = p.locator('.release-demo [aria-label="Next beat"]');
      if (await on.isDisabled()) break;
      await on.click();
    }
    await shot('11-big-next');
    check(listed.size === 8, `the overview goes on until every epic is listed (${listed.size})`);
    check(cut.length === 0, `every slide fits (${cut.join() || 'all'})`);
    check(
      Array.from({ length: 80 }, (_, i) => `TICKET-9${Math.floor(i / 10)}0${i % 10}`).every((id) =>
        seen.has(id),
      ),
      'and all 80 tickets delivered are on one of them',
    );
    await p.keyboard.press('Escape');
    await p.waitForSelector('.release-demo', { state: 'detached' });
    await closeDialog(p);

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
