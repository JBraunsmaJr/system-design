/**
 * Verification for the demo model: beats, edits, the code morph, media and
 * reading a file (src/domain/demos).
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/demos.verify.ts
 */
import type { Scenario } from '../canvas/types';
import {
  beatOfCodeState,
  codeStateBefore,
  countMissingReferences,
  firstBeatOfSegment,
  planDemoBeats,
} from './demoBeats';
import { changedRanges } from './outputChanges';
import {
  codeFrameAt,
  DIMMED_LINE_OPACITY,
  easeInOut,
  morphLines,
  parseLineRanges,
} from './codeMorph';
import {
  newDemo,
  newSegment,
  withClassification,
  withCodeStateAdded,
  withCodeStateMoved,
  withCodeStateRemoved,
  withCodeStateUpdated,
  withSegmentAdded,
  withSegmentDuplicated,
  withSegmentMovedTo,
  withSegmentMoved,
  withSegmentRemoved,
  withSegmentUpdated,
} from './demoEditing';
import {
  checkInlineImage,
  createInlineMedia,
  formatBytes,
  hashBytes,
  MAX_INLINE_IMAGE_BYTES,
} from './demoMedia';
import {
  type CodeSegment,
  type Demo,
  type DemoMedia,
  parseDemo,
  parseDemosDocument,
  referencedMediaIds,
  sortDemos,
} from './demoTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}
/** Deep equality that ignores the order of an object's keys. */
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, x]) => [k, canonical(x)]),
        )
      : v;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const scenarios: Scenario[] = [
  {
    id: 'sc-1',
    title: 'Login',
    steps: [
      {
        id: 'st-1',
        title: 'Arrive',
        narration: ' Hits the gateway ',
        path: [],
        focusNodeIds: ['a'],
        focusEdgeIds: [],
      },
      { id: 'st-2', title: '', path: ['a'], focusNodeIds: [], focusEdgeIds: [] },
    ],
  },
  { id: 'sc-empty', title: 'Empty', steps: [] },
];
const image: DemoMedia = {
  id: 'hash-1',
  name: 'poc.png',
  mimeType: 'image/png',
  size: 10,
  dataUrl: 'data:image/png;base64,AAAA',
};

function sampleDemo(): Demo {
  return {
    id: 'd1',
    title: 'Review',
    createdAt: '2026-01-01T00:00:00.000Z',
    segments: [
      { id: 'g1', kind: 'slide', title: 'Welcome', layout: 'title', body: 'Sprint 12' },
      { id: 'g2', kind: 'scenario', title: '', scenarioId: 'sc-1' },
      {
        id: 'g3',
        kind: 'code',
        title: 'Check',
        language: 'typescript',
        states: [
          { id: 'c1', code: 'a\nb' },
          { id: 'c2', code: 'a\nx\nb', title: 'Add x', output: 'done' },
        ],
      },
      { id: 'g4', kind: 'image', title: '', mediaId: 'hash-1' },
      { id: 'g5', kind: 'scenario', title: 'Gone', scenarioId: 'deleted' },
      { id: 'g6', kind: 'image', title: '', mediaId: 'not-here' },
      { id: 'g7', kind: 'image', title: '', mediaId: null },
      { id: 'g8', kind: 'scenario', title: '', scenarioId: 'sc-empty' },
    ],
  };
}

