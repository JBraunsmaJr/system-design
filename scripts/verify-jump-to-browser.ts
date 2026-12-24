/**
 * "Jump to" (Ctrl+K) in a real browser: it opens over whatever is showing,
 * finds items, components, pages, demos and documents, and goes to them.
 * What it finds and in what order is src/app/jumpTo.verify.ts; going to a
 * workspace's tickets is in verify-item-links-browser.ts, which has a store.
 *
 * Run with: npx tsx scripts/verify-jump-to-browser.ts
 * JUMP_OUT names a directory to save screenshots in.
 */
import { type Browser, chromium } from 'playwright';
import { join, resolve } from 'node:path';
import { type DevServers, startDevServers } from './lib/devServers';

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
    await sleep(100);
  }
}
const OUT = process.env.JUMP_OUT;

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    servers = await startDevServers({ vitePort: 5264, signalingPort: 14550, quiet: true });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto(`${servers.appUrl}/system-design/`);
    await page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'", null, {
      timeout: 20000,
    });
    await page.setInputFiles(
      'input[type="file"][accept^="application/json"]',
      resolve('northwind-showcase.json'),
    );
    await page.waitForSelector('.react-flow__node');

    const isOpen = async () => (await page.locator('.jump-dialog').count()) > 0;
    const open = async () => {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('.jump-dialog__input');
    };
    const first = async () =>
      ((await page.locator('.jump-dialog__option').first().textContent()) ?? '').trim();
    const jump = async (query: string) => {
      await open();
      await page.fill('.jump-dialog__input', query);
      await page.keyboard.press('Enter');
    };
    const shot = async (name: string) => {
      if (OUT) await page.screenshot({ path: join(OUT, `jump-${name}.png`) });
    };

    console.log('\n=== Opening and closing ===');
    await open();
    check(
      await page.evaluate(() => document.activeElement?.className === 'jump-dialog__input'),
      'Ctrl+K opens it with the keyboard in the box',
    );
    check((await first()) === 'Diagram', 'and lists the pages before anything is typed');
    await page.keyboard.press('Control+k');
    check(await eventually(async () => !(await isOpen())), 'Ctrl+K again closes it');
    await page.focus('.toolbar__title');
    await open();
    await page.keyboard.press('Escape');
    check(
      await page.evaluate(
        () => document.activeElement?.classList.contains('toolbar__title') ?? false,
      ),
      'opened from a field and closed with Escape, it goes back to that field',
    );
    await page.click('.jump-button');
    check(await isOpen(), 'the box in the toolbar opens it too');
    await page.fill('.jump-dialog__input', 'zzzz');
    check(
      /Nothing here matches/.test((await page.textContent('.jump-dialog__note')) ?? ''),
      'finding nothing is said',
    );
    await page.keyboard.press('Enter');
    check(await isOpen(), 'and Enter then does nothing');
    await page.keyboard.press('Escape');

    console.log('\n=== Going somewhere ===');
    await open();
    await page.fill('.jump-dialog__input', 'ticket');
    await shot('01-list');
    const before = await page.getAttribute('.jump-dialog__input', 'aria-activedescendant');
    await page.keyboard.press('ArrowDown');
    const after = await page.getAttribute('.jump-dialog__input', 'aria-activedescendant');
    check(before !== after, 'the arrow keys move through the list');
    check(
      (await page.locator(`[id="${after}"][aria-selected="true"]`).count()) === 1,
      'and a screen reader is told where they are',
    );
    await page.keyboard.press('Escape');

    await jump('req-1');
    check(
      await eventually(() =>
        page.locator('.app [aria-label="Copy a link to REQ-1"]').first().isVisible(),
      ),
      'an id opens that item from the diagram',
    );
    await page.fill('.requirements-view__search-input', 'latency');
    await page.click('[aria-label="Search everywhere"]');
    check(
      (await page.inputValue('.jump-dialog__input')) === 'latency',
      "the view's own search hands over what was typed",
    );
    await page.keyboard.press('Escape');
    await jump('gantt');
    check(
      await eventually(() => page.locator('.plan-view').isVisible()),
      'a page of the plan opens by name',
    );

    await jump('reserve inventory');
    check(
      await eventually(() =>
        page.locator('.react-flow__node[data-id="ck-reserve"].selected').isVisible(),
      ),
      'a component two diagrams down is gone to where it is, and selected',
    );

    console.log('\n=== Another document ===');
    const showcase = new URL(page.url()).searchParams.get('doc');
    const title = await page.inputValue('.toolbar__title');
    // It is listed once it has been saved here, a moment after opening.
    await page.waitForSelector('.durability__chip:has-text("Saved in browser")');
    await page.goto(`${servers.appUrl}/system-design/?doc=jump-to-other`);
    await page.waitForSelector('.jump-button');
    await open();
    await page.fill('.jump-dialog__input', title);
    check(
      await eventually(async () => (await first()).includes('Document in this browser')),
      "this browser's other documents are found by title",
    );
    await page.keyboard.press('Enter');
    check(
      await eventually(async () => new URL(page.url()).searchParams.get('doc') === showcase),
      'and opened',
    );

    console.log('\n=== Not over something else ===');
    await page.waitForSelector('.react-flow__node');
    await page.click('button:has-text("File")');
    await page.click('text=Libraries...');
    await page.waitForSelector('[aria-modal="true"]');
    await page.keyboard.press('Control+k');
    await sleep(300);
    check(!(await isOpen()), 'it does not open over another dialog');
  } finally {
    await browser?.close();
    servers?.stop();
  }
}

run()
  .catch((error) => {
    failures++;
    console.error(error);
  })
  .finally(() => {
    if (failures > 0) console.error(`\n${failures} check(s) failed`);
    else console.log('\nAll jump-to checks passed.');
    process.exit(failures > 0 ? 1 : 0);
  });
