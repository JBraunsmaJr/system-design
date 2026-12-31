/**
 * A sprint review from the plan, in a browser: what the latest sprint
 * delivered, epic by epic, and how the last sprints went, side by side.
 *
 *   - the slides hold what they show: nothing runs off the stage, however
 *     many sprints there are;
 *   - a note and a demo given to an epic are shown and played after it;
 *   - Plan > Retro has the same trend, and a sprint on it can be chosen;
 *   - an export has the chart on it.
 *
 * Run with: npx tsx scripts/verify-sprint-review-browser.ts
 * REVIEW_OUT=<folder> also saves screenshots there.
 */
import { unzipSync } from 'fflate';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { toDiagramFile } from '../src/domain/canvas/serialization';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../src/domain/requirements/requirementsRegistry';
import { startDevServers } from './lib/devServers';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok: ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const OUT = process.env.REVIEW_OUT;

// Five PIs of three two-week sprints from January 5, 2026. It is the second
// day of Sprint 13, so a review is of Sprint 12.
const START = new Date(2026, 0, 5, 10);
const day = (n: number) => new Date(2026, 0, START.getDate() + n, 10).toISOString();
const NOW = new Date(2026, 0, START.getDate() + 12 * 14 + 1, 10).getTime();
const pis = Array.from({ length: 5 }, (_, p) => ({
  id: `pi${p + 1}`,
  name: `PI 2026.${p + 1}`,
  startDate: day(p * 42).slice(0, 10),
  sprints: [1, 2, 3].map((s) => ({
    id: `s${p * 3 + s}`,
    name: `Sprint ${p * 3 + s}`,
    durationDays: 14,
    ...(p === 3 && s === 3 ? { goal: 'Customers can pay with a saved card' } : {}),
    ...(p === 4 && s === 1 ? { goal: 'Refunds without calling support' } : {}),
  })),
}));
const EPICS = ['Saved cards', 'Checkout speed', 'Fraud checks', 'Receipts by email'];
const items: Record<string, unknown>[] = EPICS.map((title, i) => ({
  id: `EPIC-${i + 1}`,
  typeId: 'epic',
  title,
  body: '',
}));
const relationships: Record<string, unknown>[] = [];
for (let sprint = 1; sprint <= 13; sprint++) {
  // Nothing was recorded for the first, and the second had no work.
  if (sprint === 2) continue;
  for (let i = 0; i < 12; i++) {
    const id = `T-${sprint}-${i + 1}`;
    const isDone = sprint < 13 && i < 6 + ((sprint * 5) % 6);
    items.push({
      id,
      typeId: 'ticket',
      title: `Piece ${i + 1} of sprint ${sprint}, with a title of an ordinary length`,
      body: '',
      points: (i % 4) + 1,
      sprintId: `s${sprint}`,
      status: isDone ? 'done' : 'todo',
      ...(sprint === 1
        ? {}
        : {
            history: [
              { id: 'a', at: day(-5), field: 'created' },
              ...(isDone
                ? [{ id: 'b', at: day((sprint - 1) * 14 + 5), field: 'status', to: 'done' }]
                : []),
            ],
          }),
    });
    if (i % 5 < 4) {
      relationships.push({
        id: `r-${id}`,
        typeId: 'parent-of',
        fromItemId: `EPIC-${(i % 5) + 1}`,
        toItemId: id,
      });
    }
  }
}
const segment = (id: string, rest: object) => ({ id, kind: 'plan', title: '', ...rest });
const file = toDiagramFile(
  'Payments',
  [],
  [],
  [],
  {
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    items,
    relationships,
  } as never,
  pis as never,
  {
    members: [],
    settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
  } as never,
  [],
  undefined,
  {
    demos: [
      {
        id: 'review',
        title: 'Sprint review',
        createdAt: '2026-01-01T00:00:00.000Z',
        segments: [
          segment('plan', { view: 'gantt' }),
          segment('trend', { view: 'trend', last: 12 }),
          segment('pis', { view: 'trend', trendOf: 'pi' }),
        ],
      },
      {
        id: 'cards',
        title: 'Paying with a saved card',
        createdAt: '2026-01-02T00:00:00.000Z',
        segments: [{ id: 'x', kind: 'slide', title: 'See it work', layout: 'title', body: '' }],
      },
    ],
    media: {},
    feedback: [],
  } as never,
);

