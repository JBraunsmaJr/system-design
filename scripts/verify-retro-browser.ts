/**
 * The retrospective, in a real browser:
 *
 *  - Plan > Retro opens on the sprint in progress and says what was
 *    committed, added after the start, done, and where time went, from the
 *    history a file carries;
 *  - a reason for a late addition can be given there, afterward;
 *  - adding a ticket to a sprint that has already started asks why, in a
 *    bar that can be answered or skipped, and the ticket shows up on the
 *    Retro as added;
 *  - a ticket's dialog says how long it has been in each status.
 *
 * Run with: npx tsx scripts/verify-retro-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * RETRO_OUT names a directory to save screenshots in.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { type Browser, chromium, type Page } from 'playwright';
import { join, resolve } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';

let failures = 0;
const OUT = process.env.RETRO_OUT;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const DAY = 24 * 60 * 60 * 1000;
/**
 * The day it is here and in the browser: a Friday after an ordinary week.
 * Time is counted in working days, so with the real date the days the
 * tickets were worked on could all be a weekend and a holiday.
 */
const NOW = new Date(2026, 9, 23, 12).getTime();
const isoDate = (ms: number) => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

interface Item {
  id: string;
  typeId: string;
  status?: string;
  sprintId?: string;
  points?: number;
  history?: unknown[];
}

/**
 * The showcase with its second program increment started six days ago, and a history
 * written for three of that sprint's tickets: one added two days in (no
 * reason given), one that went into progress four days ago, and one that
 * was built, sent back and finished.
 */
function runningShowcase(): { path: string; late: string; building: string; sprintName: string } {
  const doc = JSON.parse(readFileSync(resolve('northwind-showcase.json'), 'utf8'));
  const now = NOW;
  const pi = doc.programIncrements[1];
  pi.startDate = isoDate(now - 6 * DAY);
  // The sprint is moved to today and the team's time off is not: on some days
  // of the year it would cover the days the tickets below were worked on.
  for (const member of doc.team.members) member.ptoSpans = [];
  const sprint = pi.sprints[0];
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  const inSprint = (doc.requirements.items as Item[]).filter(
    (item) => item.typeId === 'ticket' && item.sprintId === sprint.id,
  );
  if (inSprint.length < 3) throw new Error('the showcase needs three tickets in that sprint');
  const [late, building, returned] = inSprint;
  late.status = 'todo';
  late.history = [
    { id: 'h-1', at: at(20), field: 'created' },
    { id: 'h-2', at: at(4), field: 'sprint', to: sprint.id },
  ];
  building.status = 'in-progress';
  building.history = [
    { id: 'h-1', at: at(20), field: 'created' },
    { id: 'h-2', at: at(10), field: 'sprint', to: sprint.id },
    { id: 'h-3', at: at(4), field: 'status', from: 'todo', to: 'in-progress' },
  ];
  returned.status = 'done';
  returned.history = [
    { id: 'h-1', at: at(20), field: 'created' },
    { id: 'h-2', at: at(10), field: 'sprint', to: sprint.id },
    { id: 'h-3', at: at(5), field: 'status', from: 'todo', to: 'in-progress' },
    { id: 'h-4', at: at(4), field: 'status', from: 'in-progress', to: 'done' },
    { id: 'h-5', at: at(3), field: 'status', from: 'done', to: 'in-progress' },
    { id: 'h-6', at: at(2), field: 'status', from: 'in-progress', to: 'done' },
  ];
  const path = join(mkdtempSync(join(tmpdir(), 'retro-')), 'northwind-running.json');
  writeFileSync(path, JSON.stringify(doc));
  return { path, late: late.id, building: building.id, sprintName: sprint.name };
}

const section = (p: Page, name: string) => p.locator(`.retro-section[data-section="${name}"]`);
const tile = async (p: Page, label: string) =>
  Number(
    await p
      .locator(`.retro-tile:has(.retro-tile__label:text-is("${label}")) .retro-tile__value`)
      .textContent(),
  );
