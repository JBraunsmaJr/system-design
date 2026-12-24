/**
 * Plan segments of a demo, in a browser.
 *
 * What the Node suites cannot prove: that a Gantt chart drawn from the plan
 * fits the stage whatever it holds, that the editor's choices change what
 * is on stage, that a sprint stepped to is picked out, and that the plan is
 * what is presented.
 *
 * Run with: npx tsx scripts/verify-demo-plan-browser.ts
 */
import { chromium, type Page } from 'playwright';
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

// ---------------------------------------------------------------------------
// A plan with two PIs of six sprints, six epics, markers and objectives
// ---------------------------------------------------------------------------
function buildDocument(withHistory = false) {
  const items: Record<string, unknown>[] = [];
  const relationships: Record<string, unknown>[] = [];
  const sprintIds: string[] = [];
  const pis = [1, 2].map((p) => ({
    id: `pi-${p}`,
    name: `PI 2026.${p}`,
    startDate: p === 1 ? '2026-01-05' : '2026-03-30',
    goal: p === 1 ? 'Ship single sign-on to the first three customers.' : '',
    sprints: [1, 2, 3, 4, 5, 6].map((s) => {
      sprintIds.push(`sp-${p}-${s}`);
      return {
        id: `sp-${p}-${s}`,
        name: `Sprint ${p}.${s}`,
        durationDays: 14,
        ...(s === 2 ? { goal: 'Token refresh works end to end.' } : {}),
      };
    }),
    reservations: [],
  }));
  const titles = [
    'Single sign-on',
    'Audit log export',
    'Billing migration',
    'Mobile offline mode',
    'Search relevance',
    'An epic whose name is long enough that it cannot possibly fit in the label column',
  ];
  let n = 0;
  titles.forEach((title, e) => {
    items.push({ id: `EPIC-${e + 1}`, typeId: 'epic', title, body: '' });
    for (let t = 0; t < 6; t++) {
      n++;
      items.push({
        id: `TICKET-${n}`,
        typeId: 'ticket',
        title: `${title} part ${t + 1}`,
        body: '',
        points: (n % 5) + 1,
        status: e * 2 + t < 5 ? 'done' : e * 2 + t < 7 ? 'in-progress' : 'todo',
        ...(e === 3 && t > 3 ? {} : { sprintId: sprintIds[(e * 2 + t) % sprintIds.length] }),
      });
      relationships.push({
        id: `rel-${n}`,
        typeId: 'parent-of',
        fromItemId: `EPIC-${e + 1}`,
        toItemId: `TICKET-${n}`,
      });
    }
  });
  // What happened in Sprint 1.2 (January 19 to February 1), as the editor
  // records it: work added after the start, some of it for a stated
  // reason, one ticket taken out, and one sent back from review.
  if (withHistory) {
    const at = (day: number) => new Date(2026, 0, day, 10).toISOString();
    const lateTitles = [
      'Fix the token refresh race',
      'Unblock the audit export job',
      'A late request whose title is long enough that it needs a second line on the stage to be read',
      'Retry failed webhooks',
      'Patch the session cookie flags',
      'Document the rollback',
      'Raise the rate limit for the pilot',
      'Trim the nightly build',
      'Rework the consent screen',
    ];
    lateTitles.forEach((title, i) =>
      items.push({
        id: `LATE-${i + 1}`,
        typeId: 'ticket',
        title,
        body: '',
        points: (i % 3) + 1,
        sprintId: 'sp-1-2',
        status: i < 3 ? 'done' : i < 5 ? 'in-progress' : 'todo',
        history: [
          { id: 'a', at: at(12), field: 'created' },
          {
            id: 'b',
            at: at(21 + i),
            field: 'sprint',
            to: 'sp-1-2',
            ...(i < 4 ? { reason: i % 2 ? 'new-request' : 'bug' } : {}),
          },
          ...(i < 5
            ? [{ id: 'c', at: at(22 + i), field: 'status', from: 'todo', to: 'in-progress' }]
            : []),
          ...(i < 3
            ? [{ id: 'd', at: at(27 + i), field: 'status', from: 'in-progress', to: 'done' }]
            : []),
        ],
      }),
    );
    items.push({
      id: 'MOVED-1',
      typeId: 'ticket',
      title: 'Migrate the legacy invoices',
      body: '',
      points: 5,
      sprintId: 'sp-1-3',
      history: [
        { id: 'a', at: at(12), field: 'created' },
        { id: 'b', at: at(12), field: 'sprint', to: 'sp-1-2' },
        { id: 'c', at: at(26), field: 'sprint', from: 'sp-1-2', to: 'sp-1-3' },
      ],
    });
  }
  // Work that belongs to no epic.
  items.push({
    id: 'TICKET-90',
    typeId: 'ticket',
    title: 'Rotate the signing keys',
    body: '',
    sprintId: 'sp-1-3',
  });
  ['Three customers live on SSO', 'Audit exports under 30 seconds', 'Billing rehearsed'].forEach(
    (title, i) =>
      items.push({
        id: `OBJ-${i + 1}`,
        typeId: 'objective',
        title,
        body: '',
        objectivePiId: 'pi-1',
        objectiveCommitment: i === 2 ? 'stretch' : 'committed',
        businessValue: 8 - i,
      }),
  );
  return toDiagramFile(
    'Plan demo check',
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
      members: [1, 2, 3].map((m) => ({ id: `m-${m}`, name: `Member ${m}`, ptoSpans: [] })),
      settings: { defaultPointsPerDay: 1, excludeUsHolidays: true, extraDaysOff: [] },
    } as never,
    [
      // On the first day shown, and a release after the last sprint: the
      // ones a chart is likeliest to push off its edge or leave out.
      { id: 'ms-1', type: 'release', name: 'Kickoff release candidate', scheduledAt: '2026-01-05' },
      { id: 'ms-2', type: 'release', name: 'Customer pilot', scheduledAt: '2026-02-20' },
      { id: 'ms-3', type: 'release', name: 'General availability', scheduledAt: '2026-07-15' },
    ] as never,
    undefined,
    {
      demos: [
        {
          id: 'demo-1',
          title: 'Quarterly review',
          createdAt: '2026-01-01T00:00:00.000Z',
          segments: [{ id: 'gone', kind: 'plan', title: '', view: 'gantt', piId: 'pi-9' }],
        },
      ],
      media: {},
      feedback: [],
    } as never,
  );
}