// --- Beats -----------------------------------------------------------------
console.log('=== Beats ===');
{
  const beats = planDemoBeats(sampleDemo(), { scenarios, media: { 'hash-1': image } });
  assert(
    same(
      beats.map((b) => b.kind),
      [
        'slide',
        'scenario',
        'scenario',
        'code',
        'code',
        'image',
        'placeholder',
        'placeholder',
        'placeholder',
        'placeholder',
      ],
    ),
    'a slide and an image are one beat; a scenario has one per step; code has one per state',
  );
  assert(
    beats.every((b, i) => b.index === i),
    'beats are numbered in order',
  );
  assert(new Set(beats.map((b) => b.key)).size === beats.length, 'every beat has its own key');
  assert(
    beats[1].segmentTitle === 'Login' && beats[1].title === 'Arrive',
    "a scenario segment with no title of its own takes the scenario's; its beats take the steps'",
  );
  assert(beats[1].narration === 'Hits the gateway', 'narration is trimmed');
  assert(beats[2].title === 'Step 2', 'a step with no title is named by its position');
  assert(
    beats[3].title === 'Check (1)' && beats[4].title === 'Add x',
    "a code beat takes its state's title, else the segment's with its position",
  );
  assert(beats[5].segmentTitle === 'Image 4', 'an untitled segment is named by kind and position');
  const gone = beats[6];
  assert(
    gone.kind === 'placeholder' && gone.missing && gone.segmentTitle === 'Gone',
    'a segment whose scenario was deleted stays in the demo as a placeholder',
  );
  const noImage = beats[7];
  assert(
    noImage.kind === 'placeholder' && noImage.missing,
    'so does one whose image is not in the document',
  );
  const unset = beats[8];
  const empty = beats[9];
  assert(
    unset.kind === 'placeholder' &&
      !unset.missing &&
      empty.kind === 'placeholder' &&
      !empty.missing,
    'a segment not filled in yet is a placeholder, but not a missing reference',
  );
  assert(countMissingReferences(beats) === 2, 'missing references are counted');
  assert(firstBeatOfSegment(beats, 'g3') === 3, 'a segment maps to its first beat');
  assert(firstBeatOfSegment(beats, 'nope') === -1, 'an unknown segment maps to none');
  assert(beatOfCodeState(beats, 'c2') === 4, 'a code state maps to its beat');

  assert(
    codeStateBefore(beats, 3, 4)?.id === 'c1',
    'stepping forward within a code segment animates from the previous state',
  );
  assert(codeStateBefore(beats, 4, 3)?.id === 'c2', 'and stepping back, from the next one');
  assert(codeStateBefore(beats, 2, 3) === null, 'arriving from another segment does not animate');
  assert(codeStateBefore(beats, null, 4) === null, 'nor does starting on a state');
  assert(
    planDemoBeats({ ...sampleDemo(), segments: [] }, { scenarios, media: {} }).length === 0,
    'an empty demo has no beats',
  );
}

// --- Line ranges -----------------------------------------------------------
console.log('=== Line ranges ===');
{
  assert(same([...parseLineRanges('2-4, 7', 10)], [2, 3, 4, 7]), 'ranges and single lines');
  assert(same([...parseLineRanges('4-2', 10)], [2, 3, 4]), 'a reversed range still counts');
  assert(same([...parseLineRanges('2-, x, 3', 10)], [3]), 'what does not parse is skipped');
  assert(
    same([...parseLineRanges('8-20, 0', 10)], [8, 9, 10]),
    'lines outside the code are dropped',
  );
  assert(
    parseLineRanges(undefined, 5).size === 0 && parseLineRanges('', 5).size === 0,
    'empty means none',
  );
}

