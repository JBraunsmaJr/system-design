/**
 * Feature champions and Plan > Features, in a browser.
 *
 * What the Node suites cannot prove: that the Features section lists each
 * epic with its status and the reasons for it, that champions are chosen
 * there and on the epic, that the team's limit is kept, that an item beneath
 * a championed epic shows whose it is, that a champion can state a status
 * with a note, that Requirements can be narrowed to a champion's features,
 * and that a demo can show all of it on stage.
 *
 * Run with: npx tsx scripts/verify-features-browser.ts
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

// Three two-week sprints: the first ended a week ago, the second is under
// way, the third is to come.
function buildDocument() {
  const items = [
    {
      id: 'EPIC-1',
      typeId: 'epic',
      title: 'Single sign-on',
      body: '',
      championIds: ['m-1', 'm-2'],
    },
    { id: 'EPIC-2', typeId: 'epic', title: 'Audit log export', body: '', championIds: ['m-2'] },
    { id: 'EPIC-3', typeId: 'epic', title: 'Billing migration', body: '', championIds: ['m-1'] },
    { id: 'EPIC-4', typeId: 'epic', title: 'Search relevance', body: '' },
    {
      id: 'TICKET-1',
      typeId: 'ticket',
      title: 'Token refresh',
      body: '',
      sprintId: 's1',
      status: 'in-progress',
    },
    // Far more than anyone has days left for.
    {
      id: 'TICKET-2',
      typeId: 'ticket',
      title: 'Export job',
      body: '',
      sprintId: 's2',
      assigneeId: 'm-2',
      points: 40,
    },
    { id: 'TICKET-3', typeId: 'ticket', title: 'Dry run', body: '', sprintId: 's3', points: 3 },
    {
      id: 'TICKET-4',
      typeId: 'ticket',
      title: 'Schema',
      body: '',
      sprintId: 's1',
      status: 'done',
      points: 2,
    },
    { id: 'TICKET-5', typeId: 'ticket', title: 'Ranking', body: '', sprintId: 's3' },
  ];
  const parents: [string, string][] = [
    ['EPIC-1', 'TICKET-1'],
    ['EPIC-2', 'TICKET-2'],
    ['EPIC-3', 'TICKET-3'],
    ['EPIC-3', 'TICKET-4'],
    ['EPIC-4', 'TICKET-5'],
  ];
  return toDiagramFile(
    'Features check',
    [],
    [],
    [],
    {
      itemTypes: BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      categories: [],
      items,
      relationships: parents.map(([from, to], i) => ({
        id: `rel-${i}`,
        typeId: 'parent-of',
        fromItemId: from,
        toItemId: to,
      })),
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
      members: ['Ada', 'Ben', 'Cy', 'Dee'].map((name, i) => ({
        id: `m-${i + 1}`,
        name,
        ptoSpans: [],
      })),
      settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
    } as never,
    [
      {
        id: 'ms-1',
        type: 'release',
        name: 'Pilot',
        scheduledAt: day(30),
        relatedItemIds: ['EPIC-3'],
      },
    ] as never,
    undefined,
    {
      demos: [
        {
          id: 'demo-1',
          title: 'Stakeholder review',
          createdAt: '2026-01-01T00:00:00.000Z',
          segments: [{ id: 'f', kind: 'plan', title: '', view: 'features', stepping: 'row' }],
        },
      ],
      media: {},
      feedback: [],
    } as never,
  );
}

const row = (page: Page, id: string) =>
  page.locator(`.feature-row:has(.feature-row__id:text-is("${id}"))`);
const statusOf = async (page: Page, id: string) =>
  ((await row(page, id).locator('.feature-status').textContent()) ?? '').trim();
const ids = (page: Page, scope = '.features') =>
  page.locator(`${scope} .feature-row__id`).allTextContents();
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: join(OUT, `features-${name}.png`) });
};

const servers = await startDevServers({ vitePort: 5240, signalingPort: 14526, quiet: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (error) => {
    failures++;
    console.error('  FAIL: page error:', error.message);
  });
  await page.goto(`${servers.appUrl}/system-design/`);
  await page.waitForSelector('button[title="Requirements"]');
  await page.setInputFiles('input[type="file"][accept^="application/json"]', {
    name: 'fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildDocument())),
  });

  console.log('\n=== Plan > Features ===');
  await page.click('button[title^="Plan"]');
  await page.click('.plan-nav__item:has-text("Features")');
  await page.waitForSelector('.feature-row');
  check(
    (await ids(page)).join() === 'EPIC-1,EPIC-2,EPIC-3,EPIC-4',
    `every top-level epic is a feature, the worst first (${(await ids(page)).join()})`,
  );
  check(
    (await statusOf(page, 'EPIC-1')) === 'Off track' &&
      /TICKET-1 was not finished in Sprint 1/.test((await row(page, 'EPIC-1').textContent()) ?? ''),
    'work left over from a sprint that ended is off track, and says so',
  );
  check(
    (await statusOf(page, 'EPIC-2')) === 'At risk' &&
      /TICKET-2 \(40 pts\) has not started, and Ben has \d+(\.\d)? working days? left in Sprint 2/.test(
        (await row(page, 'EPIC-2').textContent()) ?? '',
      ),
    'unstarted work that no longer fits in the sprint is at risk, and says why',
  );
  check(
    (await statusOf(page, 'EPIC-3')) === 'On track' &&
      (await row(page, 'EPIC-3').locator('.feature-row__reason').count()) === 0 &&
      /1 of 2 items done/.test((await row(page, 'EPIC-3').textContent()) ?? '') &&
      /Pilot/.test((await row(page, 'EPIC-3').locator('.feature-row__marker').textContent()) ?? ''),
    'a feature on track shows its progress and the next marker it is due for',
  );
  check(
    (
      await page.locator('.features__group-title ~ .feature-row .feature-row__id').allTextContents()
    ).join() === 'EPIC-4' &&
      /Without a champion/.test((await page.textContent('.features__group-title')) ?? '') &&
      (await row(page, 'EPIC-4').locator('.feature-row__reason').count()) === 0,
    'an epic nobody champions is listed apart, with no warning for it',
  );
  check(
    /1 off track/.test((await page.textContent('.features__summary')) ?? '') &&
      /1 at risk/.test((await page.textContent('.features__summary')) ?? '') &&
      /2 on track/.test((await page.textContent('.features__summary')) ?? ''),
    'the statuses are counted at the top',
  );
  check(
    (await row(page, 'EPIC-1').locator('.champion-avatars__avatar').count()) === 2,
    'each feature shows its champions',
  );
  await shot(page, '01-all');

  console.log('\n=== Whose ===');
  const whose = page.locator('.features__filter select');
  await whose.selectOption({ label: 'Ada' });
  check(
    (await ids(page)).join() === 'EPIC-1,EPIC-3',
    `choosing a champion shows their features (${(await ids(page)).join()})`,
  );
  check(
    /1 off track/.test((await page.textContent('.features__summary')) ?? '') &&
      /0 at risk/.test((await page.textContent('.features__summary')) ?? ''),
    'and counts only those',
  );
  await whose.selectOption({ label: 'Nobody' });
  check((await ids(page)).join() === 'EPIC-4', 'or the ones nobody champions');
  await whose.selectOption({ label: 'Anyone' });

  console.log('\n=== Stating a status ===');
  const summary = async () => (await page.textContent('.features__summary')) ?? '';
  const option = (label: string) =>
    page.locator(`.feature-status-menu .member-picker__option:has-text("${label}")`);
  await row(page, 'EPIC-1').locator('.feature-status--button').click();
  check(
    /From the plan: off track/.test((await option('Calculated').textContent()) ?? '') &&
      (await option('Calculated').getAttribute('aria-checked')) === 'true',
    'the status opens a menu that says what the plan works out to',
  );
  await option('On track').click();
  await page.fill('.feature-status-menu textarea', 'Carry-over agreed with product');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.feature-row__stated-note');
  const statedRow = (await row(page, 'EPIC-1').textContent()) ?? '';
  check(
    (await statusOf(page, 'EPIC-1')) === 'On track' &&
      /Set by hand/.test(statedRow) &&
      /Carry-over agreed with product/.test(statedRow),
    'a champion can state the status, with a note saying why',
  );
  check(
    /The plan works out to off track/.test(statedRow) &&
      /TICKET-1 was not finished in Sprint 1/.test(statedRow),
    'and what the plan works out to, with its reasons, stays beside it',
  );
  check(
    /0 off track/.test(await summary()) && /3 on track/.test(await summary()),
    'the counts follow what was stated',
  );
  await shot(page, '03-stated');
  await row(page, 'EPIC-1').locator('.feature-status--button').click();
  await option('Calculated').click();
  await page.waitForFunction(() => !document.querySelector('.feature-row__stated'));
  check(
    (await statusOf(page, 'EPIC-1')) === 'Off track' && /1 off track/.test(await summary()),
    'choosing Calculated goes back to what the plan works out to',
  );
  // Left stated, for the demo further down.
  await row(page, 'EPIC-3').locator('.feature-status--button').click();
  await option('At risk').click();
  await page.fill('.feature-status-menu textarea', 'Vendor contract not signed');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.feature-row__stated-note');
  check(
    (await statusOf(page, 'EPIC-3')) === 'At risk',
    'a feature can be said to be worse off than the plan shows',
  );

  console.log('\n=== Choosing champions ===');
  await row(page, 'EPIC-4').locator('.champion-picker button').click();
  await page.click('.member-picker__menu .member-picker__option:has-text("Cy")');
  await page.waitForFunction(() => !document.querySelector('.features__group-title'), null, {
    timeout: 5000,
  });
  check(
    (await row(page, 'EPIC-4').locator('.champion-avatars__avatar').count()) === 1,
    'a champion chosen in the list is kept, and the feature is no longer without one',
  );
  await page.click('.member-picker__menu .member-picker__option:has-text("Ada")');
  await page.click('.member-picker__menu .member-picker__option:has-text("Ben")');
  check(
    /3 of 3/.test((await page.textContent('.champion-picker__count')) ?? '') &&
      (await page
        .locator('.member-picker__menu .member-picker__option:has-text("Dee")')
        .isDisabled()),
    'at three, the team default, nobody else can be added',
  );
  await page.click('.member-picker__menu .member-picker__option:has-text("Ben")');
  check(
    !(await page
      .locator('.member-picker__menu .member-picker__option:has-text("Dee")')
      .isDisabled()),
    'until one is taken off',
  );
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 850);

  console.log("\n=== The team's limit ===");
  await page.click('.plan-nav__item:has-text("Team")');
  await page.click('.team-view__tab:has-text("Settings")');
  const limit = page.locator('#team-max-champions');
  check((await limit.inputValue()) === '3', 'the limit is in the team settings, three by default');
  await limit.fill('1');
  await page.click('.plan-nav__item:has-text("Features")');
  await page.waitForSelector('.feature-row');
  check(
    (await row(page, 'EPIC-1').locator('.champion-avatars__avatar').count()) === 2,
    'lowering it removes nobody who already is a champion',
  );
  await row(page, 'EPIC-3').locator('.champion-picker button').click();
  check(
    /1 of 1/.test((await page.textContent('.champion-picker__count')) ?? '') &&
      (await page
        .locator('.member-picker__menu .member-picker__option:has-text("Ben")')
        .isDisabled()),
    'and stops another being added',
  );
  await page.mouse.click(700, 850);

  console.log('\n=== On the items ===');
  await row(page, 'EPIC-3').locator('.feature-row__title').click();
  await page.waitForSelector('.requirements-view');
  await page.waitForSelector('.requirements-view .champion-picker');
  check(true, "a feature's name opens the epic in Requirements, with its champions to choose");
  await shot(page, '02-requirements');
  // TICKET-3 is beneath EPIC-3, which Ada champions.
  await page.locator('.requirements-view').getByText('TICKET-3', { exact: true }).first().click();
  await page.waitForSelector('.requirements-view .champion-inherited');
  check(
    /Championed by Ada, through EPIC-3/.test(
      (await page.getAttribute('.requirements-view .champion-inherited', 'title')) ?? '',
    ),
    'and a ticket beneath it shows whose feature it is, without being given a champion',
  );

  console.log('\n=== Requirements, by champion ===');
  await page.click('button[title^="Filter by"]');
  const championMenu = page.locator('.filter-menu:has(.filter-menu__label:text-is("Champion:"))');
  await championMenu.locator('.filter-menu__trigger').click();
  await page.click('.filter-menu__option:has-text("Cy")');
  await page.waitForSelector('.requirements-filter-bar__count');
  // Cy champions EPIC-4, which has TICKET-5 beneath it.
  check(
    /2 of 9/.test((await page.textContent('.requirements-filter-bar__count')) ?? ''),
    `filtering by champion leaves their epics and what is beneath them (${await page.textContent('.requirements-filter-bar__count')})`,
  );
  const listed = (await page.textContent('.requirements-view')) ?? '';
  check(
    /EPIC-4/.test(listed) && /TICKET-5/.test(listed) && !/TICKET-2/.test(listed),
    "and nothing of anyone else's",
  );
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 850);
  await shot(page, '04-requirements-filter');

  console.log('\n=== In a demo ===');
  await page.click('button[title^="Demos"]');
  await page.waitForSelector('.demo-stage .demo-plan--features');
  const stage = async () => (await page.textContent('.demo-stage')) ?? '';
  check(
    (await page.locator('.demo-stage .demo-plan__feature-row').count()) === 4 &&
      /Feature status/.test(await stage()),
    'a plan segment can show where every feature stands',
  );
  check(
    /\d+ items?: Left over from Sprint 1/.test(await stage()) &&
      /Vendor contract not signed/.test(await stage()),
    "each with a line saying why: what the plan flags, or its champion's note",
  );
  const inside = () =>
    page.evaluate(() => {
      const box = document.querySelector('.demo-stage')!.getBoundingClientRect();
      const parts = document.querySelectorAll(
        '.demo-stage .demo-plan__feature-row, .demo-stage .demo-plan__feature, .demo-stage .demo-plan__line, .demo-stage .demo-plan__stat',
      );
      for (const part of parts) {
        const b = part.getBoundingClientRect();
        if (b.left < box.left - 1 || b.right > box.right + 1) return false;
        if (b.top < box.top - 1 || b.bottom > box.bottom + 1) return false;
      }
      return parts.length > 0;
    });
  check(await inside(), 'all of it within the stage');
  await shot(page, '05-demo-list');
  await page.click('[aria-label="Next beat"]');
  await page.waitForSelector('.demo-stage .demo-plan__feature');
  check(
    /\/ 5$/.test((await page.textContent('.demos-preview__count')) ?? '') &&
      /Championed by/.test(await stage()) &&
      /Left over from Sprint 1/.test(
        (await page.locator('.demo-stage .demo-plan__flagged-item').first().textContent()) ?? '',
      ),
    'stepping gives each feature a beat of its own, with its champions and the work flagged beneath it',
  );
  check(await inside(), 'which fits the stage too');
  await shot(page, '06-demo-feature');
  await page
    .locator('.demo-editor .demo-field:has(.demo-field__label:text-is("Championed by")) select')
    .selectOption({ label: 'Cy' });
  await page.waitForFunction(() =>
    /Features championed by Cy/.test(document.querySelector('.demo-stage')?.textContent ?? ''),
  );
  check(
    /Features championed by Cy/.test(await stage()) && /EPIC-4/.test(await stage()),
    "or only one champion's features",
  );
} finally {
  await browser.close();
  servers.stop();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll feature browser checks passed.');
