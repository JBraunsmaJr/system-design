/**
 * Templates for new items, in a real browser:
 *
 *  - Team > Settings adds, writes, renames and removes them, by type, with
 *    one default for each;
 *  - a new item starts with its type's default, in one undo step;
 *  - the others are offered while the description is written, and replace
 *    nothing that someone wrote;
 *  - changing an item's type changes text nobody has written, and no other.
 *
 * That a workspace's documents share them is in verify-workspace-team-browser.ts.
 *
 * Run with: npx tsx scripts/verify-item-templates-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * TEMPLATES_OUT names a directory to save screenshots in.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { join } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';

let failures = 0;
const OUT = process.env.TEMPLATES_OUT;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const CARD = '.settings-section-card:has(h3:text-is("Templates"))';
const EDITOR = '.requirement-editor__textarea';

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    servers = await startDevServers({ vitePort: 5273, signalingPort: 14559, quiet: true });
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const p: Page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => check(false, `page threw: ${e.message}`));
    p.on('dialog', (dialog) => void dialog.accept());
    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');

    const shot = async (name: string) => {
      if (OUT) await p.screenshot({ path: join(OUT, `templates-${name}.png`) });
    };
    const defaults = () =>
      p.$$eval(`${CARD} .item-template`, (rows) =>
        rows
          .map(
            (row) =>
              (row.querySelector('.priority-level__label') as HTMLInputElement).value +
              ((row.querySelector('[type="checkbox"]') as HTMLInputElement).checked ? '*' : ''),
          )
          .join(', '),
      );
    const addItem = async (type: string) => {
      await p.click('.add-item-dropdown__toggle-btn');
      await p.click(`.add-item-dropdown__item:has-text("${type}")`);
    };
    const card = (id: string) => p.locator(`[data-requirement-id="${id}"]`).first();
    const edit = async (id: string) => {
      await card(id).locator('.requirement-card__body-wrap').dblclick();
      await p.waitForSelector(EDITOR);
    };
    const doneEditing = async () => {
      await p.locator(EDITOR).blur();
      await p.waitForSelector(EDITOR, { state: 'detached' });
    };
    const convert = async (id: string, type: string) => {
      await card(id).locator('.type-picker__trigger').first().click();
      await p.click(`.type-picker__option:has-text("${type}")`);
    };

    console.log('=== Writing them ===');
    await p.click('button[title^="Plan"]');
    await p.click('.plan-nav__item:has-text("Team")');
    await p.click('.team-view__tab:has-text("Settings")');
    await p.waitForSelector(CARD);
    check(
      (await p.locator(`${CARD} .item-template`).count()) === 0,
      'there are none to begin with',
    );
    await p.click(`${CARD} button:has-text("Add Template")`);
    check((await defaults()) === 'Bug*', 'the first for a type is its default');
    const text = p.locator(`${CARD} .item-template__body`);
    check(
      (await text.inputValue()).includes('## Steps to reproduce'),
      'and a bug starts with something to change',
    );
    await text.fill('## Steps\n\n1. Open it');
    await text.blur();
    await p.click(`${CARD} button:has-text("Add Template")`);
    const second = p.locator(`${CARD} [aria-label="Name of the Bug 2 template"]`);
    await second.fill('Crash');
    await second.blur();
    await text.fill('## Stack trace');
    await text.blur();
    check((await defaults()) === 'Bug*, Crash', `a second is not (${await defaults()})`);
    await p.click(`${CARD} .item-template:nth-child(2) [type="checkbox"]`);
    check((await defaults()) === 'Bug, Crash*', 'until it is made the default in its place');
    await p.click(`${CARD} .item-template:nth-child(1) [type="checkbox"]`);
    await p.click(`${CARD} .item-template-add .filter-menu__trigger`);
    await p.click('.filter-menu__option:has-text("Ticket")');
    await p.click(`${CARD} button:has-text("Add Template")`);
    await text.fill('## Story');
    await text.blur();
    await p.locator(CARD).scrollIntoViewIfNeeded();
    await shot('01-settings');

    console.log('=== A new item ===');
    await p.click('button:has-text("Requirements")');
    await p.waitForSelector('.requirements-view__search-input');
    await p.click('button:has(span:text-is("Cards"))');
    await addItem('Bug');
    await card('BUG-1').waitFor();
    check(
      ((await card('BUG-1').textContent()) ?? '').includes('Open it'),
      'starts with the default for its type',
    );
    await p.click('button[title^="Undo"]');
    await card('BUG-1').waitFor({ state: 'detached' });
    check(true, 'and one undo takes back the item and its text');
    await p.click('button[title^="Redo"]');
    await card('BUG-1').waitFor();

    console.log('=== Choosing another ===');
    await edit('BUG-1');
    const offered = () => p.locator('.template-choices button').allTextContents();
    check((await offered()).join() === 'Crash', 'the others of its type are offered');
    await shot('02-choices');
    await p.click('.template-choices button:has-text("Crash")');
    check(
      (await p.inputValue(EDITOR)) === '## Stack trace',
      'and replace a template nobody has written on, without ending the edit',
    );
    await p.fill(EDITOR, 'It fell over.');
    await p.click('.template-choices button:has-text("Crash")');
    check(
      (await p.inputValue(EDITOR)) === 'It fell over.\n\n## Stack trace',
      'and go after what someone wrote',
    );
    await doneEditing();

    console.log('=== Changing the type ===');
    await convert('BUG-1', 'Ticket');
    await card('TICKET-1').waitFor();
    check(
      ((await card('TICKET-1').textContent()) ?? '').includes('It fell over.'),
      'keeps what someone wrote',
    );
    await addItem('Bug');
    await card('BUG-1').waitFor();
    await convert('BUG-1', 'Ticket');
    await card('TICKET-2').waitFor();
    await edit('TICKET-2');
    check(
      (await p.inputValue(EDITOR)) === '## Story',
      "and gives an untouched one its new type's template",
    );
    await doneEditing();
  } finally {
    await browser?.close();
    servers?.stop();
  }
}

run()
  .then(() => {
    if (failures > 0) {
      console.error(`\n${failures} check(s) failed.`);
      process.exit(1);
    }
    console.log('\nAll item template browser checks passed.');
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