// --- Code morph ------------------------------------------------------------
console.log('=== Code morph ===');
{
  const lines = morphLines('a\nb\nc', 'a\nx\nc\nd');
  assert(
    same(
      lines.map((l) => [l.text, l.from, l.to]),
      [
        ['a', 0, 0],
        ['b', 1, null],
        ['x', null, 1],
        ['c', 2, 2],
        ['d', null, 3],
      ],
    ),
    'kept lines are paired, a changed line is one removed and one added',
  );
  assert(
    new Set(lines.map((l) => l.key)).size === lines.length,
    'every morph line has its own key',
  );
  assert(
    same(
      morphLines('a\nb', 'x\na\nb').map((l) => [l.from, l.to]),
      [
        [null, 0],
        [0, 1],
        [1, 2],
      ],
    ),
    'inserting above moves the kept lines down',
  );
  assert(
    morphLines('a\r\nb', 'a\nb').every((l) => l.from !== null && l.to !== null),
    'line endings do not count as changes',
  );

  const before = { code: 'a\nb\nc', emphasis: '1' };
  const after = { code: 'x\na\nc', emphasis: '2', output: 'ok' };
  const start = codeFrameAt(before, after, 0);
  const end = codeFrameAt(before, after, 1);
  const mid = codeFrameAt(before, after, 0.5);
  const line = (frame: typeof start, text: string) => frame.lines.find((l) => l.text === text)!;

  assert(
    line(start, 'a').row === 0 && line(end, 'a').row === 1,
    'a kept line travels from its old row to its new one',
  );
  assert(line(mid, 'a').row === 0.5, 'and is halfway there at the midpoint');
  assert(
    line(start, 'b').opacity === 1 && line(mid, 'b').opacity === 0,
    'a removed line is gone by halfway',
  );
  assert(
    line(mid, 'x').opacity === 0 && line(end, 'x').opacity === 1,
    'an added line appears from halfway',
  );
  assert(
    line(start, 'a').emphasis === 1 && line(end, 'a').emphasis === 1,
    'a line emphasized before and after stays lit',
  );
  assert(
    line(start, 'c').emphasis === DIMMED_LINE_OPACITY &&
      line(end, 'c').emphasis === DIMMED_LINE_OPACITY,
    'a line outside the emphasis is dimmed',
  );
  assert(start.rows === 3 && end.rows === 3, 'the panel is as tall as its code');
  assert(
    start.output?.reveal === 0 && mid.output?.reveal === 0 && end.output?.reveal === 1,
    'new output is revealed in the second half',
  );
  assert(
    same(
      codeFrameAt(before, after, 1)
        .lines.filter((l) => l.opacity === 1)
        .map((l) => l.text),
      ['x', 'a', 'c'],
    ),
    'at the end, what is visible is exactly the new state',
  );
  assert(
    same(
      codeFrameAt(before, after, 1)
        .lines.filter((l) => l.opacity === 1)
        .map((l) => l.source),
      [
        { state: 'after', row: 0 },
        { state: 'after', row: 1 },
        { state: 'after', row: 2 },
      ],
    ),
    'and each visible line is colored from the new state',
  );
  assert(
    codeFrameAt(before, after, -3).lines.length === start.lines.length &&
      same(codeFrameAt(before, after, 7), end),
    'progress is clamped',
  );

  const first = codeFrameAt(null, after, 0);
  assert(
    first.lines.every((l) => l.opacity === 1) && first.output?.reveal === 1 && first.rows === 3,
    'with nothing before it, a state is simply shown',
  );
  assert(
    codeFrameAt({ code: 'a', output: 'ok' }, { code: 'b', output: 'ok' }, 0.2).output?.reveal === 1,
    'unchanged output stays put',
  );
  const leaving = codeFrameAt({ code: 'a', output: 'ok' }, { code: 'a' }, 0.25);
  assert(
    leaving.output?.text === 'ok' && leaving.output.reveal === 0.5,
    'output that is dropped fades out',
  );
  assert(
    codeFrameAt({ code: 'a', output: 'ok' }, { code: 'a' }, 1).output?.reveal === 0,
    'and is gone at the end',
  );
  assert(
    codeFrameAt(null, { code: 'a\nb' }, 1).lines.every((l) => l.emphasis === 1),
    'no emphasis means nothing is dimmed',
  );
  assert(
    easeInOut(0) === 0 && easeInOut(1) === 1 && easeInOut(0.5) === 0.5,
    'easing keeps its ends and middle',
  );
}

