/**
 * The Plan board's focus mode, in a real browser:
 *
 *  - Focus covers the app's header and tabs and shows one program increment,
 *    the one in progress when none was chosen;
 *  - the planning detail above the sprints is left out, so more cards fit;
 *  - each sprint scrolls its own cards and its header stays where it is;
 *  - another program increment can be chosen, but not "all" of them;
 *  - Escape and "Exit focus" leave it, an open dialog takes Escape first,
 *    and the mode is remembered.
 *
 * Run with: npx tsx scripts/verify-plan-focus-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { resolve } from 'path';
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

const FOCUS = '.timeline-view__focus';

/** Cards drawn entirely inside the window. */
const cardsInView = (p: Page) =>
  p.$$eval(
    '.pi-board-column .pi-board-item',
    (els) =>
      els.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      }).length,
  );

const isFocused = (p: Page) =>
  p
    .locator('.timeline-view--focus')
    .count()
    .then((n) => n === 1);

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
    // A day inside the showcase's second program increment, whatever today is.
    await p.clock.setFixedTime(new Date('2026-10-20T12:00:00'));

    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    await p.setInputFiles(
      'input[type="file"][accept^="application/json"]',
      resolve('northwind-showcase.json'),
    );
    await p.waitForSelector('.react-flow__node');
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.pi-board-column');

    console.log('=== Entering focus mode ===');
    const piCount = await p.locator('.pi-card').count();
    const before = await cardsInView(p);
    check(piCount > 1, `the board starts with every program increment (${piCount})`);
    await p.click(FOCUS);
    await p.waitForSelector('.timeline-view--focus');
    check((await p.locator('.pi-card').count()) === 1, 'focus shows one program increment');
    check(
      (await p.inputValue('.pi-card__name')) === 'PI 2026.4',
      'the one in progress, when none was chosen',
    );
    const box = await p.locator('.timeline-view--focus').boundingBox();
    check(
      box !== null && box.x === 0 && box.y === 0 && box.width === 1600 && box.height === 1000,
      'it fills the window, over the header and tabs',
    );
    check(
      (await p.locator('.pi-card__details, .pi-card__sprints-toggle, .pi-objectives').count()) ===
        0,
      'goal, notes, objectives and the sprint list are left out',
    );
    const after = await cardsInView(p);
    check(after > before, `more cards fit on screen (${before} -> ${after})`);

    console.log('=== Sprints scroll on their own ===');
    const scrolls = await p.evaluate(() => {
      const lists = [...document.querySelectorAll<HTMLElement>('.pi-board-column__items')];
      const list = lists.find((l) => l.scrollHeight > l.clientHeight + 20);
      if (!list) return null;
      const header = list.parentElement!.querySelector('.pi-board-column__header')!;
      const top = header.getBoundingClientRect().top;
      list.scrollTop = 200;
      return {
        scrolled: list.scrollTop > 0,
        headerStayed: header.getBoundingClientRect().top === top,
        pageStayed: document.querySelector('.timeline-view__content')!.scrollTop === 0,
        bottom: list.getBoundingClientRect().bottom <= window.innerHeight,
      };
    });
    check(scrolls !== null, 'a sprint with more cards than fit has its own scrollbar');
    check(Boolean(scrolls?.scrolled && scrolls.headerStayed), 'its header stays put as it scrolls');
    check(Boolean(scrolls?.pageStayed && scrolls.bottom), 'and the page itself does not scroll');

    console.log('=== Choosing the program increment ===');
    const showMenu = p.locator('.board-filter .filter-menu__trigger:has-text("Show")');
    await showMenu.click();
    await p.waitForSelector('.filter-menu__dropdown');
    const options = await p.$$eval('.filter-menu__option-label', (o) =>
      o.map((x) => x.textContent),
    );
    check(
      options.length === piCount && (await p.locator('.filter-menu__clear').count()) === 0,
      `showing all of them is not offered (${options.join(', ')})`,
    );
    await p.click('.filter-menu__option:has-text("PI 2026.3")');
    await p.waitForTimeout(200);
    check((await p.locator('.filter-menu__dropdown').count()) === 0, 'picking one closes the menu');
    check(
      (await p.inputValue('.pi-card__name')) === 'PI 2026.3' &&
        (await p.locator('.pi-card').count()) === 1,
      'another one can be chosen',
    );

    console.log('=== Choosing sprints ===');
    const sprintMenu = p.locator('.board-filter .filter-menu__trigger:has-text("Sprints")');
    const allColumns = await p.locator('.pi-board-column').count();
    check(
      ((await sprintMenu.textContent()) ?? '').includes('All'),
      'the sprints are one menu, reading "All" to begin with',
    );
    await sprintMenu.click();
    await p.waitForSelector('.filter-menu__dropdown');
    await p.click('.filter-menu__option >> nth=1');
    await p.waitForTimeout(150);
    check((await p.locator('.pi-board-column').count()) === 1, 'checking one shows it alone');
    await p.click('.filter-menu__option >> nth=2');
    await p.waitForTimeout(150);
    check((await p.locator('.pi-board-column').count()) === 2, 'checking another adds it');
    await p.click('.filter-menu__clear');
    await p.waitForTimeout(150);
    check(
      (await p.locator('.pi-board-column').count()) === allColumns,
      'clearing shows every sprint again',
    );
    // The menu's own button closes it.
    await sprintMenu.click();
    await p.waitForTimeout(150);
    await p.setViewportSize({ width: 800, height: 1000 });
    const tops = await p.$$eval('.timeline-view__toolbar > *', (els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().top)),
    );
    const focusTop = Math.round((await p.locator(FOCUS).boundingBox())!.y);
    check(
      tops.filter((t) => Math.abs(t - focusTop) < 12).length > 1,
      'on half a screen the focus button shares its line',
    );
    await p.setViewportSize({ width: 1600, height: 1000 });

    console.log('=== Leaving ===');
    await showFinished(p);
    await p.click('.pi-board-column .pi-board-item >> nth=0');
    await p.waitForSelector('.modal-overlay');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    check(
      (await p.locator('.modal-overlay').count()) === 0 && (await isFocused(p)),
      'Escape closes an open card first, not focus mode',
    );
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    check(!(await isFocused(p)), 'Escape then leaves focus mode');
    check(
      (await p.locator('.pi-card').count()) === 1 &&
        ((await showMenu.textContent()) ?? '').includes('PI 2026.3'),
      'the program increment chosen there is still the one showing',
    );

    await p.click(FOCUS);
    await p.waitForSelector('.timeline-view--focus');
    const stored = await p.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('system-design-editor:plan-board:'))
        .map((k) => JSON.parse(localStorage.getItem(k)!).focusMode),
    );
    check(stored.includes(true), 'the mode is remembered in this browser');
    await p.click(FOCUS);
    await p.waitForTimeout(200);
    check(!(await isFocused(p)), '"Exit focus" leaves it too');
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll plan focus mode checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
