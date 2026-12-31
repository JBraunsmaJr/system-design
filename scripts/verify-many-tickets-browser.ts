/**
 * What keeps a document with a lot of tickets usable, in a real browser:
 *
 *  - a table row makes its menus when someone points at it, tabs into it or
 *    touches it, and looks the same before and after;
 *  - the board counts what was finished in sprints that are over, and shows
 *    it when asked;
 *  - the backlog is drawn a batch at a time, with all of it counted and
 *    searched, and dragging a card renders that card and not the rest;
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
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { type DevServers, startDevServers } from './lib/devServers';
import { installRenderHook } from './lib/renderCensus';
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
      ['--import', 'tsx', 'scripts/gen-sample-tickets.ts', '400', file],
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
    await p.addInitScript({
      content: `globalThis.__name ??= (f) => f;(${installRenderHook.toString()})();`,
    });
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

    console.log('=== The backlog ===');
    const backlog = p.locator('.backlog-panel');
    const backlogCards = backlog.locator('.backlog-panel__item');
    const waiting = Number(await backlog.locator('.backlog-panel__count').textContent());
    check(
      waiting > 60 && (await backlogCards.count()) === 50,
      `it draws a batch of the ${waiting} it counts (${await backlogCards.count()})`,
    );
    const quickAdd = p.locator('.sprint-quick-add__option');
    await column('Sprint 6').locator('.sprint-quick-add__trigger').click();
    await quickAdd.first().waitFor();
    check((await quickAdd.count()) === 50, 'so does the menu that adds to a sprint');
    await p.keyboard.press('Escape');

    /** How many cards rendered while `act` ran, and settled. */
    const cardRenders = async (act: () => Promise<void>) => {
      await p.evaluate('window.__RENDER_CENSUS__.reset()');
      await act();
      await p.waitForTimeout(500);
      return (await p.evaluate(
        'window.__RENDER_CENSUS__.read().byComponent.BoardCard ?? 0',
      )) as number;
    };
    const idOf = (card: Locator) => card.locator('.pi-board-item__id').textContent();
    const dragToSprint = async (card: Locator) => {
      const target = column('Sprint 6').locator('.pi-board-column__header');
      await target.scrollIntoViewIfNeeded();
      await card.scrollIntoViewIfNeeded();
      const from = (await card.boundingBox())!;
      const to = (await target.boundingBox())!;
      const start = await cardRenders(async () => {
        await p.mouse.move(from.x + 40, from.y + 40);
        await p.mouse.down();
        await p.mouse.move(from.x + 60, from.y + 50, { steps: 4 });
        await p.mouse.move(to.x + 40, to.y + 20, { steps: 8 });
      });
      const drop = await cardRenders(() => p.mouse.up());
      return { start, drop };
    };
    const inSprint = (id: string) =>
      column('Sprint 6').locator(`.pi-board-item__id:text-is("${id}")`).count();
    const first = (await idOf(backlogCards.first()))!;
    const drag = await dragToSprint(backlogCards.first());
    check(
      drag.start > 0 && drag.start <= 5,
      `dragging one card renders it and what blocks it, not the rest (${drag.start})`,
    );
    check((await inSprint(first)) === 1, `dropping it puts ${first} in the sprint`);
    check(
      drag.drop > 0 && drag.drop <= 6,
      `and renders what is different after, not every card (${drag.drop})`,
    );

    // The end of the backlog, by scrolling there.
    const list = backlog.locator('.backlog-panel__items');
    for (let i = 0; i < 40 && (await backlogCards.count()) < waiting - 1; i++) {
      await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await p.waitForTimeout(100);
    }
    check(
      (await backlogCards.count()) === waiting - 1 &&
        (await backlog.locator('.show-more').count()) === 0,
      `scrolling draws the rest of it (${await backlogCards.count()})`,
    );
    await shot('backlog-end');
    const last = (await idOf(backlogCards.last()))!;
    const fromEnd = await dragToSprint(backlogCards.last());
    check(
      (await inSprint(last)) === 1 && fromEnd.start <= 5 && fromEnd.drop <= 6,
      `the last one can be dragged as cheaply (${fromEnd.start}, ${fromEnd.drop})`,
    );

    await p.click('.plan-nav__item:has-text("Gantt")');
    await p.click('.plan-nav__item:has-text("Board")');
    await backlogCards.first().waitFor();
    check((await backlogCards.count()) === 50, 'opened again it begins with a batch');
    await backlog.locator('.backlog-panel__search').fill('(39');
    await p.waitForTimeout(200);
    const found = await backlog.locator('.pi-board-item__title').allTextContents();
    check(
      found.length > 0 && found.length < 50 && found.every((title) => title.includes('(39')),
      `searching finds what was not drawn (${found.length})`,
    );
    await backlog.locator('.backlog-panel__search').fill('');
    await backlog.locator('.backlog-panel__plan-start').click();
    await backlog.locator('.backlog-panel__group').first().waitFor();
    const groupTotals = await backlog.locator('.backlog-panel__group-title span').allTextContents();
    check(
      (await backlogCards.count()) === 50 && Number(groupTotals[0]) > 0,
      `Next up is drawn in batches too (${groupTotals.join(', ')})`,
    );
    const planned = await dragToSprint(backlogCards.first());
    check(planned.start <= 5, `and its cards are as cheap to drag (${planned.start})`);
    await shot('next-up');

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