// --- Editing ---------------------------------------------------------------
console.log('=== Editing ===');
{
  const empty = newDemo('d', 'Demo', '2026-01-01T00:00:00.000Z');
  const slide = newSegment('slide', { id: 's1', stateId: 'x' });
  const code = newSegment('code', { id: 's2', stateId: 'st1' }) as CodeSegment;
  assert(
    code.states.length === 1 && code.states[0].id === 'st1',
    'a new code segment has one state',
  );
  const scenario = newSegment('scenario', { id: 's3', stateId: 'x', scenarioId: 'sc-1' });
  assert(
    scenario.kind === 'scenario' && scenario.scenarioId === 'sc-1',
    'a scenario segment points at its scenario',
  );

  let demo = withSegmentAdded(empty, slide);
  demo = withSegmentAdded(demo, code);
  demo = withSegmentAdded(demo, scenario, 's1');
  assert(
    same(
      demo.segments.map((s) => s.id),
      ['s1', 's3', 's2'],
    ),
    'a segment is added after the one named, else at the end',
  );
  assert(empty.segments.length === 0, 'the demo passed in is not changed');

  assert(
    same(
      withSegmentMoved(demo, 's2', 'up').segments.map((s) => s.id),
      ['s1', 's2', 's3'],
    ),
    'a segment moves up',
  );
  assert(
    withSegmentMoved(demo, 's1', 'up') === demo && withSegmentMoved(demo, 's2', 'down') === demo,
    'moving past either end changes nothing',
  );
  assert(
    same(
      withSegmentRemoved(demo, 's3').segments.map((s) => s.id),
      ['s1', 's2'],
    ),
    'a segment is removed',
  );
  assert(withSegmentRemoved(demo, 'nope') === demo, 'removing an unknown segment changes nothing');
  const renamed = withSegmentUpdated(demo, 's1', (s) => ({ ...s, title: 'Hello' }));
  assert(
    renamed.segments[0].title === 'Hello' && demo.segments[0].title === '',
    'a segment is updated in a copy',
  );
  assert(
    withSegmentUpdated(demo, 'nope', (s) => ({ ...s, title: 'x' })) === demo,
    'updating an unknown segment changes nothing',
  );

  demo = withCodeStateUpdated(demo, 's2', 'st1', {
    code: 'one',
    emphasis: '1',
    output: 'out',
    title: 'First',
  });
  demo = withCodeStateAdded(demo, 's2', 'st2');
  const states = () => (demo.segments.find((s) => s.id === 's2') as CodeSegment).states;
  assert(
    states()[1].code === 'one' && states()[1].emphasis === '1',
    'a new state starts from the code and emphasis of the one before it',
  );
  assert(
    states()[1].title === undefined && states()[1].output === undefined,
    'but not its title or output',
  );
  demo = withCodeStateAdded(demo, 's2', 'st3', 'st1');
  assert(
    same(
      states().map((s) => s.id),
      ['st1', 'st3', 'st2'],
    ),
    'a state is added after the one named',
  );
  demo = withCodeStateMoved(demo, 's2', 'st3', 'down');
  assert(
    same(
      states().map((s) => s.id),
      ['st1', 'st2', 'st3'],
    ),
    'a state moves',
  );
  demo = withCodeStateRemoved(demo, 's2', 'st2');
  demo = withCodeStateRemoved(demo, 's2', 'st3');
  const before = demo;
  demo = withCodeStateRemoved(demo, 's2', 'st1');
  assert(
    demo === before && states().length === 1,
    'the last state of a code segment cannot be removed',
  );
  assert(
    withCodeStateAdded(demo, 's1', 'nope') === demo,
    'code edits leave other kinds of segment alone',
  );

  let n = 0;
  const twoStates = withCodeStateAdded(demo, 's2', 'st9');
  const copied = withSegmentDuplicated(twoStates, 's2', {
    segmentId: 'copy',
    nextStateId: () => `new-${n++}`,
  });
  const copy = copied.segments.find((s) => s.id === 'copy') as CodeSegment;
  assert(
    copied.segments.findIndex((s) => s.id === 'copy') ===
      copied.segments.findIndex((s) => s.id === 's2') + 1,
    'a copy sits right after its original',
  );
  assert(
    same(
      copy.states.map((s) => s.id),
      ['new-0', 'new-1'],
    ) && copy.states[0].code === 'one',
    'a copied code segment has its own state ids and the same code',
  );
}

// --- Reading a file --------------------------------------------------------
console.log('=== Reading a file ===');
{
  const round = parseDemosDocument(JSON.parse(JSON.stringify([sampleDemo()])), { 'hash-1': image });
  assert(
    same(round.demos, [sampleDemo()]) && same(round.media, { 'hash-1': image }),
    'a demo survives a round trip unchanged',
  );
  assert(
    same(parseDemosDocument(undefined, undefined), { demos: [], media: {}, feedback: [] }),
    'absent fields read as no demos',
  );

  const messy = parseDemosDocument(
    [
      null,
      { title: 'no id' },
      {
        id: 'd',
        segments: [
          { id: 'a', kind: 'hologram' },
          { id: 'b', kind: 'scenario' },
          { id: 'c', kind: 'code', states: [] },
          { id: 'e', kind: 'slide', layout: 'sideways', body: 7 },
          { id: 'f', kind: 'image', mediaId: 9 },
          'nonsense',
        ],
      },
    ],
    {
      good: { ...image, id: 'good' },
      video: {
        ...image,
        id: 'video',
        mimeType: 'video/mp4',
        dataUrl: 'data:video/mp4;base64,AAAA',
      },
      wrongKey: { ...image, id: 'other' },
      script: { ...image, id: 'script', dataUrl: 'data:text/html;base64,AAAA' },
      remote: { ...image, id: 'remote', dataUrl: 'https://example.com/a.png' },
    },
  );
  assert(
    messy.demos.length === 1 && messy.demos[0].title === 'Untitled demo',
    'a malformed demo is dropped, the rest kept',
  );
  const kinds = messy.demos[0].segments.map((s) => s.kind);
  assert(same(kinds, ['code', 'slide', 'image']), 'unknown and malformed segments are dropped');
  const [code, slide, img] = messy.demos[0].segments;
  assert(
    code.kind === 'code' && code.states.length === 1 && code.language === 'plaintext',
    'a code segment with no states is given one',
  );
  assert(
    slide.kind === 'slide' && slide.layout === 'content' && slide.body === '',
    'slide fields fall back to defaults',
  );
  assert(img.kind === 'image' && img.mediaId === null, 'a bad image reference reads as no image');
  assert(
    same(Object.keys(messy.media), ['good', 'video']),
    'media must be an inline image or video filed under its own id',
  );

  const b: Demo = { ...sampleDemo(), id: 'b', createdAt: '2025-01-01T00:00:00.000Z' };
  const c: Demo = { ...sampleDemo(), id: 'c' };
  assert(
    same(
      sortDemos([sampleDemo(), c, b]).map((d) => d.id),
      ['b', 'c', 'd1'],
    ),
    'demos are listed oldest first, then by id',
  );
  assert(
    same([...referencedMediaIds([sampleDemo()])].sort(), ['hash-1', 'not-here']),
    'the images a demo points at are collected',
  );
}