async function run() {
  const servers = await startDevServers();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
    await page.clock.setFixedTime(NOW);
    await page.goto(`${servers.appUrl}/system-design/`);
    await page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'");
    await page.setInputFiles('input[type="file"][accept^="application/json"]', {
      name: 'payments.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await page.click('button[title^="Demos"]');
    await page.waitForSelector('.demos-segments');
    const shot = async (name: string, selector = '.demo-stage') => {
      if (OUT)
        await page
          .locator(selector)
          .first()
          .screenshot({ path: join(OUT, `${name}.png`) });
    };
    const text = async () => (await page.textContent('.demo-stage')) ?? '';
    const next = async () => {
      await page.click('[aria-label="Next beat"]');
      await page.waitForTimeout(100);
    };
    /** What runs off the stage, or out of what holds it, by class. */
    const spilled = () =>
      page.$$eval('.demo-stage .demo-plan *', (all) => {
        const stage = document.querySelector('.demo-stage')!.getBoundingClientRect();
        return all
          .filter((el) => {
            const box = el.getBoundingClientRect();
            return (
              box.width > 0 &&
              (box.bottom > stage.bottom + 1 || box.right > stage.right + 1 || box.top < stage.top)
            );
          })
          .map((el) => el.className);
      });
    const fits = async (what: string) => {
      const out = await spilled();
      check(out.length === 0, `${what} fits on the stage${out.length ? ` (${out[0]})` : ''}`);
    };

    console.log('=== What we delivered ===');
    const show = page.locator('.demo-editor select').first();
    await show.selectOption('delivered');
    await page.waitForSelector('.demo-stage .demo-plan__release-epics');
    check(
      /What we delivered in Sprint 12/.test(await text()) &&
        /Customers can pay with a saved card/.test(await text()),
      'the day after a sprint ends it is that sprint, with its goal, and nothing had to be chosen',
    );
    await fits('the overview');
    await shot('01-delivered');
    await page.fill('[aria-label="Note about EPIC-1 Saved cards"]', 'Live for ten customers');
    await page.selectOption('[aria-label="Demo to play after EPIC-1 Saved cards"]', 'cards');
    await shot('02-editor', '.demos-inspector');
    await next();
    check(
      /Saved cards/.test(await text()) &&
        /Live for ten customers/.test((await page.textContent('.demos-preview')) ?? ''),
      'an epic has its work, and the note written for it',
    );
    await fits('an epic');
    await shot('03-epic');
    await next();
    check(/See it work/.test(await text()), 'then its demo plays');
    for (let i = 0; i < 9 && !/What’s next/.test(await text()); i++) await next();
    check(
      /What’s next: Sprint 13/.test(await text()) &&
        /Refunds without calling support/.test(await text()),
      'and it ends on the next sprint and its goal',
    );
    await fits('what is next');
    await shot('04-next');

    console.log('\n=== Trend ===');
    await page.click('.demos-segment:has-text("Sprint trend")');
    await page.waitForSelector('.demo-stage .trend-chart');
    const columns = page.locator('.demo-stage .trend-chart li');
    check((await columns.count()) === 12, 'twelve sprints are side by side');
    check(
      /No work/.test((await columns.nth(0).textContent()) ?? '') &&
        /In progress/.test((await columns.nth(11).textContent()) ?? ''),
      'one without work says so, and the one in progress is marked',
    );
    await fits('a trend of twelve');
    await shot('05-trend');
    await page.locator('.demo-editor .demo-field:has-text("How many") select').selectOption('6');
    check(
      await page
        .waitForFunction(
          () => document.querySelectorAll('.demo-stage .trend-chart li').length === 6,
        )
        .then(
          () => true,
          () => false,
        ),
      'or six',
    );
    await page.click('.demos-segment:has-text("Program increment trend")');
    await page.waitForTimeout(150);
    check((await columns.count()) === 5, 'or program increments, for a longer view');
    await fits('a trend of program increments');
    await shot('06-pis');

    console.log('\n=== Exported ===');
    await page.click('.demos-outline__actions button:has-text("Export")');
    await page.click('.scenario-export__format:has(input[value="png"])');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.click('.scenario-export button:has-text("Export")'),
    ]);
    const files = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
    const chart = Object.keys(files).find((name) => /sprint-trend/.test(name));
    check(chart !== undefined, `the trend is one of the slides (${chart})`);
    if (chart) {
      const green = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const g = canvas.getContext('2d')!;
        g.drawImage(image, 0, 0);
        const { data: pixels } = g.getImageData(0, 0, image.width, image.height);
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 16 && pixels[i + 1] === 185 && pixels[i + 2] === 129) count++;
        }
        return count / (image.width * image.height);
      }, Buffer.from(files[chart]).toString('base64'));
      check(green > 0.01, `with its bars drawn (${(green * 100).toFixed(1)}% of it)`);
      if (OUT) writeFileSync(join(OUT, '07-export.png'), files[chart]);
    }
    await page.keyboard.press('Escape');

    console.log('\n=== Plan > Retro ===');
    await page.click('button:has-text("Plan")');
    await page.click('button:text-is("Retro")');
    const trend = page.locator('.retro-section[data-section="trend"]');
    await trend.waitFor();
    check(
      (await trend.locator('li').count()) === 6 &&
        /Sprint 13/.test((await trend.locator('[aria-current]').textContent()) ?? ''),
      'the last six sprints, with the one looked at marked',
    );
    await shot('08-retro', '.retro');
    await trend.locator('button:has-text("Sprint 11")').click();
    check(
      /Sprint 11/.test((await page.textContent('.retro .features__toolbar')) ?? '') &&
        /Sprint 11/.test((await trend.locator('[aria-current]').textContent()) ?? ''),
      'choosing one looks at it',
    );
  } finally {
    await browser.close();
    servers.stop();
  }
  console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void run();
