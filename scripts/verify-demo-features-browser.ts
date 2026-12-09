/**
 * Feature status on a demo's stage, with more features than fit at once.
 *
 * What the Node suites cannot prove: that a long list continues on the next
 * beat rather than being cut short, that a flagged feature opens where it is
 * listed with the work flagged beneath it - moving there, not jumping - and
 * that every champion's list, and all of this, stays within the stage.
 *
 * Run with: npx tsx scripts/verify-demo-features-browser.ts
 * FEATURES_OUT=<folder> also saves screenshots there.
 */
import { chromium, type Page } from 'playwright';
import { join } from 'node:path';
import { startDevServers } from './lib/devServers';
import { toDiagramFile } from '../src/domain/canvas/serialization';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../src/domain/requirements/requirementsRegistry';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok: ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const OUT = process.env.FEATURES_OUT;

/** Local date, `offset` days from today, as the app reads "today". */
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Twelve features: three pages, as the two with flagged work nested beneath
// them take the room of two each. EPIC-1 has ten tickets left over from a
// sprint that ended (more than open beneath it at once), EPIC-2 one, and
// EPIC-3 is at risk because its champion says so.
function buildDocument() {
  const epics = Array.from({ length: 12 }, (_, i) => ({
    id: `EPIC-${i + 1}`,
    typeId: 'epic',
    title: `Feature number ${i + 1} with a title of ordinary length`,
    body: '',
    ...(i < 7 ? { championIds: i === 0 ? ['m-1', 'm-2'] : ['m-1'] } : {}),
    ...(i === 7 ? { championIds: ['m-2'] } : {}),
    ...(i === 2
      ? { featureStatus: 'at-risk', featureStatusNote: 'Vendor contract not signed' }
      : {}),
  }));
  const tickets = Array.from({ length: 22 }, (_, i) => ({
    id: `TICKET-${i + 1}`,
    typeId: 'ticket',
    title: `A piece of work, number ${i + 1}, that somebody has to do`,
    body: '',
    // The first eleven were due in the sprint that ended.
    sprintId: i < 11 ? 's1' : 's3',
  }));
  // Ten under EPIC-1, one under EPIC-2, then one each for the rest.
  const parentOf = (i: number) => (i < 10 ? 1 : i - 8);
  return toDiagramFile(
    'Feature status check',
    [],
    [],
    [],
    {
      itemTypes: BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      categories: [],
      items: [...epics, ...tickets],
      relationships: tickets
        .map((ticket, i) => ({
          id: `rel-${i}`,
          typeId: 'parent-of',
          fromItemId: `EPIC-${parentOf(i)}`,
          toItemId: ticket.id,
        }))
        .filter((r) => epics.some((e) => e.id === r.fromItemId)),
    } as never,
    [
      {
        id: 'pi-1',
        name: 'PI 1',
        startDate: day(-20),
        sprints: [1, 2, 3].map((n) => ({ id: `s${n}`, name: `Sprint ${n}`, durationDays: 14 })),
      },
    ] as never,
    {
      members: ['Ada', 'Ben', 'Cy'].map((name, i) => ({ id: `m-${i + 1}`, name, ptoSpans: [] })),
      settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
    } as never,
    [] as never,
    undefined,
    {
      demos: [
        {
          id: 'demo-1',
          title: 'Stakeholder review',
          createdAt: '2026-01-01T00:00:00.000Z',
          segments: [{ id: 'f', kind: 'plan', title: '', view: 'features' }],
        },
      ],
      media: {},
      feedback: [],
    } as never,
  );
}

const shot = async (page: Page, name: string) => {
  if (OUT) await page.locator('.demo-stage').screenshot({ path: join(OUT, `stage-${name}.png`) });
};
const stage = async (page: Page) => (await page.textContent('.demo-stage')) ?? '';
const rows = (page: Page) =>
  page.locator('.demo-stage .demo-plan__feature-row .demo-plan__feature-name .demo-plan__id');
const count = async (page: Page) => (await page.textContent('.demos-preview__count')) ?? '';
const next = (page: Page) => page.click('[aria-label="Next beat"]');
const field = (page: Page, label: string) =>
  page.locator(`.demo-editor .demo-field:has(.demo-field__label:text-is("${label}")) select`);
/** Everything drawn is inside the stage, and no feature row runs under the
 * one after it. */