// --- Media -----------------------------------------------------------------
console.log('=== Media ===');
{
  assert(checkInlineImage('image/png', 10) === null, 'a small PNG is accepted');
  assert(checkInlineImage('image/svg+xml', 10) === 'not-an-image', 'SVG is refused');
  assert(checkInlineImage('video/mp4', 10) === 'not-an-image', 'video is refused');
  assert(
    checkInlineImage('image/png', MAX_INLINE_IMAGE_BYTES) === null,
    'an image at the limit is accepted',
  );
  assert(
    checkInlineImage('image/png', MAX_INLINE_IMAGE_BYTES + 1) === 'too-large',
    'one over it is refused',
  );
  assert(
    formatBytes(512) === '512 B' &&
      formatBytes(2048) === '2 KB' &&
      formatBytes(1024 * 1024) === '1 MB' &&
      formatBytes(1572864) === '1.5 MB',
    'sizes read naturally',
  );

  const bytes = new TextEncoder().encode('abc');
  assert(
    (await hashBytes(bytes)) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    'media is addressed by the SHA-256 of its bytes',
  );
  const made = await createInlineMedia('a.png', 'image/png', bytes);
  assert(
    made.ok &&
      made.media.dataUrl === 'data:image/png;base64,YWJj' &&
      made.media.size === 3 &&
      made.media.id.length === 64,
    'an image becomes an inline entry',
  );
  const again = await createInlineMedia('renamed.png', 'image/png', bytes);
  assert(
    made.ok && again.ok && made.media.id === again.media.id,
    'the same bytes get the same id whatever the name',
  );
  const refused = await createInlineMedia('a.svg', 'image/svg+xml', bytes);
  assert(!refused.ok && refused.reason === 'not-an-image', 'a refused image says why');
}