const openSection = (p: Page, name: string) =>
  p.click(`.timeline-view__tabs button:has-text("${name}"), button:text-is("${name}")`);

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  const file = runningShowcase();
  try {
    servers = await startDevServers();
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const p = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
    p.on('pageerror', (e) => {
      failures++;
      console.error(`  FAIL: page threw: ${e.message}`);
    });
    await p.clock.setFixedTime(NOW);
    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    await p.setInputFiles('input[type="file"][accept^="application/json"]', file.path);
    await p.waitForSelector('.react-flow__node');
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.pi-board-column');

    console.log('=== The retrospective of the sprint in progress ===');
    await openSection(p, 'Retro');
    await p.waitForSelector('.retro-tiles');
    check(
      ((await p.textContent('.retro .features__toolbar')) ?? '').includes(file.sprintName) &&
        ((await p.textContent('.retro__dates')) ?? '').includes('In progress'),
      'opens on the sprint in progress',
    );
    const committed = await tile(p, 'Committed');
    check((await tile(p, 'Added after the start')) === 1, 'one ticket was added after the start');
    check(committed >= 2, `the rest were committed (${committed})`);
    check((await tile(p, 'Done')) >= 1, 'what is finished is counted');
    const added = section(p, 'added');
    check(
      ((await added.textContent()) ?? '').includes(file.late),
      'the late addition is listed as one',
    );
    check(
      ((await p.textContent('[data-section="reasons"]')) ?? '').includes('No reason given 1'),
      'with no reason given, and that is said',
    );
    check(
      ((await section(p, 'time').textContent()) ?? '').includes('In Progress'),
      'time is shown by status',
    );
    check(
      (await p.locator('.retro-row__returns').count()) === 1,
      'the ticket that was sent back says so',
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'retro-01-sprint.png') });

    console.log('=== Saying why, afterward ===');
    await added.locator('.filter-menu__trigger').click();
    await p.click('.filter-menu__option:has-text("Bug")');
    await p.waitForFunction(() =>
      document.querySelector('[data-section="reasons"]')?.textContent?.includes('Bug 1'),
    );
    check(
      ((await added.locator('.filter-menu__trigger').textContent()) ?? '').includes('Bug'),
      'a reason can be given on the Retro',
    );

    console.log('=== Adding to a sprint that has started ===');
    await openSection(p, 'Board');
    await p.waitForSelector('.pi-board-column');
    if ((await p.locator('.backlog-panel.is-collapsed').count()) > 0) {
      await p.click('.backlog-panel__rail');
    }
    const card = p.locator('.backlog-panel .pi-board-item').first();
    const addedId = ((await card.locator('.pi-board-item__id').textContent()) ?? '').trim();
    await card.click();
    await p.waitForSelector('.requirement-detail-modal .sprint-picker__trigger');
    await p.click('.requirement-detail-modal .sprint-picker__trigger');
    await p.click(`.sprint-picker__option:has-text("${file.sprintName}")`);
    await p.waitForSelector('.late-prompt');
    check(
      ((await p.textContent('.late-prompt')) ?? '').includes(addedId),
      `adding ${addedId} to the running sprint asks why`,
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'retro-02-prompt.png') });
    // The bar waits behind the ticket's dialog until that is closed.
    await p.keyboard.press('Escape');
    await p.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    await p.click('.late-prompt button:has-text("Skip")');
    check((await p.locator('.late-prompt').count()) === 0, 'and can be skipped');

    await openSection(p, 'Retro');
    await p.waitForSelector('.retro-tiles');
    check(
      (await tile(p, 'Added after the start')) === 2 &&
        ((await section(p, 'added').textContent()) ?? '').includes(addedId),
      'the skipped one is on the Retro as added',
    );
    check(
      ((await p.textContent('[data-section="reasons"]')) ?? '').includes('No reason given 1'),
      'counted under "No reason given" until someone says',
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'retro-03-after.png') });

    console.log("=== A ticket's own time ===");
    await p.click(`.retro-row .feature-row__title:has-text("${file.building}")`);
    await p.waitForSelector('.requirement-detail-modal .item-history');
    check(
      ((await p.textContent('.requirement-detail-modal .item-history')) ?? '').includes(
        'In Progress',
      ),
      'its dialog says how long it has been in each status',
    );
    await p.fill('.item-links__input', 'not a link');
    await p.keyboard.press('Enter');
    check(
      (await p.locator('.item-links__error').count()) === 1 &&
        (await p.locator('.item-links__link').count()) === 0,
      'something that is not a web address is not taken as a link',
    );
    await p.fill('.item-links__input', 'github.com/acme/api/pull/7');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.item-links__link');
    check(
      ((await p.textContent('.item-links__link a')) ?? '').trim() === 'acme/api #7' &&
        (await p.getAttribute('.item-links__link a', 'href')) ===
          'https://github.com/acme/api/pull/7',
      'a pull request pasted into the ticket is linked, and named as its host names it',
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'retro-05-links.png') });
    await p.click('.item-links__remove');
    check((await p.locator('.item-links__link').count()) === 0, 'and can be removed');
    await p.keyboard.press('Escape');

    await openSection(p, 'Gantt');
    await p.waitForSelector('.gantt-chart__bar');
    check(
      (await p.locator('.gantt-chart__bar-time').count()) >= 2,
      'and its Gantt bar is marked with where its time went',
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'retro-04-gantt.png') });
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll retrospective checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