const inside = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector('.demo-stage')!.getBoundingClientRect();
    const parts = [
      ...document.querySelectorAll(
        '.demo-stage .demo-plan__feature-row, .demo-stage .demo-plan__flagged-item, .demo-stage .demo-plan__stat',
      ),
    ];
    for (const part of parts) {
      const b = part.getBoundingClientRect();
      if (b.left < box.left - 1 || b.right > box.right + 1) return false;
      if (b.top < box.top - 1 || b.bottom > box.bottom + 1) return false;
    }
    const list = [...document.querySelectorAll('.demo-stage .demo-plan__feature-row')];
    for (let i = 1; i < list.length; i++) {
      if (list[i].getBoundingClientRect().top < list[i - 1].getBoundingClientRect().bottom - 1) {
        return false;
      }
    }
    return parts.length > 0;
  });

/** Waits until one feature, this one, is fully open and nothing is moving. */
const opened = (page: Page, id: string) =>
  page.waitForFunction((epic) => {
    const folds = document.querySelectorAll<HTMLElement>(
      '.demo-stage .demo-plan__feature-row > .demo-plan__fold--open',
    );
    return (
      folds.length === 1 &&
      folds[0].style.gridTemplateRows === '1fr' &&
      (folds[0].parentElement?.textContent ?? '').includes(`${epic}Feature`)
    );
  }, id);

