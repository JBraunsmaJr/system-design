/**
 * Slides with an image beside the text, captions and timelines, drawn in a
 * browser: what only a layout can show.
 *
 *   - text that is too long is made smaller, and when that is not enough the
 *     editor says so, and so does an export;
 *   - an image, its caption and the text share a slide without overlapping;
 *   - a timeline pages, marks today and can go one entry at a time;
 *   - with a classification, the banners cover nothing: on screen or in an
 *     exported image, whether the stage or the diagram is in it.
 *
 * Run with: npx tsx scripts/verify-demo-slides-browser.ts
 * SLIDES_OUT=<folder> also saves screenshots there.
 */
import { unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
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
const OUT = process.env.SLIDES_OUT;
const YEAR = new Date().getFullYear();

/** A 400x300 picture, as the document keeps one. */
const PICTURE = {
  id: 'a'.repeat(64),
  name: 'poc.svg',
  mimeType: 'image/svg+xml',
  size: 200,
  dataUrl: `data:image/svg+xml;base64,${Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#2f9e6e"/></svg>',
  ).toString('base64')}`,
};
const LINES = Array.from({ length: 30 }, (_, i) => `- Point ${i + 1} that needs a line`);
const TIMELINE = [
  ...Array.from(
    { length: 13 },
    (_, i) => `${YEAR - 4 + Math.floor(i / 4)} Q${(i % 4) + 1}: Did ${i}`,
  ),
  `${YEAR + 1} OCT: Something ahead that is described at such a length that it takes two lines to say it all`,
  `${YEAR + 2}: The end`,
].join('\n');

const slide = (id: string, rest: object) => ({ id, kind: 'slide', title: id, body: '', ...rest });
const file = toDiagramFile(
  'Slides',
  [{ id: 'n1', type: 'service', position: { x: 0, y: 0 }, data: { label: 'API' } }] as never,
  [],
  [{ id: 'sc', title: 'Flow', steps: [{ id: 'st', focusNodeIds: [], focusEdgeIds: [] }] }] as never,
  {
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    items: [],
    relationships: [],
  } as never,
  [],
  {
    members: [],
    settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
  } as never,
  [],
  undefined,
  {
    demos: [
      {
        id: 'demo',
        title: 'Review',
        createdAt: '2026-01-01T00:00:00.000Z',
        segments: [
          slide('Short', { layout: 'content', subtitle: 'A subtitle', body: '- One\n- Two' }),
          slide('Long', { layout: 'content', body: LINES.slice(0, 10).join('\n') }),
          slide('Too long', { layout: 'content', body: LINES.join('\n') }),
          slide('Beside', {
            layout: 'split',
            subtitle: 'The prototype',
            body: '- **Fast**\n- Small',
            mediaId: PICTURE.id,
            caption: 'The prototype in March',
          }),
          { id: 'img', kind: 'image', title: 'Picture', mediaId: PICTURE.id, caption: 'A caption' },
          { id: 'time', kind: 'timeline', title: 'How we got here', entries: TIMELINE },
          { id: 'sc', kind: 'scenario', title: '', scenarioId: 'sc' },
        ],
      },
    ],
    media: { [PICTURE.id]: PICTURE },
    feedback: [],
  } as never,
);

async function run() {
  const servers = await startDevServers();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    page.on('pageerror', (error) => check(false, `page threw: ${error.message}`));
    await page.goto(`${servers.appUrl}/system-design/`);
    await page.waitForFunction("typeof window.__PERF__?.loadFixture === 'function'");
    await page.setInputFiles('input[type="file"][accept^="application/json"]', {
      name: 'slides.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await page.click('button[title^="Demos"]');
    await page.waitForSelector('.demos-segments');

    const open = async (title: string) => {
      await page.click(`.demos-segment:has(.demos-segment__title:text-is("${title}"))`);
      await page.waitForTimeout(450);
    };
    const shot = async (name: string) => {
      if (OUT) await page.locator('.demo-stage').screenshot({ path: join(OUT, `${name}.png`) });
    };
    const fit = () =>
      page.$eval('.demo-slide, .demo-timeline', (el) =>
        Number((el as HTMLElement).style.getPropertyValue('--fit')),
      );
    const warned = () => page.locator('.demos-inspector .demos-outline__warning').count();
    /** Whether each of these is inside the stage's own area, and none is on
     * another. */
    const apart = (selectors: string[]) =>
      page.evaluate((wanted) => {
        const area = document.querySelector('.demo-stage__area')!.getBoundingClientRect();
        const boxes = wanted.map((s) => document.querySelector(s)!.getBoundingClientRect());
        return boxes.every(
          (a, i) =>
            a.width > 0 &&
            a.height > 0 &&
            a.top >= area.top - 1 &&
            a.bottom <= area.bottom + 1 &&
            a.left >= area.left - 1 &&
            a.right <= area.right + 1 &&
            boxes.every(
              (b, j) =>
                i === j ||
                a.right <= b.left + 1 ||
                b.right <= a.left + 1 ||
                a.bottom <= b.top + 1 ||
                b.bottom <= a.top + 1,
            ),
        );
      }, selectors);

    console.log('=== Text on a slide ===');
    await open('Short');
    check((await fit()) === 1 && (await warned()) === 0, 'text that fits is its full size');
    check(
      (await page.textContent('.demo-slide__subtitle')) === 'A subtitle' &&
        (await page.locator('.demo-slide__body li').count()) === 2,
      'a content slide has a subtitle, and a list is a list',
    );
    await shot('01-content');
    await open('Long');
    check((await fit()) < 1 && (await warned()) === 0, `more is made smaller (${await fit()})`);
    await open('Too long');
    check((await warned()) === 1, 'and what still does not fit is said in the editor');

    console.log('\n=== An image beside the text, and captions ===');
    await open('Beside');
    check(
      await apart([
        '.demo-slide__heading',
        '.demo-slide__body',
        '.demo-slide__figure img',
        'figcaption',
      ]),
      'the heading, the text, the image and its caption are all there, and none is on another',
    );
    await shot('02-split');
    await page.selectOption('.demo-editor select', 'content');
    check((await page.locator('.demo-slide__figure').count()) === 0, 'another layout has no image');
    await page.selectOption('.demo-editor select', 'split');
    check(
      (await page.locator('.demo-slide__figure img').count()) === 1,
      'and changing back brings it back',
    );
    await open('Picture');
    check(await apart(['.demo-image img', '.demo-image figcaption']), 'an image has a caption too');
    await shot('03-caption');

    console.log('\n=== A timeline ===');
    await open('How we got here');
    const text = async () => (await page.textContent('.demo-stage')) ?? '';
    const beats = async () => ((await page.textContent('.demos-preview__count')) ?? '').trim();
    check((await beats()) === '6 / 9', `fifteen entries are three beats (${await beats()})`);
    check(
      (await page.locator('.demo-timeline__entry').count()) === 6 &&
        (await page.locator('.demo-timeline__year:not(:empty)').count()) === 2,
      'six to a slide, with each year said once',
    );
    await shot('04-timeline');
    await page.click('[aria-label="Next beat"]');
    await page.click('[aria-label="Next beat"]');
    await page.waitForTimeout(400);
    check(
      /Today/.test(await text()) && /The end/.test(await text()) && (await warned()) === 0,
      'the last says where today is, and all of it fits',
    );
    await shot('05-timeline-today');
    await page.click('.demo-check:has-text("one at a time")');
    check(
      await page
        .waitForFunction(() =>
          /\/ 21$/.test(document.querySelector('.demos-preview__count')?.textContent ?? ''),
        )
        .then(
          () => true,
          () => false,
        ),
      `one at a time is a beat for each entry (${await beats()})`,
    );
    await open('How we got here');
    await page.click('[aria-label="Next beat"]');
    await page.waitForTimeout(100);
    check(
      (await page.locator('.demo-timeline__entry.is-active').count()) === 1 &&
        (await page.locator('.demo-timeline__entry.is-dim').count()) === 5 &&
        (await page.textContent('.demo-timeline__entry.is-active .demo-timeline__text')) ===
          'Did 1',
      'with the others still there, dimmed',
    );
    await shot('06-timeline-one');
    await page.click('.demo-check:has-text("one at a time")');
    await page.fill('.demo-editor textarea', `${YEAR}: b\n${YEAR - 1} OCT: a\nSomeday: c`);
    await page.waitForTimeout(200);
    check(
      (await page.locator('.demo-timeline__text').allTextContents()).join('|') ===
        'a|b|Someday: c' && /has no date/.test((await page.textContent('.demo-editor')) ?? ''),
      'what is typed is put in order, and a line with no date is pointed out',
    );
    await page.fill('.demo-editor textarea', TIMELINE);

    console.log('\n=== Marked ===');
    const marking = page.locator('.demos-outline [aria-label="Classification"]');
    check(
      (await marking.locator('option').first().textContent()) === 'No marking' &&
        (await page.locator('.demo-stage__marking').count()) === 0,
      'outside a workspace there is no default to follow, and nothing is marked',
    );
    await marking.selectOption('Something else…');
    await page.fill('.demos-outline [aria-label="Marking"]', 'cui//sp-prvcy');
    check(
      (await page.locator('.demo-stage__marking').allTextContents()).join() ===
        'CUI//SP-PRVCY,CUI//SP-PRVCY',
      'one of its own is at the top and bottom of the slide',
    );
    await open('Beside');
    check(
      await apart([
        '.demo-slide__heading',
        '.demo-slide__body',
        '.demo-slide__figure img',
        'figcaption',
      ]),
      'and what is on the slide keeps clear of it',
    );
    await shot('07-marked');

    console.log('\n=== Exported ===');
    await page.click('.demos-outline__actions button:has-text("Export")');
    await page.click('.scenario-export__format:has(input[value="png"])');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 90000 }),
      page.click('.scenario-export button:has-text("Export")'),
    ]);
    check(
      download.suggestedFilename() === 'CUI-SP-PRVCY_review-steps.zip',
      `the file says what it is marked (${download.suggestedFilename()})`,
    );
    const files = unzipSync(new Uint8Array(readFileSync((await download.path())!)));
    const names = Object.keys(files);
    check(
      names.length === 9 && names.every((name) => name.startsWith('CUI-SP-PRVCY_0')),
      `and so does each image in it (${names[0]})`,
    );
    /** The colors just inside the top and bottom edges, and inside them. */
    const edges = (png: Uint8Array) =>
      page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const g = canvas.getContext('2d')!;
        g.drawImage(image, 0, 0);
        return [4, 60, image.height - 60, image.height - 4]
          .map((y) => [...g.getImageData(20, y, 1, 1).data].slice(0, 3).join())
          .join(' ');
      }, Buffer.from(png).toString('base64'));
    const purple = '80,43,133';
    const found = await Promise.all(names.map((name) => edges(files[name])));
    check(
      found.every((one) => {
        const [top, header, caption, bottom] = one.split(' ');
        return top === purple && bottom === purple && header !== purple && caption !== purple;
      }),
      'every one has both banners, those drawn from the diagram too',
    );
    if (OUT) {
      const { writeFileSync } = await import('node:fs');
      for (const at of [3, 5, 8]) writeFileSync(join(OUT, `export-${at}.png`), files[names[at]]);
    }
    await page
      .waitForSelector('.scenario-export:has-text("Not all of the text fits")', {
        timeout: 5000,
      })
      .then(
        () => check(true, 'and the export says which slide its text does not fit on'),
        () => check(false, 'and the export says which slide its text does not fit on'),
      );
  } finally {
    await browser.close();
    servers.stop();
  }
  console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

void run();