const field = (page: Page, label: string) =>
  page.locator(`.demo-editor .demo-field:has(.demo-field__label:text-is("${label}")) select`);
const count = (page: Page, selector: string) => page.locator(`.demo-stage ${selector}`).count();
const caption = async (page: Page) =>
  (await page.textContent('.demos-preview__caption-title')) ?? '';

/** Whether everything drawn on the stage is inside it. */
const fits = (page: Page) =>
  page.evaluate(() => {
    const stage = document.querySelector('.demo-stage')!.getBoundingClientRect();
    const chart = document.querySelector('.demo-stage .demo-plan__chart');
    const parts = document.querySelectorAll(
      '.demo-stage .demo-plan__bar, .demo-stage .demo-plan__marker, .demo-stage .demo-plan__row, .demo-stage .demo-plan__line, .demo-stage .demo-plan__load, .demo-stage .demo-plan__tile, .demo-stage .demo-plan__time, .demo-stage .demo-plan__facts, .demo-stage .demo-plan__more',
    );
    for (const part of parts) {
      const box = part.getBoundingClientRect();
      if (box.left < stage.left - 1 || box.right > stage.right + 1) return false;
      if (box.top < stage.top - 1 || box.bottom > stage.bottom + 1) return false;
    }
    return parts.length > 0 && (!chart || chart.scrollHeight <= chart.clientHeight + 1);
  });

