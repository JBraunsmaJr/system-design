/**
 * Sprint planning from the backlog, and deprioritized work, in a browser.
 *
 * What the Node suites cannot prove: that the backlog can be read for a
 * sprint and work added from it, that deprioritizing a ticket marks what
 * depends on it on the board, that the marked work can be moved off a
 * sprint in one go or kept in scope, and that the Retro tab then shows it.
 *
 * Run with: npx tsx scripts/verify-sprint-planning-browser.ts
 */
import { chromium, type Page } from 'playwright';
import { startDevServers } from './lib/devServers';
import { toDiagramFile } from '../src/domain/canvas/serialization';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
  SECURITY_ITEM_TYPE,
} from '../src/domain/requirements/requirementsRegistry';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok: ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

/** A day near today, as the plan writes dates. */
function day(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Three sprints, the first begun three days ago. In the backlog: an urgent
// fix, work under a high-priority epic, work that unblocks a planned ticket,
// work waiting on something unplanned, and work under a deprioritized epic.
// With `isFull`, no room is left in the first, and security work waits too.
function buildDocument(isFull = false) {
  const ticket = (n: number, title: string, extra: Record<string, unknown> = {}) => ({
    id: `TICKET-${n}`,
    typeId: 'ticket',
    title,
    body: '',
    points: 2,
    ...extra,
  });
  const rel = (typeId: string, from: string, to: string) => ({
    id: `${typeId}-${from}-${to}`,
    typeId,
    fromItemId: from,
    toItemId: to,
  });
  const items = [
    { id: 'EPIC-1', typeId: 'epic', title: 'Checkout', body: '', workPriorityId: 'high' },
    { id: 'EPIC-2', typeId: 'epic', title: 'Reporting', body: '' },
    {
      id: 'EPIC-3',
      typeId: 'epic',
      title: 'Loyalty points',
      body: '',
      scope: 'deprioritized',
      scopeNote: 'Not this quarter',
    },
    ticket(1, 'Fix the payment timeout', { workPriorityId: 'critical' }),
    ticket(2, 'Card form'),
    ticket(3, 'Publish the price feed'),
    ticket(4, 'Show live prices', { sprintId: 'sp-2' }),
    ticket(5, 'Export to the warehouse'),
    ticket(6, 'Warehouse credentials'),
    ticket(7, 'Report builder', { sprintId: 'sp-1', status: 'in-progress' }),
    ticket(8, 'Report filters', { sprintId: 'sp-1' }),
    ticket(9, 'Report sharing'),
    ticket(10, 'Scheduled reports', { sprintId: 'sp-1' }),
    ticket(11, 'Earn points at checkout'),
    ticket(12, 'Tidy the changelog so that every entry says who it is for and what changed'),
    ...(isFull
      ? [
          ticket(13, 'Everything else', { sprintId: 'sp-1', points: 40 }),
          ticket(14, 'Update curl', { typeId: 'security', workPriorityId: 'high' }),
          ticket(15, 'Update openssl', { typeId: 'security', workPriorityId: 'critical' }),
        ]
      : []),
  ];
  return toDiagramFile(
    'Sprint planning check',
    [],
    [],
    [],
    {
      itemTypes: isFull ? [...BUILT_IN_ITEM_TYPES, SECURITY_ITEM_TYPE] : BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      categories: [],
      items,
      relationships: [
        rel('parent-of', 'EPIC-1', 'TICKET-2'),
        rel('blocks', 'TICKET-3', 'TICKET-4'),
        rel('depends-on', 'TICKET-5', 'TICKET-6'),
        rel('parent-of', 'EPIC-2', 'TICKET-7'),
        rel('parent-of', 'EPIC-2', 'TICKET-8'),
        rel('parent-of', 'EPIC-2', 'TICKET-9'),
        rel('depends-on', 'TICKET-10', 'TICKET-7'),
        rel('parent-of', 'EPIC-3', 'TICKET-11'),
      ],
    } as never,
    [
      {
        id: 'pi-1',
        name: 'PI 1',
        startDate: day(-3),
        sprints: [1, 2, 3].map((n) => ({ id: `sp-${n}`, name: `Sprint ${n}`, durationDays: 14 })),
        reservations: [],
      },
    ] as never,
    {
      members: [1, 2].map((m) => ({ id: `m-${m}`, name: `Member ${m}`, ptoSpans: [] })),
      settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
    } as never,
    [] as never,
  );
}

const BACKLOG = '.backlog-panel';
const idsIn = (page: Page, selector: string) =>
  page.$$eval(`${selector} .pi-board-item__id`, (ids) =>
    ids.map((id) => id.textContent?.trim() ?? ''),
  );
const column = (page: Page, name: string) =>
  page.locator('.pi-board-column', {
    has: page.locator(`.pi-board-column__name:text-is("${name}")`),
  });
const idsInSprint = async (page: Page, name: string) =>
  (await column(page, name).locator('.pi-board-item__id').allTextContents()).map((id) => id.trim());
const shot = async (page: Page, name: string) => {
  const out = process.env.PLANNING_OUT;
  if (!out) return;
  // Past any dialog's fade-in.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
};

/** Opens a card's detail, chooses a scope from its menu, and closes it. */
async function setScope(page: Page, card: ReturnType<Page['locator']>, option: string) {
  await card.click();
  await page.waitForSelector('.requirement-detail-modal');
  check(
    (await page.locator('.requirement-detail-modal__header .status-picker__trigger').count()) ===
      0 &&
      (await page
        .locator('.requirement-detail-modal__pickers .status-picker__trigger[aria-label^="Scope"]')
        .count()) === 1,
    'the ticket dialog keeps its fields beneath the title, not in its header',
  );
  await shot(page, 'ticket-modal');
  await page.click('.requirement-detail-modal .status-picker__trigger[aria-label^="Scope"]');
  await page.click(`.status-picker__option:text-is("${option}")`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.requirement-detail-modal', { state: 'detached' });
}

const servers = await startDevServers();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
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
  await page.click('button:has-text("Plan")');
  await page.waitForSelector('.pi-board-column');

  console.log('\n=== The backlog as it is ===');
  check(
    (await idsIn(page, BACKLOG)).join() ===
      'TICKET-1,TICKET-2,TICKET-3,TICKET-5,TICKET-6,TICKET-9,TICKET-11,TICKET-12',
    'the backlog starts in its own order',
  );
  check(
    (await page.locator(`${BACKLOG} .pi-board-item.is-deprioritized`).count()) === 1 &&
      (
        (await page
          .locator(`${BACKLOG} .pi-board-item.is-deprioritized .pi-board-item__id`)
          .textContent()) ?? ''
      ).trim() === 'TICKET-11',
    'a ticket under a deprioritized epic is marked as deprioritized',
  );

  console.log('\n=== Adding from a sprint ===');
  await column(page, 'Sprint 3').locator('.sprint-quick-add__trigger').click();
  await page.waitForSelector('.sprint-quick-add__dropdown');
  const long = page.locator('.sprint-quick-add__option', { hasText: 'TICKET-12' });
  const shown = await long.locator('.sprint-quick-add__option-title').evaluate((title) => ({
    whole: title.scrollHeight <= title.clientHeight + 1,
    lines: Math.round(title.clientHeight / parseFloat(getComputedStyle(title).lineHeight)),
  }));
  check(
    shown.whole && shown.lines > 1,
    `a long title is shown whole, on more than one line (${shown.lines})`,
  );
  check(
    ((await long.getAttribute('title')) ?? '').endsWith('what changed'),
    'and hovering gives all of it whatever its length',
  );
  await shot(page, 'quick-add');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.sprint-quick-add__dropdown', { state: 'detached' });

  console.log('\n=== Next up for a sprint ===');
  await page.click(`${BACKLOG} .backlog-panel__plan-start`);
  await page.waitForSelector(`${BACKLOG} [data-group="ready"]`);
  check(
    /Best candidates for Sprint 1 first/.test(
      (await page.textContent(`${BACKLOG} .backlog-panel__hint`)) ?? '',
    ),
    'planning starts on the sprint in progress',
  );
  check(
    /room for \d+ more pts/.test((await page.textContent(`${BACKLOG} .backlog-panel__hint`)) ?? ''),
    'and says how much room the sprint has',
  );
  const ready = await idsIn(page, `${BACKLOG} [data-group="ready"]`);
  check(
    ready.join() === 'TICKET-1,TICKET-2,TICKET-3,TICKET-9,TICKET-6,TICKET-12',
    `the best candidates come first (${ready.join()})`,
  );
  const reasonsOf = async (id: string) =>
    (
      await page
        .locator(`${BACKLOG} .pi-board-item`, {
          has: page.locator(`.pi-board-item__id:text-is("${id}")`),
        })
        .locator('.backlog-panel__reason')
        .allTextContents()
    ).join();
  check(
    (await reasonsOf('TICKET-1')) === 'Critical' &&
      (await reasonsOf('TICKET-2')) === 'High' &&
      (await reasonsOf('TICKET-3')) === 'Unblocks 1' &&
      (await reasonsOf('TICKET-9')) === 'Continues EPIC-2' &&
      (await reasonsOf('TICKET-6')) === 'Unblocks 1',
    'each says why: its priority, its epic, or what it unblocks',
  );
  check(
    (await idsIn(page, `${BACKLOG} [data-group="waiting"]`)).join() === 'TICKET-5' &&
      (await reasonsOf('TICKET-5')) === 'Waits on TICKET-6',
    'work that cannot start yet is listed apart, with what it waits on',
  );
  check(
    (await idsIn(page, `${BACKLOG} [data-group="deprioritized"]`)).join() === 'TICKET-11',
    'and deprioritized work is not offered',
  );
  await shot(page, 'next-up');

  await page.click(`${BACKLOG} [aria-label="Add TICKET-1 to Sprint 1"]`);
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('.backlog-panel .pi-board-item__id')].some(
        (id) => id.textContent?.trim() === 'TICKET-1',
      ),
  );
  check(
    (await idsInSprint(page, 'Sprint 1')).includes('TICKET-1'),
    'Add puts a candidate into the sprint',
  );

  console.log('\n=== Planning another sprint ===');
  await page.click(`${BACKLOG} .status-picker__trigger[aria-label^="Plan for"]`);
  await page.click('.status-picker__option:text-is("Sprint 2")');
  await page.waitForFunction(() =>
    /Sprint 2 first/.test(document.querySelector('.backlog-panel__hint')?.textContent ?? ''),
  );
  check(true, 'another sprint can be chosen');
  await page.click(`${BACKLOG} .status-picker__trigger[aria-label^="Plan for"]`);
  await page.click('.status-picker__option:text-is("Sprint 1")');
  await page.waitForFunction(() =>
    /Sprint 1 first/.test(document.querySelector('.backlog-panel__hint')?.textContent ?? ''),
  );

  console.log('\n=== What to work on next ===');
  const NEXT = '.next-work';
  const nextIds = (section: string) =>
    page.$$eval(`.next-work [data-section="${section}"] .pi-board-item__id`, (ids) =>
      ids.map((id) => id.textContent?.trim() ?? ''),
    );
  await page.click('.timeline-view__next');
  await page.waitForSelector(`${NEXT} [data-section="ready"]`);
  check(
    (await nextIds('ready')).join() === 'TICKET-1,TICKET-8',
    `unstarted work in the sprint comes first, most urgent first (${(await nextIds('ready')).join()})`,
  );
  check(
    (await nextIds('blocked')).join() === 'TICKET-10' &&
      /Waits on TICKET-7/.test((await page.textContent(`${NEXT} [data-section="blocked"]`)) ?? ''),
    'work in the sprint that waits on something says on what',
  );
  check(
    (await nextIds('pull-in')).join() === 'TICKET-2,TICKET-3,TICKET-9,TICKET-6,TICKET-12',
    `then what the backlog offers that fits (${(await nextIds('pull-in')).join()})`,
  );
  check(
    /Sprint 1 has room for \d+ pts more/.test(
      (await page.textContent(`${NEXT} .next-work__summary`)) ?? '',
    ),
    'with the room the sprint has left',
  );
  await page.click(`${NEXT} [aria-label="Add TICKET-12 to Sprint 1"]`);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.next-work [data-section="ready"] .pi-board-item__id')].some(
      (id) => id.textContent?.trim() === 'TICKET-12',
    ),
  );
  check(true, 'Add pulls backlog work into the sprint, where it is ready to start');

  await page.click(`${NEXT} .status-picker__trigger[aria-label^="For"]`);
  await page.click('.status-picker__option:text-is("Member 1")');
  await page.waitForSelector(`${NEXT} [aria-label="Start TICKET-1"]`);
  check(
    /Member 1 has room for \d+ pts/.test(
      (await page.textContent(`${NEXT} .next-work__summary`)) ?? '',
    ),
    'for one person it says how much room they have',
  );
  await shot(page, 'whats-next');
  await page.click(`${NEXT} [aria-label="Start TICKET-1"]`);
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('.next-work [data-section="ready"] .pi-board-item__id')].some(
        (id) => id.textContent?.trim() === 'TICKET-1',
      ),
  );
  check(
    /1 item is already under way for Member 1/.test(
      (await page.textContent(`${NEXT} .next-work__summary`)) ?? '',
    ),
    'Start assigns the work to them and moves it under way',
  );
  await page.keyboard.press('Escape');
  await page.waitForSelector(NEXT, { state: 'detached' });

  console.log('\n=== Keeping work in scope ===');
  await setScope(
    page,
    page.locator(`${BACKLOG} .pi-board-item`, {
      has: page.locator('.pi-board-item__id:text-is("TICKET-11")'),
    }),
    'Keep in scope',
  );
  await page.waitForFunction(
    () => document.querySelector('.backlog-panel [data-group="deprioritized"]') === null,
  );
  check(
    (await idsIn(page, `${BACKLOG} [data-group="ready"]`)).includes('TICKET-11'),
    'a ticket kept in scope is offered again, whatever its epic says',
  );

  console.log('\n=== Deprioritizing work that is in a sprint ===');
  const first = column(page, 'Sprint 1');
  await setScope(
    page,
    first.locator('.pi-board-item', {
      has: page.locator('.pi-board-item__id:text-is("TICKET-7")'),
    }),
    'Deprioritized',
  );
  await first.locator('.pi-board-column__set-aside').waitFor();
  check(
    /2 deprioritized/.test(
      (await first.locator('.pi-board-column__set-aside').textContent()) ?? '',
    ) &&
      (await idsIn(page, '.pi-board-column >> nth=0 >> .pi-board-item.is-deprioritized')).join() ===
        'TICKET-7,TICKET-10',
    'the sprint says how much of its work is deprioritized: the ticket, and the one that depends on it',
  );
  await shot(page, 'deprioritized');
  await first.locator('.pi-board-column__set-aside button').click();
  await first.locator('.pi-board-column__set-aside').waitFor({ state: 'detached' });
  const left = await idsInSprint(page, 'Sprint 1');
  check(
    !left.includes('TICKET-7') && !left.includes('TICKET-10') && left.includes('TICKET-8'),
    'Move to backlog takes the deprioritized work off the sprint, and leaves the rest',
  );
  check(
    (await idsIn(page, `${BACKLOG} [data-group="deprioritized"]`)).join() === 'TICKET-7,TICKET-10',
    'where it is listed as deprioritized, not as a candidate',
  );

  console.log('\n=== In the retrospective ===');
  await page.click('.timeline-view__tabs button:has-text("Retro"), button:text-is("Retro")');
  await page.waitForSelector('.retro [data-section="deprioritized"]');
  const section = (await page.textContent('.retro [data-section="deprioritized"]')) ?? '';
  check(
    /TICKET-7/.test(section) &&
      /TICKET-10/.test(section) &&
      /Deprioritized with TICKET-7/.test(section),
    'the retrospective lists what was deprioritized, and what it followed from',
  );
  check(/Deprioritized/.test((await page.textContent('.retro-tiles')) ?? ''), 'and counts it');
  await shot(page, 'retro');

  console.log('\n=== A full sprint, and critical security work ===');
  const full = await (
    await browser.newContext({ viewport: { width: 1500, height: 950 } })
  ).newPage();
  await full.goto(`${servers.appUrl}/system-design/`);
  await full.waitForSelector('button[title="Requirements"]');
  await full.setInputFiles('input[type="file"][accept^="application/json"]', {
    name: 'full.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildDocument(true))),
  });
  await full.click('button:has-text("Plan")');
  await full.waitForSelector('.pi-board-column');
  await full.click('.timeline-view__next');
  const offered = `${NEXT} [data-section="pull-in"]`;
  await full.waitForSelector(offered);
  check(
    (await idsIn(full, offered)).join() === 'TICKET-15' &&
      /No room left/.test((await full.textContent(offered)) ?? '') &&
      /Sprint 1 is full/.test((await full.textContent(`${NEXT} .next-work__summary`)) ?? ''),
    `it is offered all the same, and said to have no room (${(await idsIn(full, offered)).join()})`,
  );
  await shot(full, 'whats-next-full');
  await full.click(`${NEXT} [aria-label="Add TICKET-15 to Sprint 1"]`);
  await full.waitForSelector(`${offered} [data-item-id="TICKET-15"]`, { state: 'detached' });
  check(
    (await idsIn(full, `${NEXT} [data-section="ready"]`))[0] === 'TICKET-15',
    'and once added is the first thing to start',
  );
} finally {
  await browser.close();
  servers.stop();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll sprint planning browser checks passed.');
