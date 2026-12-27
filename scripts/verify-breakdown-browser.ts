/**
 * Plan > Breakdown, in a browser: the showcase document with objectives.
 *
 * What the Node suite (breakdown.verify.ts) cannot prove: that epics open by
 * themselves only when something in them is wrong, that a line is drawn from
 * each blocker to what waits on it and ends at both cards, that a problem is
 * drawn apart from ordinary waiting, that an epic and a ticket are linked to
 * an objective from here, that the filters and the increment are remembered,
 * and that someone looking at a ticket sees its whole chain.
 *
 * Run with: npx tsx scripts/verify-breakdown-browser.ts
 * BREAKDOWN_OUT=<folder> also saves screenshots there.
 */
import { chromium, type Page } from 'playwright';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startDevServers } from './lib/devServers';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok: ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const OUT = process.env.BREAKDOWN_OUT;
async function eventually(test: () => Promise<boolean>, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await test().catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await new Promise((done) => setTimeout(done, 100));
  }
}

function buildDocument(): Buffer {
  const file = JSON.parse(readFileSync('northwind-showcase.json', 'utf8'));
  const { requirements: doc, programIncrements } = file;
  const pi = programIncrements.find((p: { name: string }) => p.name === 'PI 2026.4');
  const objectives = [
    ['OBJ-1', 'Checkout v2 is live for every shopper', 10, 'committed'],
    ['OBJ-2', 'Pass the PCI DSS 4.0 assessment', 8, 'committed'],
    ['OBJ-3', 'Shoppers find products they misspell', 5, 'stretch'],
  ] as const;
  for (const [id, title, businessValue, objectiveCommitment] of objectives) {
    doc.items.push({
      id,
      typeId: 'objective',
      title,
      body: '',
      objectivePiId: pi.id,
      businessValue,
      objectiveCommitment,
    });
  }
  if (!doc.itemTypes.some((t: { id: string }) => t.id === 'objective')) {
    doc.itemTypes.push({
      id: 'objective',
      label: 'Objective',
      prefix: 'OBJ',
      color: '#E0A800',
      isBuiltIn: true,
      isWorkable: false,
    });
  }
  [
    ['OBJ-1', 'EPIC-1'],
    ['OBJ-1', 'EPIC-5'],
    ['OBJ-2', 'EPIC-4'],
    ['OBJ-2', 'EPIC-5'],
  ].forEach(([fromItemId, toItemId], i) =>
    doc.relationships.push({ id: `obj-${i}`, typeId: 'parent-of', fromItemId, toItemId }),
  );
  return Buffer.from(JSON.stringify(file));
}

const section = (page: Page, id: string) => page.locator(`[data-breakdown-objective="${id}"]`);
const group = (page: Page, id: string) => page.locator(`[data-breakdown-group="${id}"]`);
const card = (page: Page, id: string) => page.locator(`[data-breakdown-item="${id}"]`);
const line = (page: Page, from: string, to: string) =>
  page.locator(`.breakdown__line[data-edge="${from}>${to}"]`);
const textOf = async (target: ReturnType<Page['locator']>) => (await target.textContent()) ?? '';
const unfold = (page: Page, id: string) => group(page, id).locator('.breakdown__fold').click();
const isOpen = async (page: Page, id: string) =>
  (await group(page, id).locator('.breakdown__fold').getAttribute('aria-expanded')) === 'true';
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: join(OUT, `breakdown-${name}.png`) });
};
/** Whether the line starts at one card's right edge and ends at the other's left. */
const joins = async (page: Page, from: string, to: string) => {
  const at = await page.evaluate(
    ([a, b]) => {
      const path = document.querySelector<SVGPathElement>(`[data-edge="${a}>${b}"]`);
      if (!path) return null;
      const origin = path.ownerSVGElement!.getBoundingClientRect();
      const start = path.getPointAtLength(0);
      const end = path.getPointAtLength(path.getTotalLength());
      const one = document.querySelector(`[data-breakdown-item="${a}"]`)!.getBoundingClientRect();
      const two = document.querySelector(`[data-breakdown-item="${b}"]`)!.getBoundingClientRect();
      return [
        origin.x + start.x - one.right,
        origin.y + start.y - (one.top + one.height / 2),
        origin.x + end.x - two.left,
        origin.y + end.y - (two.top + two.height / 2),
      ];
    },
    [from, to] as const,
  );
  return at !== null && at.every((off) => Math.abs(off) < 4);
};