{
  console.log('=== Output that changes ===');
  const one = '{\n  "sum": 0,\n  "ok": true\n}';
  const two = '{\n  "sum": 3,\n  "ok": true,\n  "took": 4\n}';
  /** What is marked as new in `after`, as the text a reader sees marked. */
  const news = (before: string, after: string) =>
    changedRanges(before, after)
      .map((r) => after.slice(r.from, r.to))
      .join(' | ');
  assert(
    news('{ "something": "nothing" }', '{ "something": "nothing", "else": "here" }') ===
      '"else": "here"',
    'a property added to a line marks only that property, not the comma before it',
  );
  assert(
    news('{\n  "something": "nothing"\n}', '{\n  "something": "nothing",\n  "else": "here"\n}') ===
      '"else": "here"',
    'the same when it is formatted over several lines',
  );
  assert(
    news('{ "something": "nothing" }', '{\n  "something": "nothing"\n}') === '',
    'reformatting alone changes nothing',
  );
  assert(
    news('{"a":1}', '{\n  "a": 1,\n  "b": [1, 2]\n}') === '"b": [1, 2]',
    'even when the formatting changes along with the data',
  );
  assert(
    news(one, two) === '3 | "took": 4',
    'a changed value and an added property are each marked',
  );
  assert(news(one, one) === '', 'identical output has no changes');
  assert(
    news('{ "a": 1, "b": 2 }', '{ "b": 2, "a": 1, "c": 3 }') === '"c": 3',
    'JSON is compared as data: reordering properties is not a change',
  );
  assert(
    news('{ "user": { "name": "Ada" } }', '{ "user": { "name": "Ada", "admin": true } }') ===
      '"admin": true',
    'a property added inside a nested object marks just that property',
  );
  assert(
    news('{ "user": { "name": "Ada" } }', '{ "user": { "name": "Grace" } }') === '"Grace"',
    'a changed value marks the value, not its name',
  );
  assert(
    news('{ "ids": [1, 2] }', '{ "ids": [1, 2, 3] }') === '3',
    'an item added to an array marks that item',
  );
  assert(
    news('[{ "id": 1 }, { "id": 2 }]', '[{ "id": 0 }, { "id": 1 }, { "id": 2 }]') === '{ "id": 0 }',
    'an item added at the front does not mark the ones it pushed along',
  );
  assert(
    news('[{ "id": 1, "ok": false }]', '[{ "id": 1, "ok": true }]') === 'true',
    'an item that changed is compared inside',
  );
  assert(
    news('{ "a": 1 }', '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}') === '"b": { | "c": 2 | }',
    'a new value that spans lines is marked line by line, without its indentation',
  );
  assert(news('{ "a": 1 }', '{ "a": "1" }') === '"1"', 'a value that changed type is a change');
  assert(news('{ "a": 1 }', '[1]') === '[1]', 'as is a document that became another kind');
  assert(news('3', '4') === '4' && news('"a"', '"a"') === '', 'a bare value is compared too');
  assert(
    news('{ "a": 1, }', '{ "a": 1, "b": 2, }') === '"b": 2',
    'output that is not quite JSON falls back to comparing words',
  );
  assert(
    news('GET /users 200', 'GET /users 200\nPOST /users 201') === 'POST /users 201',
    'console output is compared the same way: a new line is marked',
  );
  assert(
    news('status: pending', 'status: done in 4ms') === 'done in 4ms',
    'and so are the words that changed on a line',
  );
  assert(
    news('a\n  b', 'x\n  y').split(' | ').length === 2 && !news('a\n  b', 'x\n  y').includes('\n'),
    'a change never runs across a line break, so indentation is not marked',
  );
  assert(
    news('', 'new') === 'new' && news('old', '') === '',
    'empty output on either side is handled',
  );

  const still = codeFrameAt(null, { code: 'x', output: one }, 1).output;
  assert(
    still?.rows === 4 && still.lines.length === 4 && still.lines.every((l) => l.opacity === 1),
    'output is drawn as lines',
  );
  const mid = codeFrameAt({ code: 'x', output: one }, { code: 'x', output: two }, 0.5).output;
  assert(mid?.reveal === 1, 'output that changes stays revealed');
  assert(mid?.rows === 4.5, `its height grows over the move (${mid?.rows})`);
  const closing = mid?.lines.find((l) => l.text === '}');
  assert(closing?.row === 3.5 && closing.opacity === 1, 'a line both have travels to its new row');
  const end = codeFrameAt({ code: 'x', output: one }, { code: 'x', output: two }, 1).output;
  assert(
    end?.lines
      .filter((l) => l.opacity === 1)
      .map((l) => l.text)
      .join('\n') === two,
    'and it ends as the new output',
  );
  const gone = codeFrameAt({ code: 'x', output: one }, { code: 'x' }, 0.25).output;
  assert(
    gone?.reveal === 0.5 && gone.lines.every((l) => l.source.state === 'before'),
    'output that is leaving keeps its own lines while it goes',
  );

  const read = parseDemo({
    id: 'd',
    title: 'D',
    createdAt: '2026-01-01T00:00:00.000Z',
    segments: [
      {
        id: 's',
        kind: 'code',
        title: '',
        language: 'typescript',
        outputLanguage: 'json',
        outputChanges: true,
        states: [{ id: 'a', code: '' }],
      },
      {
        id: 't',
        kind: 'code',
        title: '',
        language: 'typescript',
        outputLanguage: 7,
        outputChanges: 'yes',
        states: [{ id: 'b', code: '' }],
      },
    ],
  });
  const [withOptions, without] = read?.segments ?? [];
  assert(
    withOptions?.kind === 'code' &&
      withOptions.outputLanguage === 'json' &&
      withOptions.outputChanges === true,
    "a code segment's output language and change marking are read from a file",
  );
  assert(
    without?.kind === 'code' && !('outputLanguage' in without) && !('outputChanges' in without),
    'and anything malformed is left out',
  );
}

