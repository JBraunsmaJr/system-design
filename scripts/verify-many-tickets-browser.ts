/**
 * What keeps a document with a lot of tickets usable, in a real browser:
 *
 *  - a table row makes its menus when someone points at it, tabs into it or
 *    touches it, and looks the same before and after;
 *  - the board counts what was finished in sprints that are over, and shows
 *    it when asked;
 *  - Gantt folds every group at once, and remembers how it was left.
 *
 * The document is the one gen-sample-tickets.ts makes. That a workspace's rows
 * look the same with and without menus is in verify-scrum-browser.ts.
 *
 * Run with: npx tsx scripts/verify-many-tickets-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * MANY_OUT names a directory to save screenshots in.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { type DevServers, startDevServers } from './lib/devServers';
import { cellTexts, itemRow } from './lib/requirementsTable';

let failures = 0;
const OUT = process.env.MANY_OUT;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

async function run() {
  const work = mkdtempSync(join(tmpdir(), 'many-tickets-'));
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    const file = join(work, 'sample.json');
    execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/gen-sample-tickets.ts', '200', file],
      { stdio: 'inherit' },
    );
    servers = await startDevServers();
    const { appUrl } = servers;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const context = await browser.newContext({
      viewport: { width: 1500, height: 1000 },
      hasTouch: true,
    });
    const p: Page = await context.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => check(false, `page threw: ${e.message}`));
    const shot = async (name: string) => {
      if (OUT) await p.screenshot({ path: join(OUT, `many-${name}.png`) });
    };
    await p.goto(appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    await p.setInputFiles('input[type="file"][accept^="application/json"]', file);

    console.log('=== The table ===');
    await p.click('button[title="Requirements"]');
    await itemRow(p, 'TICKET-1').waitFor();
    const menus = (id: string) => itemRow(p, id).locator('button.status-picker__trigger');
    check(
      (await p.locator('.requirements-table__row button.status-picker__trigger').count()) === 0,
      'no row has menus to begin with',
    );
    const before = await cellTexts(p, 'TICKET-1');
    await itemRow(p, 'TICKET-1').hover();
    await menus('TICKET-1').first().waitFor();
    check((await menus('TICKET-1').count()) === 2, 'one that is pointed at has them');
    const after = await cellTexts(p, 'TICKET-1');
    check(before.join() === after.join(), `and nothing in it moved (${before} -> ${after})`);
    check((await menus('TICKET-2').count()) === 0, 'and the others still have none');

    await itemRow(p, 'TICKET-3').locator('.requirements-table__title').focus();
    await menus('TICKET-3').first().waitFor();
    await p.keyboard.press('Tab');
    const focused = () =>
      p.evaluate(() => {
        const at = document.activeElement!;
        const row = at.closest('[data-requirement-id]');
        return `${row?.getAttribute('data-requirement-id')} ${at.getAttribute('title') ?? ''}`;
      });
    check(/^TICKET-3 Priority/.test(await focused()), `tabbing into one goes on to its menus`);
    await itemRow(p, 'TICKET-6').locator('.requirements-table__title').focus();
    await p.keyboard.press('Shift+Tab');
    check(
      /^TICKET-5 Status/.test(await focused()),
      `and tabbing back into one arrives at the last of them (${await focused()})`,
    );

    await itemRow(p, 'TICKET-8').locator('.status-picker__trigger').last().tap();
    if ((await p.locator('.status-picker__dropdown').count()) === 0) {
      // The touch that made them may not have been on one yet.
      await menus('TICKET-8').last().tap();
    }
    await p.click('.status-picker__option:has-text("In Review")');
    check(
      /In Review/.test((await itemRow(p, 'TICKET-8').textContent()) ?? ''),
      'by touch, a status is changed in the row',
    );
    check(
      (await p.locator('.requirements-table__row.is-expanded').count()) === 0,
      'and the row does not open',
    );
    await shot('table');

    console.log('=== The board ===');
    await p.click('button:has-text("Plan")');
    const column = (name: string) =>
      p.locator(`.pi-board-column:has(.pi-board-column__name:text-is("${name}"))`);
    const fold = column('Sprint 2').locator('.pi-board-column__done');
    await fold.waitFor();
    const total = Number(await column('Sprint 2').locator('.pi-board-column__count').textContent());
    const done = parseInt((await fold.textContent()) ?? '', 10);
    const cards = () => column('Sprint 2').locator('.pi-board-item').count();
    check(
      done > 0 && (await cards()) === total - done,
      `a sprint that is over counts what was finished in it (${done} of ${total}) and shows the rest`,
    );
    await shot('board');
    await fold.click();
    check((await cards()) === total, 'and shows all of it when asked');
    await fold.click();
    check((await cards()) === total - done, 'and hides it again');
    check(
      (await column('Sprint 5').locator('.pi-board-column__done').count()) === 0 &&
        (await column('Sprint 5').locator('.pi-board-item').count()) ===
          Number(await column('Sprint 5').locator('.pi-board-column__count').textContent()),
      'the one that is running shows everything',
    );

    console.log('=== Gantt ===');
    const toGantt = () => p.click('.plan-nav__item:has-text("Gantt")');
    const foldAll = p.locator('.gantt-chart__fold-all');
    const open = p.locator('.gantt-chart__group-toggle-label[aria-expanded="true"]');
    const groups = p.locator('.gantt-chart__group-toggle-label');
    await toGantt();
    check((await foldAll.count()) === 0, 'with no groups there is nothing to collapse');
    await p.click('.gantt-chart__group-btn:text-is("Epic")');
    check(
      (await groups.count()) > 1 && (await open.count()) === (await groups.count()),
      'every epic is open to begin with',
    );
    await foldAll.click();
    check((await open.count()) === 0, 'Collapse all closes them');
    await shot('gantt');
    await groups.first().click();
    check(
      (await open.count()) === 1 && (await foldAll.textContent()) === 'Collapse all',
      'one can be opened by itself',
    );
    await p.click('.plan-nav__item:has-text("Board")');
    await toGantt();
    check(
      (await groups.count()) > 1 && (await open.count()) === 1,
      'the grouping, and what was closed, are remembered',
    );
    await foldAll.click();
    check((await foldAll.textContent()) === 'Expand all', 'with all closed it offers the opposite');
    await foldAll.click();
    check((await open.count()) === (await groups.count()), 'which opens them');
  } finally {
    await browser?.close();
    await servers?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

run()
  .then(() => {
    if (failures > 0) {
      console.error(`\n${failures} check(s) failed.`);
      process.exit(1);
    }
    console.log('\nAll checks with many tickets passed.');
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
