/**
 * Demos in a real browser: the fixture's demo is opened, previewed beat by
 * beat, edited, presented and exported, as a user would.
 *
 * Also the air-gap guarantee: presenting and exporting a demo must not
 * request anything from any host but the app's own.
 *
 * Run with: npx tsx scripts/verify-demos-browser.ts
 * CHROMIUM_PATH may point at a Chromium build other than Playwright's own.
 * DEMOS_OUT=<dir> keeps screenshots and the exported files there, to look at.
 */
import { type Browser, chromium, type Page } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { unzipSync } from 'fflate';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { type DevServers, startDevServers } from './lib/devServers';

// The 0.9 fixture's "Sign-in review": a title slide, the three-step "Login
// flow" scenario, a code segment with two states, an image and a content
// slide.
const WORK = mkdtempSync(join(tmpdir(), 'demos-'));
const FILE = join(WORK, 'demo.json');
writeFileSync(FILE, readFileSync(resolve('fixtures/schema-0.9.json')));
const BEATS = 8;

// A 2x2 PNG, for adding an image by hand.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGM4ISf3H4QZYAwARzQIDWbIDqkAAAAASUVORK5CYII=',
  'base64',
);
const IMAGE = join(WORK, 'shot.png');
writeFileSync(IMAGE, PNG);
// A GIF, since one is never scaled down: it may be animated.
const TOO_LARGE = join(WORK, 'huge.gif');
writeFileSync(TOO_LARGE, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(1024 * 1024 + 1)]));

const OUT = process.env.DEMOS_OUT;
if (OUT) mkdirSync(OUT, { recursive: true });

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