{
  console.log('=== Classification, slides with an image, captions and timelines ===');
  const read = parseDemo({
    id: 'x',
    title: 'X',
    createdAt: '2026-01-01T00:00:00.000Z',
    classification: ' cui ',
    segments: [
      {
        id: 's',
        kind: 'slide',
        title: 'Split',
        layout: 'split',
        subtitle: 'Sub',
        body: 'Text',
        mediaId: 'hash-1',
        caption: 'Shown',
      },
      { id: 'i', kind: 'image', title: '', mediaId: 'hash-1', caption: 'Shown' },
      { id: 't', kind: 'timeline', title: 'T', entries: '2024: a\n2025: b', oneAtATime: true },
      { id: 'n', kind: 'slide', title: '', layout: 'split', body: '', mediaId: 'not-here' },
      { id: 'e', kind: 'timeline', title: '', entries: ' ' },
    ],
  })!;
  assert(same(parseDemo(read), read), 'all of it is read back as it was written');
  assert(read.classification === 'CUI', 'a classification is kept in capitals');
  const without = (raw?: unknown) =>
    parseDemo({ id: 'x', title: 'X', createdAt: '', segments: [], classification: raw })!;
  assert(
    !('classification' in without()) && without('').classification === '',
    '"no marking" and nothing chosen stay two different things',
  );
  assert(
    !('classification' in withClassification(read, undefined)) &&
      withClassification(read, '').classification === '',
    'and can both be chosen',
  );
  const shown = planDemoBeats(read, { scenarios, media: { 'hash-1': image } });
  assert(
    same(
      shown.map((b) => [b.kind, b.title]),
      [
        ['slide', 'Split'],
        ['image', 'Image 2'],
        ['timeline', '2024 · a'],
        ['timeline', '2025 · b'],
        ['slide', 'Slide 4'],
        ['placeholder', 'Timeline 5'],
      ],
    ),
    'a timeline taken one at a time is a beat an entry, and an empty one says so',
  );
  assert(new Set(shown.map((b) => b.key)).size === shown.length, 'each beat has its own key');
  assert(
    shown[0].kind === 'slide' &&
      shown[0].media?.id === 'hash-1' &&
      countMissingReferences(shown) === 1,
    'a slide has the image beside its text, and one that is gone is counted',
  );
  assert(
    referencedMediaIds([{ ...read, segments: [read.segments[0]] }]).has('hash-1'),
    'an image only a slide shows is kept',
  );
  const long = Array.from({ length: 14 }, (_, i) => `${2001 + i}: x`).join('\n');
  const paged = planDemoBeats(
    { ...read, segments: [{ id: 't', kind: 'timeline', title: 'T', entries: long }] },
    { scenarios: [], media: {} },
  );
  assert(
    same(
      paged.map((b) => b.title),
      ['T (1 of 3)', 'T (2 of 3)', 'T (3 of 3)'],
    ),
    'a long one goes on to more slides',
  );
}

{
  console.log('=== Dropping a segment somewhere else ===');
  const base = {
    id: 'd',
    title: 'D',
    createdAt: '2026-01-01T00:00:00.000Z',
    segments: ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      kind: 'slide' as const,
      title: id,
      layout: 'content' as const,
      body: '',
    })),
  };
  const order = (to: number, id = 'a') =>
    withSegmentMovedTo(base, id, to)
      .segments.map((x) => x.id)
      .join('');
  assert(order(2) === 'bcad', 'a segment dropped further down lands at that place');
  assert(order(0, 'd') === 'dabc', 'and one dropped at the top becomes the first');
  assert(
    order(3) === 'bcda' && order(99) === 'bcda',
    'the end is the last place, however far past it',
  );
  assert(order(-4, 'c') === 'cabd', 'and the start the first');
  assert(withSegmentMovedTo(base, 'b', 1) === base, 'dropping it where it is changes nothing');
  assert(withSegmentMovedTo(base, 'zz', 1) === base, 'nor does a segment that is not there');
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