const servers = await startDevServers({ vitePort: 5283, signalingPort: 14569, quiet: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => check(false, `page error: ${error.message}`));
  await page.goto(`${servers.appUrl}/system-design/`);
  await page.waitForSelector('button[title="Requirements"]');
  await page.setInputFiles('input[type="file"][accept^="application/json"]', {
    name: 'showcase.json',
    mimeType: 'application/json',
    buffer: buildDocument(),
  });
  await page.waitForSelector('.react-flow__node');
  const open = async () => {
    await page.click('button[title^="Plan"]');
    await page.click('.plan-nav__item:has-text("Breakdown")');
    await page.waitForSelector('.breakdown');
  };
  await open();
  const shownIncrement = () => textOf(page.locator('.breakdown .filter-menu__trigger'));
  const pickIncrement = async () => {
    await page.click('.breakdown .filter-menu__trigger');
    await page.click('.filter-menu__option:has-text("PI 2026.4")');
  };
  // Which one it opens on depends on the day this is run.
  if (!/PI 2026.4/.test(await shownIncrement())) await pickIncrement();

  console.log('=== Objectives, and what is under them ===');
  check(
    (
      await page
        .locator('.breakdown-section')
        .evaluateAll((all) => all.map((e) => e.getAttribute('data-breakdown-objective')))
    ).join() === 'OBJ-1,OBJ-2,OBJ-3,untied',
    'each objective of the increment, then what is tied to none',
  );
  check(
    /Business value 10/.test(await textOf(section(page, 'OBJ-1'))) &&
      /Stretch/.test(await textOf(section(page, 'OBJ-3'))) &&
      /Nothing is linked to this objective yet/.test(await textOf(section(page, 'OBJ-3'))),
    'with its value and commitment, and one with nothing linked says so',
  );
  check(
    /EPIC-5.*also supports this objective. It is shown under OBJ-1/.test(
      await textOf(section(page, 'OBJ-2')),
    ),
    'an epic of two objectives is shown once',
  );
  check(
    (await isOpen(page, 'EPIC-1')) && !(await isOpen(page, 'EPIC-4')),
    'an epic with a problem is open, one without is folded',
  );
  check(
    /1 problem/.test(await textOf(group(page, 'EPIC-1'))) &&
      /Started while blocked/.test(await textOf(card(page, 'TICKET-9'))) &&
      /Planned before TICKET-26/.test(await textOf(card(page, 'TICKET-20'))),
    'the ticket started early, and the one planned before its blocker, say so',
  );
  await shot(page, '01-opened');

  console.log('\n=== The order, and the lines ===');
  const strokes = async (from: string, to: string) =>
    line(page, from, to).evaluate((e) => getComputedStyle(e).stroke);
  check(
    (await joins(page, 'TICKET-8', 'TICKET-9')) && (await joins(page, 'TICKET-9', 'TICKET-16')),
    'a line goes from each blocker to what waits on it',
  );
  check(
    (await strokes('TICKET-8', 'TICKET-9')) !== (await strokes('TICKET-9', 'TICKET-16')) &&
      (await line(page, 'TICKET-8', 'TICKET-9').getAttribute('class'))!.includes('is-problem') &&
      (await line(page, 'TICKET-9', 'TICKET-16').getAttribute('class'))!.includes('is-waiting') &&
      (await line(page, 'TICKET-5', 'TICKET-26').getAttribute('class'))!.includes('is-done'),
    'a problem, ordinary waiting and a finished blocker are told apart',
  );
  check((await line(page, 'TICKET-24', 'TICKET-25').count()) === 0, 'none into a folded epic');
  await unfold(page, 'EPIC-5');
  check(
    await eventually(() => joins(page, 'TICKET-24', 'TICKET-25')),
    'unfolded, a blocker in another epic is joined too',
  );
  await unfold(page, 'EPIC-1');
  check(
    await eventually(async () => (await card(page, 'TICKET-8').count()) === 0),
    'an epic can be folded though it has a problem',
  );
  await unfold(page, 'EPIC-1');
  check(
    await eventually(() => joins(page, 'TICKET-24', 'TICKET-25')),
    'and the lines follow the cards as they move',
  );
  await card(page, 'TICKET-16').hover();
  check(
    (
      await page
        .locator('.breakdown-card.is-lit')
        .evaluateAll((all) => all.map((e) => e.getAttribute('data-breakdown-item')))
    )
      .sort()
      .join() === 'TICKET-16,TICKET-8,TICKET-9',
    'pointing at a ticket picks out everything it waits on',
  );
  await shot(page, '02-chain');
  await page.mouse.move(5, 5);
  await page.click('.breakdown__fold-all');
  await page.waitForTimeout(200);
  if (OUT) {
    await page.setViewportSize({ width: 1500, height: 2300 });
    await page.waitForTimeout(300);
    await shot(page, '03-all');
    await page.setViewportSize({ width: 1000, height: 1400 });
    await page.waitForTimeout(300);
    await shot(page, '04-narrow');
    await page.setViewportSize({ width: 1500, height: 1000 });
  }
  check(
    await eventually(async () =>
      page.evaluate(() => {
        const boxes = [...document.querySelectorAll('.breakdown-card')].map((e) =>
          e.getBoundingClientRect(),
        );
        return boxes.every((a, i) =>
          boxes.every(
            (b, j) =>
              i >= j ||
              a.right <= b.left ||
              b.right <= a.left ||
              a.bottom <= b.top ||
              b.bottom <= a.top,
          ),
        );
      }),
    ),
    'with everything unfolded no two tickets overlap',
  );

  console.log('\n=== Tying work to objectives ===');
  check(
    (await section(page, 'untied').locator('[data-breakdown-group="EPIC-3"]').count()) === 1,
    'an epic under no objective is listed apart',
  );
  await group(page, 'EPIC-3').locator('.breakdown-group__head .status-picker__trigger').click();
  await page.click('.status-picker__option:has-text("OBJ-3")');
  check(
    await eventually(
      async () =>
        (await section(page, 'OBJ-3').locator('[data-breakdown-group="EPIC-3"]').count()) === 1,
    ),
    'linked from there, it moves under its objective',
  );
  await section(page, 'OBJ-3').locator('.breakdown-section__head .status-picker__trigger').click();
  await page.click('.status-picker__option:has-text("EPIC-2")');
  check(
    await eventually(
      async () =>
        (await section(page, 'OBJ-3').locator('[data-breakdown-group="EPIC-2"]').count()) === 1,
    ),
    'or from the objective',
  );
  await card(page, 'BUG-3').locator('.status-picker__trigger').click();
  await page.click('.status-picker__option:has-text("OBJ-1")');
  check(
    await eventually(
      async () =>
        (await section(page, 'OBJ-1').locator('[data-breakdown-group="direct:OBJ-1"]').count()) ===
        1,
    ),
    'and a ticket in no epic is linked directly',
  );

  console.log('\n=== Opening a ticket ===');
  await card(page, 'TICKET-8').locator('.breakdown-card__open').click();
  await page.waitForSelector('.requirement-detail-modal');
  await page.locator('.requirement-detail-modal .status-picker__trigger').first().click();
  await page.click('.status-picker__option:has-text("Done")');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check(
    await eventually(async () =>
      (await line(page, 'TICKET-8', 'TICKET-9').getAttribute('class'))!.includes('is-done'),
    ),
    'its blocker finished, a problem is one no longer',
  );

  console.log('\n=== Filters ===');
  await page.click('.breakdown__check:has-text("Only blocked")');
  check(
    await eventually(
      async () =>
        (await card(page, 'TICKET-10').count()) === 0 &&
        (await card(page, 'TICKET-13').count()) === 1 &&
        (await card(page, 'TICKET-17').count()) === 1,
    ),
    'only what is blocked shows, with what it waits on',
  );
  await page.click('button[title^="Requirements"]');
  await open();
  check(
    (await page.locator('.breakdown__check:has-text("Only blocked") input').isChecked()) &&
      /PI 2026.4/.test(await shownIncrement()),
    'the filter and the increment are remembered',
  );
  await pickIncrement();
  check(
    await eventually(async () => /All program increments/.test(await shownIncrement())),
    'picking the increment showing goes back to all of them, as on the Board',
  );
  await pickIncrement();
  await page.click('.breakdown__check:has-text("Only blocked")');

  await page.click('.breakdown__toolbar button:has-text("Objective")');
  await page.waitForSelector('.requirement-detail-modal');
  await page.keyboard.press('Escape');
  check(
    await eventually(async () => (await section(page, 'OBJ-4').count()) === 1),
    'a new objective belongs to the increment showing',
  );
} finally {
  await browser.close();
  servers.stop();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll breakdown browser checks passed.');