async function shot(p: Page, name: string) {
  if (OUT) await p.screenshot({ path: join(OUT, `${name}.png`) });
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** The one list of what a code state emphasizes. */
const LIST = '.demo-editor .demo-emphasis__list';
const count = (p: Page) => p.textContent('.demos-preview__count');
const captionTitle = (p: Page) => p.textContent('.demos-preview__caption-title');
/** The code on stage, as the audience reads it: the visible lines, in
 * order, each with how far down the code it sits. */
const visibleCode = (p: Page, root = '.demos-preview') =>
  p.$$eval(`${root} .demo-code__line`, (lines) =>
    lines
      .filter((l) => Number(getComputedStyle(l).opacity) > 0.05)
      .map((l) => ({
        text: l.querySelector('.demo-code__text')?.textContent ?? '',
        y: l.getBoundingClientRect().top - l.parentElement!.getBoundingClientRect().top,
        // How lit the line is: its emphasis is on its number and text, so
        // that part of a dimmed line can be lit.
        opacity:
          Number(getComputedStyle(l).opacity) *
          Number(getComputedStyle(l.querySelector('.demo-code__number')!).opacity),
        marked: [...l.querySelectorAll('.demo-code__mark')].map((m) => m.textContent ?? ''),
      }))
      .sort((a, b) => a.y - b.y),
  );

async function run() {
  let servers: DevServers | undefined;
  let browser: Browser | undefined;
  try {
    // Ports no other suite uses, so suites never collide when run together.
    servers = await startDevServers({ vitePort: 5235, signalingPort: 14521, quiet: true });
    const appOrigin = new URL(servers.appUrl).origin;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1440, height: 900 },
    });
    const p = await context.newPage();
    p.on('pageerror', (e) => {
      failures++;
      console.error(`  FAIL: page threw: ${e.message}`);
    });
    p.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning')
        console.log(`    [console.${m.type()}] ${m.text()}`);
    });
    const requests: string[] = [];
    context.on('request', (r) => requests.push(r.url()));

    await p.goto(servers.appUrl);
    await p.waitForSelector('.collab-panel__trigger');

    console.log('=== An empty document ===');
    await p.click('button[title^="Demos"]');
    await p.waitForSelector('.demos-empty');
    check(true, 'the Demos tab says there are none yet');
    await shot(p, '00-empty');

    console.log('=== Opening a file with a demo ===');
    await p.setInputFiles('input[type="file"][accept^="application/json"]', FILE);
    await p.waitForSelector('.demos-segments');
    check((await p.$$('.demos-segment')).length === 5, 'the demo lists its five segments');
    check((await count(p)) === `1 / ${BEATS}`, `and has ${BEATS} beats (${await count(p)})`);
    check(
      (await p.inputValue('.demos-outline__title')) === 'Sign-in review',
      'under its own title',
    );

    console.log('=== Previewing beat by beat ===');
    check(
      (await p.textContent('.demos-preview .demo-slide--title .demo-slide__title')) ===
        'Sign-in review',
      'the title slide shows its title',
    );
    const stage = await p.$eval('.demos-preview .demo-stage', (el) => {
      const r = el.getBoundingClientRect();
      return { ratio: r.width / r.height, width: r.width };
    });
    check(Math.abs(stage.ratio - 16 / 9) < 0.02, `the stage is 16:9 (${stage.ratio.toFixed(3)})`);
    check(stage.width > 400, `and fills the preview (${Math.round(stage.width)}px wide)`);
    await shot(p, '01-title-slide');

    await p.click('button[aria-label="Next beat"]');
    await p.waitForSelector('.demos-preview .demo-scenario .react-flow__node');
    check(
      (await captionTitle(p)) === 'Request arrives',
      'the next beat is the first scenario step',
    );
    check(
      (await p.$$('.demos-segment.is-active')).length === 1 &&
        (await p.textContent('.demos-segment.is-active .demos-segment__title')) === 'Login flow',
      'the outline follows, naming the segment after its scenario',
    );
    await p.waitForTimeout(900);
    const focused = await p.$$eval('.demos-preview .react-flow__node', (nodes) =>
      nodes.map((n) => ({
        focus: n.classList.contains('is-presentation-focus'),
        opacity: Number(getComputedStyle(n).opacity),
      })),
    );
    check(
      focused.some((n) => n.focus && n.opacity === 1) &&
        focused.some((n) => !n.focus && n.opacity < 0.5),
      "the step's nodes are lit and the rest dimmed, as in Presentation Mode",
    );
    await shot(p, '02-scenario-step');
    const cameraBefore = await p.$eval('.demos-preview .react-flow__viewport', (el) =>
      el.getAttribute('style'),
    );
    await p.click('button[aria-label="Next beat"]');
    await p.waitForTimeout(900);
    check((await captionTitle(p)) === 'Validate', 'the second step follows');
    check(
      (await p.$eval('.demos-preview .react-flow__viewport', (el) => el.getAttribute('style'))) !==
        cameraBefore,
      'and the camera moves to what it highlights',
    );
    await p.click('button[aria-label="Next beat"]');
    await p.waitForSelector('.demos-preview .demo-scenario .react-flow__node');
    await p.waitForTimeout(600);
    check(
      (await p.textContent('.demos-preview__count')) === `4 / ${BEATS}`,
      'the third step, inside a sub-diagram, is shown too',
    );
    await shot(p, '03-scenario-sublevel');

    console.log('=== Code: states and the move between them ===');
    await p.click('button[aria-label="Next beat"]');
    await p.waitForSelector('.demos-preview .demo-code');
    let code = await visibleCode(p);
    check(
      code.length === 1 && code[0].text === 'const token = read(request);',
      'the first state shows its one line',
    );
    check(
      (await p.$$eval('.demos-preview .demo-code__text .token', (t) => t.length)) > 0,
      'syntax highlighted',
    );
    check((await p.$('.demos-preview .demo-code__output')) === null, 'with no output panel yet');
    await shot(p, '04-code-state-1');

    await p.click('button[aria-label="Next beat"]');
    // Mid-move: the added line is on its way in.
    await p.waitForTimeout(120);
    const midOutput = await p
      .$eval('.demos-preview .demo-code__output-wrap', (el) => Number(getComputedStyle(el).opacity))
      .catch(() => -1);
    check(midOutput >= 0 && midOutput < 1, `the output is still arriving mid-move (${midOutput})`);
    await p.waitForTimeout(1100);
    code = await visibleCode(p);
    check(
      code.map((l) => l.text).join('|') ===
        'const token = read(request);|const ok = validate(token);',
      'the second state shows both lines, in order',
    );
    check(
      code[0].opacity < 0.5 && code[1].opacity === 1,
      `the emphasized line is lit and the other dimmed (${code.map((l) => l.opacity).join(', ')})`,
    );
    check(
      code[1].marked.join('|') === 'validate(token)' && code[0].marked.length === 0,
      `the marked call is highlighted within its line (${code[1].marked.join('|')})`,
    );
    check(
      (await p.textContent('.demos-preview .demo-code__output-text')) === 'ok = true',
      'the authored output is revealed',
    );
    check((await captionTitle(p)) === 'Validate it', "the caption is the state's own");
    check(
      (await p.textContent('.demos-preview__caption-narration')) ===
        'The validator rejects expired tokens.',
      'with its narration',
    );
    await shot(p, '05-code-state-2');

    console.log('=== Image and content slide ===');
    await p.click('button[aria-label="Next beat"]');
    await p.waitForSelector('.demos-preview .demo-image img');
    check(
      (
        await p.$eval('.demos-preview .demo-image img', (img) => (img as HTMLImageElement).src)
      ).startsWith('data:image/png'),
      "the image is drawn from the document's own copy",
    );
    await p.click('button[aria-label="Next beat"]');
    await p.waitForSelector('.demos-preview .demo-slide--content');
    check(
      (await p.$$('.demos-preview .demo-slide__body li')).length === 2,
      'the content slide renders its markdown list',
    );
    check(
      await p.$eval('button[aria-label="Next beat"]', (b) => (b as HTMLButtonElement).disabled),
      'and is the last beat',
    );
    await shot(p, '06-content-slide');

    console.log('=== Editing ===');
    // A slide.
    await p.fill('.demo-editor input[type="text"]', 'What is next');
    check(
      (await p.textContent('.demos-preview .demo-slide__title')) === 'What is next',
      'typing a title changes the slide as it is typed',
    );
    await p.fill('.demo-editor textarea >> nth=0', '| A | B |\n| - | - |\n| 1 | 2 |');
    check(
      (await p.$$('.demos-preview .demo-slide__body td')).length === 2,
      'the body takes markdown tables',
    );

    // A new code segment, with a second state that changes a line.
    await p.click('.demos-add button:has-text("Code")');
    await p.waitForSelector('.demo-editor .demo-states');
    check(
      (await count(p)) === `${BEATS + 1} / ${BEATS + 1}`,
      'a new segment is added after the open one, and opened',
    );
    await p.fill(
      '.demo-editor .demo-field__textarea--code >> nth=0',
      'let a = 1;\nlet b = 2;\nreturn a + b;',
    );
    await p.click('button[aria-label="Add a state"]');
    await p.waitForFunction(() => document.querySelectorAll('.demo-states__tab').length === 2);
    check(
      (await p.inputValue('.demo-editor .demo-field__textarea--code >> nth=0')) ===
        'let a = 1;\nlet b = 2;\nreturn a + b;',
      'a new state starts from the code before it',
    );
    check((await count(p)) === `${BEATS + 2} / ${BEATS + 2}`, 'and is the beat on stage');
    await p.fill(
      '.demo-editor .demo-field__textarea--code >> nth=0',
      'let a = 1;\nlet c = 1;\nlet b = 2;\nreturn a + b + c;',
    );
    await p.fill(LIST, '2-3');
    await p.fill('.demo-editor .demo-field__textarea--code >> nth=1', '42');
    await p.waitForTimeout(900);
    code = await visibleCode(p);
    check(code.length === 4, 'the stage shows the edited state');
    check(
      code.map((l) => (l.opacity === 1 ? 'lit' : 'dim')).join(',') === 'dim,lit,lit,dim',
      'with the chosen lines emphasized',
    );
    // Back a state, then forward: the kept line travels, it does not jump.
    await p.click('.demo-states__tab >> nth=0');
    await p.waitForTimeout(900);
    const before = await visibleCode(p);
    await p.click('.demo-states__tab >> nth=1');
    await p.waitForTimeout(350);
    const during = await visibleCode(p);
    await p.waitForTimeout(800);
    const after = await visibleCode(p);
    const yOf = (lines: typeof code, text: string) => lines.find((l) => l.text === text)?.y ?? NaN;
    const [a0, a1, a2] = [before, during, after].map((l) => yOf(l, 'let a = 1;'));
    check(a0 === a2 && a1 === a0, 'a line that keeps its place stays where it is');
    const [b0, b1, b2] = [before, during, after].map((l) => yOf(l, 'let b = 2;'));
    check(
      b2 > b0 && b1 > b0 && b1 < b2,
      `a line pushed down by a new one travels there (${[b0, b1, b2].map(Math.round).join(' → ')})`,
    );
    await shot(p, '07-code-edited');

    console.log('=== The code editor ===');
    const CODE = '.demo-editor .code-field__input >> nth=0';
    const codeValue = () => p.inputValue(CODE);
    /** Selects the first occurrence of `text` in the code, as a drag would. */
    const selectText = (text: string) =>
      p.$eval(
        CODE,
        (el, t) => {
          const input = el as HTMLTextAreaElement;
          const at = input.value.indexOf(t);
          input.focus();
          input.setSelectionRange(at, at + t.length);
        },
        text,
      );
    const caretAt = (offset: number) =>
      p.$eval(
        CODE,
        (el, at) => {
          (el as HTMLTextAreaElement).focus();
          (el as HTMLTextAreaElement).setSelectionRange(at, at);
        },
        offset,
      );
    await p.fill(CODE, 'function sum(a, b) {\nreturn a + b;\n}');
    await p.fill(LIST, '');
    check(
      (await p.$$eval('.demo-editor .code-field__layer >> nth=0 >> .token.keyword', (t) =>
        t.map((e) => e.textContent).join(),
      )) === 'function,return',
      'the code is syntax highlighted where it is typed',
    );
    check(
      (await p.$$eval('.demo-editor .code-field >> nth=0 >> .code-field__number', (n) =>
        n.map((e) => e.textContent).join(),
      )) === '1,2,3',
      'with line numbers',
    );
    // The colored copy must sit exactly under the text area's own text.
    const aligned = await p.$eval('.demo-editor .code-field >> nth=0', (field) => {
      const input = field.querySelector('textarea')!;
      const layer = field.querySelector('.code-field__layer')!;
      const a = getComputedStyle(input);
      const b = getComputedStyle(layer);
      const first = layer.querySelector('.code-field__line')!.getBoundingClientRect();
      const box = input.getBoundingClientRect();
      return (
        a.fontFamily === b.fontFamily &&
        a.fontSize === b.fontSize &&
        a.lineHeight === b.lineHeight &&
        a.paddingLeft === b.paddingLeft &&
        a.paddingTop === b.paddingTop &&
        a.tabSize === b.tabSize &&
        Math.abs(first.top - box.top - parseFloat(a.paddingTop)) < 0.6
      );
    });
    check(aligned, 'the colors sit exactly under the text being edited');

    await caretAt('function sum(a, b) {\n'.length);
    await p.keyboard.press('Tab');
    check(
      (await codeValue()) === 'function sum(a, b) {\n  return a + b;\n}',
      'Tab indents the line',
    );
    check(
      await p.$eval(CODE, (el) => document.activeElement === el),
      'and the cursor stays in the code',
    );
    await p.keyboard.press('End');
    await p.keyboard.press('Enter');
    await p.keyboard.type('// done');
    check(
      (await codeValue()) === 'function sum(a, b) {\n  return a + b;\n  // done\n}',
      'Enter keeps the indentation',
    );
    await p.keyboard.press('Control+A');
    await p.keyboard.press('Tab');
    check(
      (await codeValue()) === '  function sum(a, b) {\n    return a + b;\n    // done\n  }',
      'Tab with several lines selected indents them all',
    );
    await p.keyboard.press('Shift+Tab');
    check(
      (await codeValue()) === 'function sum(a, b) {\n  return a + b;\n  // done\n}',
      'and Shift+Tab takes it back',
    );
    await p.keyboard.press('Control+Z');
    check(
      (await codeValue()) === '  function sum(a, b) {\n    return a + b;\n    // done\n  }',
      "the field's own undo covers those edits",
    );
    await p.keyboard.press('Shift+Tab');
    await p.keyboard.press('Escape');
    await p.keyboard.press('Tab');
    check(
      await p.$eval(CODE, (el) => document.activeElement !== el),
      'Escape, then Tab, leaves the editor',
    );

    console.log('=== Emphasis from the selection ===');
    await selectText('a + b');
    await p.click('.demo-emphasis__button:has-text("Selection")');
    await p.waitForTimeout(900);
    code = await visibleCode(p);
    check(
      code.flatMap((l) => l.marked).join('|') === 'a + b',
      'the selected text is emphasized on stage',
    );
    check(
      code.every((l) => l.opacity < 0.5),
      'and the lines around it dim',
    );
    const lit = await p.$eval('.demos-preview .demo-code__mark', (m) => {
      const rest = m.parentElement!.querySelector(':scope > span:not(.demo-code__mark)')!;
      return {
        mark: Number(getComputedStyle(m).opacity),
        rest: Number(getComputedStyle(rest).opacity),
        tinted: getComputedStyle(m).backgroundColor !== 'rgba(0, 0, 0, 0)',
      };
    });
    check(
      lit.mark === 1 && lit.rest < 0.5 && lit.tinted,
      `the mark is lit and tinted, the rest of its line is not (${lit.mark}, ${lit.rest})`,
    );
    check(
      (await p.textContent('.demo-editor .code-field__mark')) === 'a + b',
      'the editor shows it too',
    );
    check(
      (await p.inputValue(LIST)) === '2:10-14',
      `and it is an entry in the emphasis list: line 2, characters 10 to 14 (${await p.inputValue(LIST)})`,
    );
    check(
      await p.$eval(CODE, (el) => document.activeElement === el),
      'pressing the button leaves the selection where it was',
    );
    check(
      (await p.getAttribute('.demo-emphasis__button:has-text("Selection")', 'aria-pressed')) ===
        'true',
      'the button shows the selection is emphasized',
    );
    await shot(p, '07b-code-marked');

    // The mark follows its text as the code around it is edited.
    await caretAt(0);
    await p.keyboard.type('export ');
    await p.waitForTimeout(200);
    check(
      (await p.textContent('.demo-editor .code-field__mark')) === 'a + b',
      'the mark stays on its text when code is typed before it',
    );
    await caretAt(0);
    await p.keyboard.press('Enter');
    check(
      (await p.inputValue(LIST)) === '3:10-14',
      'a line added above moves the entry down with its code',
    );
    await p.keyboard.press('Backspace');
    check((await p.inputValue(LIST)) === '2:10-14', 'and deleting it moves it back');

    await selectText('sum');
    await p.keyboard.press('Control+e');
    check(
      (await p.$$eval('.demo-editor .code-field__mark', (m) =>
        m.map((e) => e.textContent).join('|'),
      )) === 'sum|a + b',
      'Ctrl+E emphasizes the selection as well',
    );
    check((await p.inputValue(LIST)) === '1:17-19, 2:10-14', 'adding to the list in code order');
    await p.keyboard.press('Control+e');
    check(
      (await p.$$eval('.demo-editor .code-field__mark', (m) =>
        m.map((e) => e.textContent).join('|'),
      )) === 'a + b',
      'and again takes it off',
    );
    await caretAt('export function sum(a, b) {\n  ret'.length);
    await p.click('.demo-emphasis__button:has-text("Selection")');
    check(
      (await p.$$eval('.demo-editor .code-field__mark', (m) =>
        m.map((e) => e.textContent).join('|'),
      )) === 'return|a + b',
      'with no selection it takes the word the cursor is in',
    );

    // The list is the emphasis: editing it by hand changes what is lit.
    await p.fill(LIST, '1, 2:10-14');
    check(
      (await p.$$eval('.demo-editor .code-field__mark', (m) =>
        m.map((e) => e.textContent).join('|'),
      )) === 'a + b' &&
        (await p.$$eval('.demo-editor .code-field >> nth=0 >> .code-field__line', (l) =>
          l.map((e) => (e.classList.contains('is-lit') ? 'lit' : '-')).join(),
        )) === 'lit,-,-,-',
      'typing entries in the list changes what the code shows',
    );
    await p.fill(LIST, '1, 2:10-');
    check(
      (await p.inputValue(LIST)) === '1, 2:10-' &&
        (await p.$$('.demo-editor .code-field__mark')).length === 0,
      'a half-typed entry is kept as typed and simply not applied yet',
    );
    await p.fill(LIST, '1, 2:10-14');

    await selectText('// done');
    await p.click('.demo-emphasis__button:has-text("Lines")');
    check(
      (await p.inputValue(LIST)) === '1, 2:10-14, 3',
      'Lines adds the whole line the selection is on to the same list',
    );
    await p.waitForTimeout(900);
    code = await visibleCode(p);
    check(
      code.map((l) => (l.opacity === 1 ? 'lit' : 'dim')).join(',') === 'lit,dim,lit,dim' &&
        code[1].marked.join() === 'a + b',
      'and the stage shows lines and part of a line together',
    );
    await p.click('button[aria-label="Clear emphasis"]');
    await p.waitForTimeout(900);
    code = await visibleCode(p);
    check(
      code.every((l) => l.opacity === 1 && l.marked.length === 0) &&
        (await p.inputValue(LIST)) === '',
      'Clear removes all of it',
    );

    console.log('=== Output: colors and changes ===');
    const OUTPUT = '.demo-editor .code-field__input >> nth=1';
    const outputOnStage = () =>
      p.$$eval('.demos-preview .demo-code__output-line', (lines) =>
        lines
          .filter((l) => Number(getComputedStyle(l).opacity) > 0.05)
          .map((l) => ({
            text: l.textContent ?? '',
            y: l.getBoundingClientRect().top,
            changed: [...l.querySelectorAll('.demo-code__output-change')].map(
              (c) => c.textContent ?? '',
            ),
          }))
          .sort((a, b) => a.y - b.y),
      );
    await p.fill(OUTPUT, '{\n  "sum": 3,\n  "ok": true\n}');
    await p.waitForTimeout(900);
    check(
      (await p.$$('.demos-preview .demo-code__output-text .token')).length === 0,
      'output is plain text until it is given a language',
    );
    await p.selectOption('.demo-output__language', 'json');
    check(
      (await p.$$eval('.demos-preview .demo-code__output-text .token.property', (t) =>
        t.map((e) => e.textContent).join(),
      )) === '"sum","ok"',
      'choosing JSON colors the output on stage',
    );
    check(
      (await p.$$eval('.demo-editor .code-field >> nth=1 >> .token.property', (t) => t.length)) ===
        2,
      'and where it is typed',
    );
    check(
      (await outputOnStage()).map((l) => l.text).join('\n') === '{\n  "sum": 3,\n  "ok": true\n}',
      'line for line',
    );

    await p.click('.demo-states__tab >> nth=0');
    await p.fill(OUTPUT, '{\n  "sum": 0\n}');
    check(
      (await p.inputValue('.demo-output__language')) === 'json',
      'the language is the same for every state of the segment',
    );
    await p.waitForTimeout(900);
    await p.click('.demo-states__tab >> nth=1');
    await p.waitForTimeout(350);
    const midway = await outputOnStage();
    await p.waitForTimeout(800);
    let out = await outputOnStage();
    const brace = (lines: typeof out) => lines.find((l) => l.text === '}')!.y;
    check(
      out.map((l) => l.text).join('\n') === '{\n  "sum": 3,\n  "ok": true\n}' &&
        brace(midway) < brace(out),
      'between states the output moves like the code: its last line slides down to make room',
    );
    check(
      out.every((l) => l.changed.length === 0),
      'nothing is marked as changed unless asked for',
    );
    await p.check('.demo-check input');
    out = await outputOnStage();
    check(
      out.flatMap((l) => l.changed).join(' | ') === '3 | "ok": true',
      `asked to, it marks just what is new: the changed value and the added property (${out
        .flatMap((l) => l.changed)
        .join(' | ')})`,
    );
    const band = await p.$eval(
      '.demos-preview .demo-code__output-change',
      (l) => getComputedStyle(l).backgroundColor,
    );
    check(band !== 'rgba(0, 0, 0, 0)', 'on a tint');
    check(
      (await p.$$('.demos-preview .demo-code__output-change .token')).length > 0,
      'still in its syntax colors',
    );
    await shot(p, '07e-output-changes');
    await p.click('.demo-states__tab >> nth=0');
    await p.waitForTimeout(900);
    check(
      (await outputOnStage()).every((l) => l.changed.length === 0),
      'the first state has nothing before it to differ from',
    );

    // A property added to JSON written on one line, then formatted.
    await p.fill(OUTPUT, '{ "something": "nothing" }');
    await p.click('.demo-states__tab >> nth=1');
    await p.fill(OUTPUT, '{ "something": "nothing", "else": "here" }');
    await p.waitForTimeout(900);
    check(
      (await outputOnStage()).flatMap((l) => l.changed).join(' | ') === '"else": "here"',
      'a property added to one-line JSON marks that property alone',
    );
    await shot(p, '07f-output-one-line');
    await p.fill(OUTPUT, '{\n  "something": "nothing",\n  "else": "here"\n}');
    await p.waitForTimeout(900);
    out = await outputOnStage();
    check(
      out.flatMap((l) => l.changed).join(' | ') === '"else": "here"' && out.length === 4,
      'and the same once it is formatted over several lines',
    );
    await shot(p, '07g-output-formatted');

    console.log('=== Resizing the sidebars ===');
    const widthOf = (selector: string) =>
      p.$eval(selector, (el) => Math.round(el.getBoundingClientRect().width));
    const dragHandle = async (label: string, dx: number) => {
      const box = (await p.locator(`[role="separator"][aria-label="${label}"]`).boundingBox())!;
      await p.mouse.move(box.x + box.width / 2, box.y + 200);
      await p.mouse.down();
      await p.mouse.move(box.x + box.width / 2 + dx, box.y + 200, { steps: 6 });
      await p.mouse.up();
    };
    const inspectorBefore = await widthOf('.demos-inspector');
    await dragHandle('Resize the editor', -240);
    const inspectorAfter = await widthOf('.demos-inspector');
    check(
      inspectorAfter === inspectorBefore + 240,
      `dragging its edge widens the editor (${inspectorBefore} → ${inspectorAfter}px)`,
    );
    check(
      (await widthOf('.demo-editor .code-field >> nth=0')) > inspectorBefore,
      'and the code field takes the room',
    );
    const outlineBefore = await widthOf('.demos-outline');
    await dragHandle('Resize the outline', 80);
    check(
      (await widthOf('.demos-outline')) === outlineBefore + 80,
      'the outline resizes the same way',
    );
    await dragHandle('Resize the editor', -2000);
    const stageWidth = await widthOf('.demos-preview');
    check(
      stageWidth >= 360,
      `however far it is dragged the stage keeps some room (${stageWidth}px)`,
    );
    await shot(p, '07c-wide-editor');
    await p.focus('[role="separator"][aria-label="Resize the editor"]');
    const wide = await widthOf('.demos-inspector');
    await p.keyboard.press('ArrowRight');
    check((await widthOf('.demos-inspector')) < wide, 'the arrow keys move the edge too');
    await p.dblclick('[role="separator"][aria-label="Resize the outline"]');
    check(
      (await widthOf('.demos-outline')) === outlineBefore,
      'a double-click puts a sidebar back',
    );
    await dragHandle('Resize the editor', 3000);
    await dragHandle('Resize the editor', -140);
    const kept = await widthOf('.demos-inspector');

    // An image.
    await p.click('.demos-add button:has-text("Image")');
    await p.waitForSelector('.demo-editor__file-input', { state: 'attached' });
    check(
      (await p.textContent('.demos-preview .demo-stage__placeholder-message')) ===
        'No image or video chosen yet',
      'a new image segment says it has no image',
    );
    await p.setInputFiles('.demo-editor__file-input', TOO_LARGE);
    await p.waitForSelector('.toast, [role="alert"], [role="status"]');
    check(
      (await p.$('.demos-preview .demo-image img')) === null,
      'an image over the size limit is refused',
    );
    // Past the window in which two edits count as one undo step.
    await p.waitForTimeout(700);
    await p.setInputFiles('.demo-editor__file-input', IMAGE);
    await p.waitForSelector('.demos-preview .demo-image img');
    check(
      (await p.textContent('.demo-editor__file'))?.startsWith('shot.png') ?? false,
      'a small one is added and named',
    );

    // Undo takes the image back out; redo restores it.
    await p.click('button[aria-label="Undo"]');
    await p.waitForSelector('.demos-preview .demo-stage__placeholder');
    check(true, 'undo removes the image');
    await p.click('button[aria-label="Redo"]');
    await p.waitForSelector('.demos-preview .demo-image img');
    check(true, 'redo brings it back');

    // Reordering and removing.
    const titles = () =>
      p.$$eval('.demos-segment__title', (els) => els.map((e) => e.textContent ?? ''));
    const activeAt = () =>
      p.$$eval('.demos-segment', (els) => els.findIndex((e) => e.classList.contains('is-active')));
    const orderBefore = await titles();
    const placeBefore = await activeAt();
    await p.click('button[aria-label="Move segment earlier"]');
    check(
      (await titles()).length === orderBefore.length && (await activeAt()) === placeBefore - 1,
      'a segment moves earlier, and stays the open one',
    );
    await p.click('button[aria-label="Remove segment"]');
    check((await titles()).length === orderBefore.length - 1, 'and is removed');

    console.log('=== Dragging segments into order ===');
    const original = await titles();
    const rowBox = async (index: number) =>
      (await p.locator('.demos-segments__row').nth(index).boundingBox())!;
    /** Presses on one row and carries it to just past the middle of another. */
    const carry = async (from: number, over: number, where: 'above' | 'below') => {
      const a = await rowBox(from);
      const b = await rowBox(over);
      await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await p.mouse.down();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + (where === 'below' ? 6 : -6), {
        steps: 8,
      });
    };
    check(
      (await p.$$('.demos-segment .demos-segment__grip')).length === original.length,
      'every segment shows a grip, the sign that it can be dragged',
    );
    check(
      (await p.$eval('.demos-segment__grip', (g) => getComputedStyle(g).cursor)) === 'grab',
      'with a grab cursor over it',
    );
    const openTitle = () => p.textContent('.demos-segment.is-active .demos-segment__title');
    const openBefore = await openTitle();

    await carry(0, 2, 'below');
    check(
      (
        await p.$$eval('.demos-segments__row', (rows) =>
          rows.map((r) =>
            r.classList.contains('is-dragging')
              ? 'drag'
              : r.classList.contains('is-drop-before')
                ? 'here'
                : '-',
          ),
        )
      )
        .slice(0, 4)
        .join() === 'drag,-,-,here',
      'while dragging, the row fades and a line shows where it will land',
    );
    await shot(p, '07d-dragging');
    await p.mouse.up();
    const [first, second, third, ...rest] = original;
    check(
      (await titles()).join('|') === [second, third, first, ...rest].join('|'),
      `dropping it there moves it (${(await titles()).slice(0, 3).join(', ')})`,
    );
    check((await openTitle()) === openBefore, 'and does not change which segment is open');

    await carry(2, 0, 'above');
    await p.mouse.up();
    check(
      (await titles()).join('|') === original.join('|'),
      'dragging it back to the top restores the order',
    );

    await carry(1, 3, 'below');
    await p.keyboard.press('Escape');
    await p.mouse.up();
    check(
      (await titles()).join('|') === original.join('|') &&
        (await p.$$('.demos-segments__row.is-dragging')).length === 0,
      'Escape abandons a drag',
    );
    check((await openTitle()) === openBefore, 'without opening the segment that was held');

    await p.click('.demos-segment >> nth=1');
    check((await openTitle()) === second, 'a press that does not travel is still a click');

    await p.keyboard.press('Alt+ArrowDown');
    check(
      (await titles()).join('|') === [first, third, second, ...rest].join('|') &&
        (await openTitle()) === second,
      'Alt+Down moves the focused segment later',
    );
    check(
      await p.evaluate(() => document.activeElement?.classList.contains('is-active') ?? false),
      'and the focus goes with it, to move it again',
    );
    await p.keyboard.press('Alt+ArrowUp');
    check((await titles()).join('|') === original.join('|'), 'Alt+Up moves it back');
    const totalBeats = Number((await count(p))!.split('/')[1]);

    console.log('=== Presenting ===');
    await p.click('.demos-segment >> nth=0');
    await p.click('.demos-outline__actions button:has-text("Present")');
    await p.waitForSelector('.demo-player');
    check((await p.$('.toolbar')) !== null, 'the presenter covers the editor');
    const player = await p.$eval('.demo-player', (el) => {
      const r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight };
    });
    check(player.w === player.vw && player.h === player.vh, 'filling the window');
    check(
      (await p.textContent('.demo-player__progress')) === `1 / ${totalBeats}`,
      'it starts on the beat that was open',
    );
    await shot(p, '08-presenting-title');
    await p.keyboard.press('ArrowRight');
    await p.waitForSelector('.demo-player .demo-scenario .react-flow__node');
    check(
      (await p.textContent('.demo-player__caption-title')) === 'Request arrives',
      'the right arrow moves on',
    );
    check(
      (await p.textContent('.demo-player__segment')) === 'Login flow',
      'the header names the segment',
    );
    await p.waitForTimeout(700);
    await shot(p, '09-presenting-scenario');
    await p.keyboard.press('Space');
    await p.keyboard.press('PageDown');
    await p.keyboard.press('ArrowRight');
    await p.waitForSelector('.demo-player .demo-code');
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(1100);
    check(
      (await visibleCode(p, '.demo-player')).length === 2,
      'Space, Page Down and the arrows reach the code and step through it',
    );
    await shot(p, '10-presenting-code');
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(1100);
    check((await visibleCode(p, '.demo-player')).length === 1, 'the left arrow goes back a state');
    await p.keyboard.press('End');
    check(
      (await p.textContent('.demo-player__progress')) === `${totalBeats} / ${totalBeats}`,
      'End jumps to the last beat',
    );
    await p.keyboard.press('Home');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.demo-player', { state: 'detached' });
    check((await count(p)) === `2 / ${totalBeats}`, 'Escape leaves, on the beat it was showing');

    console.log('=== Exporting ===');
    const beforeExport = requests.length;
    await p.click('.demos-outline__actions button:has-text("Export")');
    await p.waitForSelector('.scenario-export');
    check(
      (await p.textContent('.scenario-export__summary'))?.includes(`${totalBeats} beats`) ?? false,
      'the dialog summarizes the demo',
    );
    await p.click('.scenario-export__format:has(input[value="png"])');
    const [download] = await Promise.all([
      p.waitForEvent('download', { timeout: 120000 }),
      p.click('.scenario-export button:has-text("Export")'),
    ]);
    await p.waitForSelector('.scenario-export__status-text:has-text("Saved")');
    const zip = readFileSync((await download.path())!);
    check(
      download.suggestedFilename() === 'sign-in-review-steps.zip',
      `named after the demo (${download.suggestedFilename()})`,
    );
    const files = unzipSync(new Uint8Array(zip));
    const names = Object.keys(files).sort();
    if (OUT) for (const n of names) writeFileSync(join(OUT, `export-${n}`), files[n]);
    check(names.length === totalBeats, `one PNG per beat (${names.length})`);
    check(
      names.every((n) => {
        const { width, height } = pngSize(files[n]);
        return width === 1920 && height === 1080;
      }),
      'each PNG is 1920x1080',
    );
    const digests = new Set(names.map((n) => createHash('sha1').update(files[n]).digest('hex')));
    check(digests.size === totalBeats, 'every beat renders differently');
    check(names[0].startsWith('01-sign-in-review'), `numbered and named by beat (${names[0]})`);

    // What each kind of beat looks like in the export, measured in the page.
    const drawn = async (png: Uint8Array, top = 120, height = 600) => {
      const b64 = Buffer.from(png).toString('base64');
      return p.evaluate(
        async ({ data, top, height }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          // The picture band: below the header, above the caption.
          const { data: px } = g.getImageData(0, top, img.width, height);
          const [r0, g0, b0] = [px[0], px[1], px[2]];
          let n = 0;
          for (let i = 0; i < px.length; i += 16) {
            if (Math.abs(px[i] - r0) + Math.abs(px[i + 1] - g0) + Math.abs(px[i + 2] - b0) > 24)
              n++;
          }
          return n / (px.length / 16);
        },
        { data: b64, top, height },
      );
    };
    // The fixture's image is a single pixel: nothing to measure.
    for (const n of names.filter((name) => !name.includes('proof-of-concept'))) {
      const fraction = await drawn(files[n]);
      check(fraction > 0.002, `${n} has a picture (${(fraction * 100).toFixed(2)}% drawn)`);
    }

    // The caption band, at the foot of the frame. A slide shows its own
    // title, so its caption does not say it again.
    const caption = (png: Uint8Array) => drawn(png, 1000, 70);
    check(
      (await caption(files[names[0]])) === 0,
      'a slide with no narration has no caption at all: its title is on the slide',
    );
    check((await caption(files[names[1]])) > 0, 'a scenario step keeps its caption');
    // Text in a band of the frame: how many of its pixels are light.
    const textIn = async (png: Uint8Array, top: number, height: number) => {
      const b64 = Buffer.from(png).toString('base64');
      return p.evaluate(
        async ({ data, top, height }) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          // Right of the accent rule down the caption's edge.
          const { data: px } = g.getImageData(40, top, img.width - 80, height);
          let light = 0;
          for (let i = 0; i < px.length; i += 4) if (px[i] > 110 && px[i + 1] > 110) light++;
          return light;
        },
        { data: b64, top, height },
      );
    };
    const lastSlide = files[names.find((n) => n.includes('what-is-next'))!];
    // A caption's first line sits at about 945-990, its second from 1000.
    check(
      (await textIn(lastSlide, 940, 50)) > 0 && (await textIn(lastSlide, 1000, 70)) === 0,
      'a slide with narration shows the narration alone: one line, no title above it',
    );
    check(
      (await textIn(files[names[1]], 940, 50)) > 0 && (await textIn(files[names[1]], 1000, 70)) > 0,
      'where a scenario step has its title and then its narration',
    );
    // The header names the demo and the segment; for a slide the segment's
    // name is the title on the slide, so it is left out there too.
    const headerLabel = (png: Uint8Array) => textIn(png, 10, 50);
    check(
      (await headerLabel(lastSlide)) < (await headerLabel(files[names[1]])),
      'and the header does not repeat the slide title either',
    );

    console.log('=== Quality ===');
    check(
      (await p.$$eval('.scenario-export__field select >> nth=0 >> option', (o) =>
        o.map((e) => e.textContent).join(' | '),
      )) === 'Standard - 1920 x 1080 | High - 2560 x 1440 | Ultra - 3840 x 2160',
      'the dialog offers three qualities, with the size of each',
    );
    await p.selectOption('.scenario-export__field select >> nth=0', 'ultra');
    const [sharp] = await Promise.all([
      p.waitForEvent('download', { timeout: 180000 }),
      p.click('.scenario-export button:has-text("Export")'),
    ]);
    await p.waitForSelector('.scenario-export__status-text:has-text("Saved")');
    const sharpFiles = unzipSync(new Uint8Array(readFileSync((await sharp.path())!)));
    const sharpNames = Object.keys(sharpFiles).sort();
    check(
      sharpNames.length === totalBeats &&
        sharpNames.every((n) => {
          const { width, height } = pngSize(sharpFiles[n]);
          return width === 3840 && height === 2160;
        }),
      'Ultra exports every beat at 3840x2160',
    );
    if (OUT) writeFileSync(join(OUT, `ultra-${sharpNames[5]}`), sharpFiles[sharpNames[5]]);
    // More pixels of the same picture, not the same pixels stretched: fine
    // detail survives. Edges are counted in a code beat at both sizes.
    const edges = async (png: Uint8Array) => {
      const b64 = Buffer.from(png).toString('base64');
      return p.evaluate(async (data) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const { data: px } = g.getImageData(0, 0, img.width, img.height);
        let sharpest = 0;
        for (let i = 4; i < px.length; i += 4) {
          sharpest = Math.max(sharpest, Math.abs(px[i] - px[i - 4]));
        }
        // How many hard steps between neighbouring pixels there are.
        let hard = 0;
        for (let i = 4; i < px.length; i += 4) {
          if (Math.abs(px[i] - px[i - 4]) > sharpest * 0.5) hard++;
        }
        return hard;
      }, b64);
    };
    const [plainEdges, sharpEdges] = [
      await edges(files[names[5]]),
      await edges(sharpFiles[sharpNames[5]]),
    ];
    check(
      sharpEdges > plainEdges * 1.5,
      `the larger picture is drawn sharper, not scaled up (${plainEdges} → ${sharpEdges} hard edges)`,
    );
    await p.selectOption('.scenario-export__field select >> nth=0', 'high');

    console.log('=== MP4 ===');
    await p.click('.scenario-export__format:has(input[value="mp4"])');
    const [video] = await Promise.all([
      p.waitForEvent('download', { timeout: 180000 }),
      p.click('.scenario-export button:has-text("Export")'),
    ]);
    await p.waitForSelector('.scenario-export__status-text:has-text("Saved")');
    const mp4 = readFileSync((await video.path())!);
    if (OUT) writeFileSync(join(OUT, video.suggestedFilename()), mp4);
    check(video.suggestedFilename() === 'sign-in-review.mp4', 'the video is named after the demo');
    // The video track's size, from its header box: 16.16 fixed point, the
    // last eight bytes of 'tkhd'.
    const tkhd = mp4.indexOf('tkhd');
    const boxSize = mp4.readUInt32BE(tkhd - 4);
    const videoSize = {
      width: mp4.readUInt32BE(tkhd - 4 + boxSize - 8) >>> 16,
      height: mp4.readUInt32BE(tkhd - 4 + boxSize - 4) >>> 16,
    };
    check(
      videoSize.width === 2560 && videoSize.height === 1440,
      `at High quality it is 2560x1440 (${videoSize.width}x${videoSize.height})`,
    );
    check(
      mp4.length > 20000 && mp4.toString('latin1', 4, 8) === 'ftyp',
      `and is an MP4 (${Math.round(mp4.length / 1024)} KB)`,
    );

    console.log('=== Nothing left the app ===');
    const outside = requests
      .slice(beforeExport)
      .filter((u) => !u.startsWith(appOrigin) && !u.startsWith('data:') && !u.startsWith('blob:'));
    check(
      outside.length === 0,
      `exporting requested nothing from another host${outside.length ? `: ${outside.join(', ')}` : ''}`,
    );
    const everOutside = requests.filter(
      (u) =>
        !u.startsWith(appOrigin) &&
        !u.startsWith('data:') &&
        !u.startsWith('blob:') &&
        !u.startsWith(servers!.relayUrl.replace(/^ws/, 'http')),
    );
    check(
      everOutside.length === 0,
      `nor did anything else in the session${everOutside.length ? `: ${everOutside.join(', ')}` : ''}`,
    );

    console.log('=== The demo is saved with the document ===');
    await p.click('.scenario-export button:has-text("Close")');
    const [saved] = await Promise.all([
      p.waitForEvent('download'),
      // It has an image, so it asks how to include it.
      p
        .click('.toolbar button[title="Save"]')
        .then(() => p.click('.markdown-images__option:has-text("One .json file")')),
    ]);
    const file = JSON.parse(readFileSync((await saved.path())!, 'utf8'));
    check(file.schemaVersion === '0.11', 'the saved file is schema 0.11');
    check(
      file.demos?.[0]?.segments?.some((s: { title: string }) => s.title === 'What is next'),
      'and carries the edited demo',
    );
    check(
      Object.keys(file.demoMedia ?? {}).length === 1,
      'with only the image a segment still shows',
    );

    await p.reload();
    await p.waitForSelector('.collab-panel__trigger');
    await p.click('button[title^="Demos"]');
    await p.waitForSelector('.demos-segments');
    check(
      (await p.$$eval('.demos-segment__title', (els) => els.map((e) => e.textContent))).includes(
        'What is next',
      ),
      'and it is still there after a reload',
    );
    check(
      (await widthOf('.demos-inspector')) === kept,
      `and the sidebar is as wide as it was left (${kept}px)`,
    );
  } finally {
    await browser?.close();
    servers?.stop();
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll demo browser checks passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