const servers = await startDevServers({ vitePort: 5237, signalingPort: 14523, quiet: true });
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
  await page.click('button[title^="Demos"]');
  await page.waitForSelector('.demos-segment');

  console.log('\n=== What no longer exists ===');
  check(
    /program increment no longer exists/.test((await page.textContent('.demo-stage')) ?? ''),
    'a chart of a deleted PI says so instead of drawing nothing',
  );

  console.log('\n=== The whole plan ===');
  await page.click('.demos-add button:has-text("Plan")');
  await page.waitForSelector('.demo-stage .demo-plan--gantt');
  check((await count(page, '.demo-plan__sprint')) === 12, 'a new plan segment charts every sprint');
  check(
    (await count(page, '.demo-plan__bar')) === 7,
    'with a row for each epic, and one for the ticket under no epic',
  );
  await field(page, 'Rows').selectOption('items');
  await page.waitForFunction(
    () => document.querySelectorAll('.demo-stage .demo-plan__bar').length === 16,
  );
  check(
    /and \d+ more items/.test((await page.textContent('.demo-stage')) ?? '') && (await fits(page)),
    'asked for work items, it charts tickets: as many as fit, the rest counted',
  );
  await field(page, 'Rows').selectOption('epics');
  await page.waitForFunction(
    () => document.querySelectorAll('.demo-stage .demo-plan__bar').length === 7,
  );
  check(
    (await count(page, '.demo-plan__marker')) === 3,
    'and every marker, the release after the last sprint included',
  );
  check(await fits(page), 'all of it inside the stage, markers on the first and last day included');
  check(
    (await page.locator('.demo-stage .demo-plan__sprint-name').first().textContent()) === '1.1',
    'twelve sprints are named without the word they share',
  );
  check((await caption(page)) === 'Whole plan', 'it is named for what it shows');

  console.log('\n=== One PI, a sprint at a time ===');
  await field(page, 'Of').selectOption('pi:pi-1');
  await page.waitForFunction(
    () => document.querySelectorAll('.demo-stage .demo-plan__sprint').length === 6,
  );
  check(true, 'choosing a PI charts its six sprints');
  check(
    (await page.locator('.demo-stage .demo-plan__sprint-name').first().textContent()) ===
      'Sprint 1.1',
    'whose names there is now room for',
  );
  await field(page, 'Step through').selectOption('sprint');
  await page.waitForFunction(() =>
    /\/ 8$/.test(document.querySelector('.demos-preview__count')?.textContent ?? ''),
  );
  check(true, 'stepping through sprints adds a beat for each');
  await page.click('[aria-label="Next beat"]');
  await page.click('[aria-label="Next beat"]');
  await page.waitForSelector('.demo-stage .demo-plan__column.is-lit');
  check((await caption(page)) === 'Sprint 1.2', 'a beat is named for its sprint');
  check(
    /Token refresh/.test((await page.textContent('.demos-preview__caption')) ?? ''),
    'and says the sprint goal',
  );
  check(
    (await count(page, '.demo-plan__row--item')) > 0 &&
      (await count(page, '.demo-plan__row--item')) < 7 &&
      (await count(page, '.demo-plan__row--item.is-dimmed')) === 0 &&
      (await count(page, '.demo-plan__sprint')) === 6,
    'and shows only the rows with work in it, on the same six sprints',
  );
  check(await fits(page), 'still inside the stage');

  console.log('\n=== One epic ===');
  // Back to one beat: a sprint's beat would show only that sprint's work.
  await field(page, 'Step through').selectOption('none');
  await field(page, 'Of').selectOption('epic:EPIC-4');
  await page.waitForFunction(() =>
    document.querySelector('.demo-stage .demo-plan__title')?.textContent?.startsWith('EPIC-4'),
  );
  check((await count(page, '.demo-plan__bar')) === 4, 'an epic is charted as its scheduled work');
  check(
    /2 items not in a sprint yet/.test((await page.textContent('.demo-stage')) ?? ''),
    'and what is not scheduled is counted',
  );

  console.log('\n=== Summaries ===');
  await field(page, 'Show').selectOption('pi');
  await page.waitForSelector('.demo-stage .demo-plan--summary');
  check(
    (await count(page, '.demo-plan__load')) === 6 && (await count(page, '.demo-plan__dot')) === 3,
    'a PI summary lists its objectives and each sprint against capacity',
  );
  check(
    /Ship single sign-on/.test((await page.textContent('.demo-stage')) ?? ''),
    'under the PI goal',
  );
  check(await fits(page), 'inside the stage');
  await field(page, 'Show').selectOption('sprint');
  await page.waitForFunction(() =>
    /items done/.test(document.querySelector('.demo-stage')?.textContent ?? ''),
  );
  await field(page, 'Sprint').selectOption('sp-1-2');
  await page.waitForFunction(() =>
    /Token refresh/.test(document.querySelector('.demo-stage')?.textContent ?? ''),
  );
  check(
    (await count(page, '.demo-plan__line')) > 0 && (await fits(page)),
    'a sprint summary lists what is done and what is not, under the sprint goal',
  );

  console.log('\n=== A retrospective ===');
  // The same plan with a history, in a page of its own: the charts above
  // count their rows, and this adds work to them.
  const retroPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  retroPage.on('pageerror', (error) => {
    failures++;
    console.error('  FAIL: page error:', error.message);
  });
  await retroPage.goto(`${servers.appUrl}/system-design/`);
  await retroPage.waitForSelector('button[title="Requirements"]');
  await retroPage.setInputFiles('input[type="file"][accept^="application/json"]', {
    name: 'fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildDocument(true))),
  });
  await retroPage.click('button[title^="Demos"]');
  await retroPage.waitForSelector('.demos-segment');
  await retroPage.click('.demos-add button:has-text("Plan")');
  await retroPage.waitForSelector('.demo-stage .demo-plan--gantt');
  const shot = async (name: string) => {
    const out = process.env.PLAN_OUT;
    if (out) await retroPage.locator('.demo-stage').screenshot({ path: `${out}/${name}.png` });
  };
  await field(retroPage, 'Show').selectOption('retro');
  await retroPage.waitForSelector('.demo-stage .demo-plan--retro');
  check(
    /Sprint 2\.6 retrospective/.test((await retroPage.textContent('.demo-stage')) ?? ''),
    'a retrospective starts on the last sprint finished',
  );
  await field(retroPage, 'Of').selectOption('sprint:sp-1-2');
  await retroPage.waitForFunction(() =>
    /Sprint 1\.2 retrospective/.test(document.querySelector('.demo-stage')?.textContent ?? ''),
  );
  const retroText = (await retroPage.textContent('.demo-stage')) ?? '';
  check(
    (await count(retroPage, '.demo-plan__tile')) === 5 &&
      /Token refresh/.test(retroText) &&
      /Why work was added: No reason given 5 · Bug 2 · New request 2/.test(retroText),
    'it shows the figures under the sprint goal, and why work was added',
  );
  check(
    (await count(retroPage, '.demo-plan__section')) === 2 &&
      (await count(retroPage, '.demo-plan__line')) === 8 &&
      (await count(retroPage, '.demo-plan__more')) === 2,
    'with the first of what was added and what carried over, and the rest counted',
  );
  check((await count(retroPage, '.demo-plan__time')) === 0, 'time in each status is left out');
  check(await fits(retroPage), 'inside the stage');
  await shot('retro');
  await retroPage.locator('.demo-editor .demo-check:has-text("working days") input').check();
  await retroPage.waitForSelector('.demo-stage .demo-plan__time');
  check(await fits(retroPage), 'time in each status can be shown, and still fits');
  await shot('retro-time');
  await field(retroPage, 'Step through').selectOption('changes');
  await retroPage.waitForFunction(() =>
    /\/ 7$/.test(document.querySelector('.demos-preview__count')?.textContent ?? ''),
  );
  check(true, 'stepping through what changed adds a beat for each page of each list');
  await retroPage.click('[aria-label="Next beat"]');
  await retroPage.waitForSelector('.demo-stage .demo-plan__section--alone');
  check(
    (await caption(retroPage)) === 'Added after the start (1 of 2)' &&
      (await count(retroPage, '.demo-plan__line')) === 7 &&
      /Bug · added Jan 21/.test((await retroPage.textContent('.demo-stage')) ?? ''),
    'a list has the stage to itself, and says of each ticket why and when it was added',
  );
  check(await fits(retroPage), 'inside the stage');
  await shot('retro-added');
  for (let i = 0; i < 4; i++) await retroPage.click('[aria-label="Next beat"]');
  await retroPage.waitForFunction(
    () => document.querySelector('.demos-preview__caption-title')?.textContent === 'Removed',
  );
  check(
    /MOVED-1/.test((await retroPage.textContent('.demo-stage')) ?? ''),
    'what was removed comes last',
  );

  console.log('\n=== Presenting ===');
  await retroPage.click('button:has-text("Present")');
  await retroPage.waitForSelector('.demo-player .demo-plan--retro');
  check(true, 'the plan is what the audience is shown');
} finally {
  await browser.close();
  servers.stop();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll demo plan browser checks passed.');
