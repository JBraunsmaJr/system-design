/**
 * A team's own statuses, in a real browser:
 *
 *  - Team > Settings lists the statuses, starting from the built-in five;
 *  - a status can be added with what it means, renamed, and removed - but
 *    not the only one work can finish in;
 *  - a ticket's status menu offers the team's statuses, in the team's order;
 *  - a dropped ticket takes none of its sprint's capacity;
 *  - the Requirements filter offers the team's statuses.
 *
 * Run with: npx tsx scripts/verify-workflow-statuses-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * WORKFLOW_OUT names a directory to save screenshots in.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { join, resolve } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';

let failures = 0;
const OUT = process.env.WORKFLOW_OUT;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const CARD = '.settings-section-card:has(h3:text-is("Statuses"))';

const names = (p: Page) =>
  p.$$eval(`${CARD} .status-level .priority-level__label`, (inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value),
  );

async function addStatus(p: Page, name: string, means: string) {
  await p.fill(`${CARD} .priority-level-add input`, name);
  await p.click(`${CARD} .priority-level-add .filter-menu__trigger`);
  await p.click(`.filter-menu__option:has-text("${means}")`);
  await p.click(`${CARD} button:has-text("Add Status")`);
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
    const p = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    p.on('pageerror', (e) => {
      failures++;
      console.error(`  FAIL: page threw: ${e.message}`);
    });
    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');
    await p.setInputFiles(
      'input[type="file"][accept^="application/json"]',
      resolve('northwind-showcase.json'),
    );
    await p.waitForSelector('.react-flow__node');
    await p.click('button:has-text("Plan")');
    await p.waitForSelector('.pi-board-column');

    console.log('=== The statuses a team starts with ===');
    await p.click('.timeline-view__tabs button:has-text("Team"), button:text-is("Team")');
    await p.click('.team-view__tab:has-text("Settings")');
    await p.waitForSelector(CARD);
    check(
      (await names(p)).join() === 'Backlog,To Do,In Progress,In Review,Done',
      'the built-in five, to begin with',
    );
    check(
      (await p.locator(`${CARD} .status-level__pinned`).count()) === 1 &&
        (await p.locator(`${CARD} .extra-day-chip__remove:disabled`).count()) === 1,
      'the only status to finish in cannot be removed or changed',
    );

    console.log("=== Making them the team's own ===");
    await addStatus(p, 'Peer check', 'In verification');
    await addStatus(p, 'Testing', 'In verification');
    await addStatus(p, 'Cancelled', 'Dropped');
    check(
      (await names(p)).join() ===
        'Backlog,To Do,In Progress,In Review,Done,Peer check,Testing,Cancelled',
      `new statuses are added at the end (${(await names(p)).join()})`,
    );
    // Done goes after Testing: Alt+Down on its handle, twice.
    const grip = p.locator(`${CARD} .priority-level__grip[aria-label="Reorder Done"]`);
    await grip.focus();
    await p.keyboard.press('Alt+ArrowDown');
    await p.locator(`${CARD} .priority-level__grip[aria-label="Reorder Done"]`).focus();
    await p.keyboard.press('Alt+ArrowDown');
    check(
      (await names(p)).join() ===
        'Backlog,To Do,In Progress,In Review,Peer check,Testing,Done,Cancelled',
      `and moved to where they belong (${(await names(p)).join()})`,
    );
    const review = p.locator(`${CARD} input[aria-label="Name of status Peer check"]`);
    await review.fill('Code review');
    await review.blur();
    check((await names(p))[4] === 'Code review', 'a status can be renamed');
    if (OUT) await p.screenshot({ path: join(OUT, 'workflow-01-settings.png') });

    console.log('=== On a ticket ===');
    await p.click('.timeline-view__tabs button:has-text("Board"), button:text-is("Board")');
    await p.waitForSelector('.pi-board-column');
    const column = p.locator('.pi-board-column').first();
    const before = ((await column.locator('.pi-board-column__header').textContent()) ?? '').trim();
    // Finished work of a sprint that is over is folded away.
    await column.locator('.pi-board-column__done').click();
    await column.locator('.pi-board-item').first().click();
    await p.waitForSelector('.requirement-detail-modal .status-picker__trigger');
    await p.click('.requirement-detail-modal .status-picker__trigger');
    const offered = await p.$$eval('.status-picker__option', (options) =>
      options.map((option) => option.textContent?.trim()),
    );
    check(
      offered.join() === 'Backlog,To Do,In Progress,In Review,Code review,Testing,Done,Cancelled',
      `its status menu offers the team's statuses, in the team's order (${offered.join()})`,
    );
    if (OUT) await p.screenshot({ path: join(OUT, 'workflow-02-picker.png') });
    await p.click('.status-picker__option:has-text("Testing")');
    check(
      ((await p.textContent('.requirement-detail-modal .status-picker__trigger')) ?? '').includes(
        'Testing',
      ),
      'and takes the one chosen',
    );
    await p.click('.requirement-detail-modal .status-picker__trigger');
    await p.click('.status-picker__option:has-text("Cancelled")');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.requirement-detail-modal', { state: 'detached' });
    const after = ((await column.locator('.pi-board-column__header').textContent()) ?? '').trim();
    check(
      before !== after,
      `a cancelled ticket no longer takes its sprint's capacity ("${before}" -> "${after}")`,
    );

    console.log('=== In the Requirements filter ===');
    await p.click('button:has-text("Requirements")');
    await p.waitForSelector('.requirements-view');
    await p.click('button[title^="Filter by status"]');
    await p.click('.requirements-filter-bar .filter-menu__trigger:has-text("Status")');
    const filterOptions = await p.$$eval('.filter-menu__option-label', (labels) =>
      labels.map((label) => label.textContent?.trim()),
    );
    check(
      filterOptions.join() ===
        'Backlog,To Do,In Progress,In Review,Code review,Testing,Done,Cancelled',
      `the status filter offers them too (${filterOptions.join()})`,
    );
    await p.click('.filter-menu__option:has-text("Cancelled")');
    await p.waitForTimeout(300);
    check(
      (await p.locator('.requirements-table__row').count()) === 1,
      'and finds the one cancelled ticket',
    );
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll workflow status checks passed.');
  process.exit(0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