const servers = await startDevServers({ vitePort: 5241, signalingPort: 14527, quiet: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (error) => {
    failures++;
    console.error('  FAIL: page error:', error.message);
  });
  await page.goto(`${servers.appUrl}/system-design/`);
  await page.waitForSelector('button[title="Requirements"]');
  await page.setInputFiles('input[type="file"][accept="application/json"]', {
    name: 'fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildDocument())),
  });
  await page.click('button[title^="Demos"]');
  await page.waitForSelector('.demo-stage .demo-plan--features');

  console.log('\n=== A list longer than a page ===');
  check(/\/ 3$/.test(await count(page)), `twelve features are three beats (${await count(page)})`);
  check(
    (await rows(page).allTextContents()).join() === 'EPIC-1,EPIC-2,EPIC-3' &&
      /Page 1 of 3/.test(await stage(page)),
    `the first shows the first three, and says it is page 1 of 3 (${(await rows(page).allTextContents()).join()})`,
  );
  check(!/more feature/.test(await stage(page)), 'and counts nothing as left out');
  const cards = page.locator('.demo-stage .demo-plan__flagged-item');
  check(
    (await cards.count()) === 3 &&
      /TICKET-1A piece of work, number 1, that somebody has to do/.test(
        (await cards.first().textContent()) ?? '',
      ) &&
      /Left over from Sprint 1/.test((await cards.first().textContent()) ?? '') &&
      /To Do · Unassigned · Sprint 1/.test((await cards.first().textContent()) ?? ''),
    `flagged work is nested beneath its feature, a card each, saying what it is (${await cards.first().textContent()})`,
  );
  check(
    !/TICKET-\d/.test(
      (await page.locator('.demo-stage .demo-plan__feature-why').allTextContents()).join(),
    ),
    'and the line saying why names no work by its id alone',
  );
  check(await inside(page), 'they fit the stage');
  await shot(page, '01-page-1');
  await next(page);
  await page.waitForFunction(() =>
    /Page 2 of 3/.test(document.querySelector('.demo-stage')?.textContent ?? ''),
  );
  check(
    (await rows(page).allTextContents()).join() === 'EPIC-4,EPIC-5,EPIC-6,EPIC-7,EPIC-8',
    `the next beat shows the rest (${(await rows(page).allTextContents()).join()})`,
  );
  check(
    /2 off track/.test((await stage(page)).replace(/(\d)([a-z])/g, '$1 $2')),
    'with the counts for all twelve still above them',
  );
  await shot(page, '02-page-2');

  console.log('\n=== Flagged features, opened where they are listed ===');
  await field(page, 'Step through').selectOption({ label: 'Features at risk or off track' });
  await page.waitForFunction(
    () => /\/ 8$/.test(document.querySelector('.demos-preview__count')?.textContent ?? ''),
    null,
    { timeout: 5000 },
  );
  // Page 1, EPIC-1 (three beats of flagged work), EPIC-2, EPIC-3, pages 2, 3.
  check(/\/ 8$/.test(await count(page)), `each flagged feature has a beat (${await count(page)})`);
  while (!/^\s*1 \//.test(await count(page))) await page.click('[aria-label="Previous beat"]');
  await page.waitForFunction(() => !document.querySelector('.demo-stage .demo-plan__fold--open'));
  check(
    (await page.locator('.demo-stage .demo-plan__feature-why').count()) === 3,
    'none is open at first',
  );

  // Opening moves: partway through, the feature is partly open.
  const partway = page.waitForFunction(
    () => {
      const fold = document.querySelector<HTMLElement>(
        '.demo-stage .demo-plan__feature-row > .demo-plan__fold--open',
      );
      return !!fold && /^0\.\d+fr$/.test(fold.style.gridTemplateRows);
    },
    null,
    { polling: 'raf', timeout: 5000 },
  );
  await next(page);
  check(
    await partway.then(
      () => true,
      () => false,
    ),
    'the feature opens over the beat rather than all at once',
  );
  await opened(page, 'EPIC-1');
  const open = page.locator('.demo-stage .demo-plan__feature-row.is-open');
  check(
    (await open.count()) === 1 &&
      (await open.locator('.demo-plan__flagged-item').count()) === 4 &&
      /Left over from Sprint 1/.test((await open.textContent()) ?? '') &&
      /Flagged work, 1 of 3/.test((await open.textContent()) ?? ''),
    'the off-track feature shows the work flagged beneath it, and why',
  );
  check(
    (await rows(page).count()) === 3 &&
      (await page.locator('.demo-stage .demo-plan__feature-why').count()) === 1,
    'the other features stay listed, quieted to their names',
  );
  check(await inside(page), 'and it all still fits the stage');
  await shot(page, '03-open');
  await next(page);
  await next(page);
  await page.waitForFunction(
    () => document.querySelectorAll('.demo-stage .demo-plan__flagged-item').length === 2,
  );
  check(
    /Flagged work, 3 of 3/.test((await open.textContent()) ?? '') &&
      /TICKET-10/.test((await open.textContent()) ?? ''),
    'flagged work that does not fit continues on the next beats',
  );
  await shot(page, '04-open-rest');
  await next(page);
  await opened(page, 'EPIC-2');
  check(
    (await page.locator('.demo-stage .demo-plan__flagged-item').count()) === 1,
    'moving on closes one feature and opens the next',
  );
  await next(page);
  await opened(page, 'EPIC-3');
  check(
    /Vendor contract not signed/.test((await open.textContent()) ?? '') &&
      /The plan works out to on track/.test((await open.textContent()) ?? ''),
    "a feature its champion flagged opens with their note and the plan's own view",
  );
  check(await inside(page), 'within the stage');
  await shot(page, '05-open-stated');

  console.log('\n=== Every champion in turn ===');
  await field(page, 'Championed by').selectOption({
    label: 'Each champion in turn - a list for each',
  });
  await field(page, 'Step through').selectOption({ label: 'Nothing - only the list' });
  // Ada has seven (two pages), Ben two, and four have no champion.
  await page.waitForFunction(() =>
    /\/ 4$/.test(document.querySelector('.demos-preview__count')?.textContent ?? ''),
  );
  while (!/^\s*1 \//.test(await count(page))) await page.click('[aria-label="Previous beat"]');
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    const title = ((await page.textContent('.demo-stage .demo-plan__title')) ?? '').trim();
    const detail = ((await page.textContent('.demo-stage .demo-plan__detail')) ?? '').trim();
    seen.push(
      `${title}${/Page/.test(detail) ? ` ${detail.replace(/.*Page /, 'p')}` : ''}: ${await rows(page).count()}`,
    );
    if (i === 1) check(await inside(page), "a champion's list fits the stage");
    if (i === 0) await shot(page, '06-champion');
    if (i < 3) {
      const before = await count(page);
      await next(page);
      await page.waitForFunction(
        (was) => document.querySelector('.demos-preview__count')?.textContent !== was,
        before,
      );
    }
  }
  check(
    seen.join(' | ') ===
      'Features championed by Ada p1 of 2: 3 | Features championed by Ada p2 of 2: 4 | Features championed by Ben: 2 | Features without a champion: 4',
    `each champion has a list of their own, on as many beats as it takes (${seen.join(' | ')})`,
  );
} finally {
  await browser.close();
  servers.stop();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll feature status stage checks passed.');
