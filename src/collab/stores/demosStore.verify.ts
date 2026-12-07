/**
 * Verification for demos in the document (yjsDemosStore.ts): reading and
 * writing, images, merging, undo, files, and copies of a document.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/stores/demosStore.verify.ts
 */
import * as Y from 'yjs';
import { createYjsDemosStore, DEMO_MEDIA_MAP, DEMOS_MAP, seedYjsDemos } from './yjsDemosStore.ts';
import { createUndoController, undoableStore } from './undoManager.ts';
import type { Demo, DemoMedia } from '../../domain/demos/demoTypes.ts';
import type { FeedbackItem } from '../../domain/demos/feedback.ts';
import { parseDiagramFile, toDiagramFile } from '../../domain/canvas/serialization.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes.ts';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes.ts';
import { replaceDocumentContents, seedDocument } from '../sync/localDocument.ts';
import { readDocumentContents, rebaseDocument } from '../sync/rebase.ts';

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

/** Exchanges every update between two documents, as a provider would. */
function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

const media = (id: string): DemoMedia => ({
  id,
  name: `${id}.png`,
  mimeType: 'image/png',
  size: 4,
  dataUrl: 'data:image/png;base64,AAAA',
});

const demo = (
  id: string,
  mediaId: string | null = null,
  createdAt = '2026-01-01T00:00:00.000Z',
): Demo => ({
  id,
  title: `Demo ${id}`,
  createdAt,
  segments: [
    { id: `${id}-slide`, kind: 'slide', title: 'Hello', layout: 'content', body: 'Body' },
    { id: `${id}-image`, kind: 'image', title: '', mediaId },
  ],
});

const fileWith = (demos?: Parameters<typeof toDiagramFile>[9]) =>
  toDiagramFile(
    'T',
    [],
    [],
    [],
    EMPTY_REQUIREMENTS_DOCUMENT,
    [],
    EMPTY_TEAM_DOCUMENT,
    [],
    undefined,
    demos,
  );

console.log('=== 1. A fresh document has no demos and stores nothing ===');
{
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  const snap = store.getSnapshot();
  assert(snap.demos.length === 0 && Object.keys(snap.media).length === 0, 'no demos, no images');
  assert(store.getSnapshot() === snap, 'snapshot identity is stable without changes');
  assert(
    doc.getMap(DEMOS_MAP).size === 0 && doc.getMap(DEMO_MEDIA_MAP).size === 0,
    'nothing is stored',
  );
  store.destroy();
}

console.log('=== 2. Writing and reading ===');
{
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  let notified = 0;
  const off = store.subscribe(() => notified++);

  store.setDemo(demo('b', null, '2026-02-01T00:00:00.000Z'));
  store.setDemo(demo('a', 'm1'), [media('m1')]);
  const snap = store.getSnapshot();
  assert(snap.demos.map((d) => d.id).join() === 'a,b', 'demos are listed oldest first');
  assert(Object.keys(snap.media).join() === 'm1', 'an image is stored with the demo that shows it');
  assert(notified === 2, 'each write notifies once, image included');

  const before = store.getSnapshot();
  store.setDemo({ ...demo('a', 'm1'), title: 'Renamed' });
  assert(store.getSnapshot() !== before, 'a change gives a new snapshot');
  assert(store.getSnapshot().demos[0].title === 'Renamed', 'a demo with the same id is replaced');
  assert(store.getSnapshot().media.m1 !== undefined, 'its image is kept');

  store.setDemo(demo('a', 'm2'), [media('m2')]);
  assert(
    Object.keys(store.getSnapshot().media).join() === 'm2',
    'an image no demo shows any more is removed',
  );

  store.setDemo(demo('b', 'm2', '2026-02-01T00:00:00.000Z'));
  store.deleteDemo('a');
  assert(
    store
      .getSnapshot()
      .demos.map((d) => d.id)
      .join() === 'b',
    'a demo is deleted',
  );
  assert(
    store.getSnapshot().media.m2 !== undefined,
    'an image another demo still shows survives that',
  );
  store.deleteDemo('b');
  assert(
    Object.keys(store.getSnapshot().media).length === 0,
    'and goes with the last demo that shows it',
  );

  const count = notified;
  store.deleteDemo('nope');
  assert(notified === count, 'deleting an unknown demo changes nothing');

  off();
  store.destroy();
  doc.getMap(DEMOS_MAP).set('x', demo('x'));
  assert(notified === count, 'a destroyed store stops listening');
}

console.log('=== 3. What another build wrote is read defensively ===');
{
  const doc = new Y.Doc();
  doc.getMap(DEMOS_MAP).set('bad', 'not a demo');
  doc.getMap(DEMOS_MAP).set('ok', { id: 'ok', segments: [{ id: 's', kind: 'hologram' }] });
  doc.getMap(DEMO_MEDIA_MAP).set('wrong-key', media('other'));
  const store = createYjsDemosStore(doc);
  const snap = store.getSnapshot();
  assert(
    snap.demos.length === 1 && snap.demos[0].segments.length === 0,
    'malformed entries are dropped',
  );
  assert(Object.keys(snap.media).length === 0, 'an image filed under the wrong id is ignored');
  store.destroy();
}

console.log('=== 4. Two people ===');
{
  const a = new Y.Doc();
  const b = new Y.Doc();
  const storeA = createYjsDemosStore(a);
  const storeB = createYjsDemosStore(b);
  let notifiedB = 0;
  storeB.subscribe(() => notifiedB++);

  storeA.setDemo(demo('one', 'm1'), [media('m1')]);
  sync(a, b);
  assert(
    storeB.getSnapshot().demos.length === 1 && storeB.getSnapshot().media.m1 !== undefined,
    'a demo and its image arrive together',
  );
  assert(notifiedB > 0, 'the other side is told');

  // Different demos, edited at the same moment.
  storeA.setDemo({ ...demo('one', 'm1'), title: 'Edited by A' });
  storeB.setDemo(demo('two', null, '2026-03-01T00:00:00.000Z'));
  sync(a, b);
  const titles = (s: typeof storeA) =>
    s
      .getSnapshot()
      .demos.map((d) => d.title)
      .join('|');
  assert(
    titles(storeA) === 'Edited by A|Demo two' && titles(storeA) === titles(storeB),
    'edits to different demos both survive',
  );

  // The same demo, edited at the same moment: one of the two wins, whole.
  storeA.setDemo({ ...demo('one', 'm1'), title: 'A wins?' });
  storeB.setDemo({ ...demo('one', 'm1'), title: 'B wins?' });
  sync(a, b);
  const winner = storeA.getSnapshot().demos[0].title;
  assert(titles(storeA) === titles(storeB), 'both sides agree after editing the same demo');
  assert(
    winner === 'A wins?' || winner === 'B wins?',
    'and hold one of the two versions, not a mixture',
  );
  storeA.destroy();
  storeB.destroy();
}

console.log('=== 5. Undo ===');
{
  const doc = new Y.Doc();
  const undo = createUndoController(doc, { captureTimeout: 0 });
  const store = undoableStore(createYjsDemosStore(doc), undo);
  store.setDemo(demo('a', 'm1'), [media('m1')]);
  assert(undo.canUndo(), 'adding a demo can be undone');
  undo.undo();
  assert(
    store.getSnapshot().demos.length === 0 && Object.keys(store.getSnapshot().media).length === 0,
    'one undo takes back the demo and its image',
  );
  undo.redo();
  assert(
    store.getSnapshot().demos.length === 1 && store.getSnapshot().media.m1 !== undefined,
    'redo brings both back',
  );

  store.setDemo(demo('a', null));
  assert(
    store.getSnapshot().media.m1 === undefined,
    'removing the image from the demo removes it from the document',
  );
  undo.undo();
  assert(
    store.getSnapshot().media.m1 !== undefined &&
      store.getSnapshot().demos[0].segments[1].kind === 'image',
    'undo restores the image with the segment',
  );

  store.deleteDemo('a');
  undo.undo();
  assert(store.getSnapshot().demos.length === 1, 'deleting a demo can be undone');

  undo.setReadOnly(true);
  store.setDemo({ ...demo('a', 'm1'), title: 'Viewer edit' });
  assert(store.getSnapshot().demos[0].title === 'Demo a', 'a read-only document refuses the edit');
  undo.destroy();
}

console.log('=== 6. Seeding ===');
{
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  store.setDemo({ ...demo('a', 'm1'), title: 'Mine' }, [media('m1')]);
  seedYjsDemos(doc, {
    demos: [demo('a', 'm1'), demo('b', 'm2')],
    media: { m1: media('m1'), m2: media('m2') },
    feedback: [],
  });
  const snap = store.getSnapshot();
  assert(
    snap.demos.find((d) => d.id === 'a')?.title === 'Mine',
    'seeding leaves a demo the document already has',
  );
  assert(
    snap.demos.length === 2 && snap.media.m2 !== undefined,
    'and adds the ones it lacks, with their images',
  );
  const state = Y.encodeStateAsUpdate(doc).byteLength;
  seedYjsDemos(doc, snap);
  assert(Y.encodeStateAsUpdate(doc).byteLength === state, 'seeding twice writes nothing');
  store.destroy();
}

console.log('=== 7. Files ===');
{
  const plain = fileWith();
  assert(
    !('demos' in plain) && !('demoMedia' in plain),
    'a document with no demos writes neither field',
  );
  assert(
    !('demos' in fileWith({ demos: [], media: { m1: media('m1') }, feedback: [] })),
    'nor does one with images but no demos',
  );

  const file = fileWith({
    demos: [demo('a', 'm1'), demo('b')],
    media: { m1: media('m1'), stray: media('stray') },
    feedback: [],
  });
  assert(file.demos?.length === 2, 'demos are written');
  assert(
    Object.keys(file.demoMedia ?? {}).join() === 'm1',
    'only the images a demo shows are written',
  );

  const parsed = parseDiagramFile(JSON.stringify(file));
  assert(same(parsed.demos, file.demos), 'demos survive a save and load');
  assert(same(parsed.demoMedia, file.demoMedia), 'so do their images');
  const reparsed = parseDiagramFile(JSON.stringify(plain));
  assert(
    reparsed.demos === undefined && reparsed.demoMedia === undefined,
    'a file without demos loads without them',
  );

  const doc = new Y.Doc();
  seedDocument(doc, parsed);
  const contents = readDocumentContents(doc);
  assert(
    contents.demos.demos.length === 2 && contents.demos.media.m1 !== undefined,
    'a file seeds its demos into a document',
  );

  replaceDocumentContents(
    doc,
    parseDiagramFile(JSON.stringify(fileWith({ demos: [demo('c')], media: {}, feedback: [] }))),
  );
  const replaced = readDocumentContents(doc).demos;
  assert(
    replaced.demos.map((d) => d.id).join() === 'c' && Object.keys(replaced.media).length === 0,
    "loading a file replaces the document's demos and images",
  );

  replaceDocumentContents(doc, parseDiagramFile(JSON.stringify(plain)));
  assert(
    readDocumentContents(doc).demos.demos.length === 0,
    'loading a file without demos leaves none behind',
  );
}

console.log('=== 8. A copy of the document keeps its demos ===');
{
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  store.setDemo(demo('a', 'm1'), [media('m1')]);
  for (let i = 0; i < 20; i++) store.setDemo({ ...demo('a', 'm1'), title: `Edit ${i}` });
  const rebased = rebaseDocument(doc);
  const copy = readDocumentContents(rebased.doc).demos;
  assert(
    copy.demos[0].title === 'Edit 19' && copy.media.m1 !== undefined,
    'a rebased document has the same demos and images',
  );
  store.destroy();
}

console.log('=== 9. Feedback kept in the document ===');
{
  const said = (id: string, at: string, text = 'Too fast'): FeedbackItem => ({
    id,
    text,
    author: { name: 'Vic' },
    createdAt: at,
    place: {
      demoId: 'a',
      beatKey: 's1',
      beatIndex: 0,
      demoTitle: 'A',
      segmentTitle: 'Intro',
      beatTitle: 'Intro',
      subject: { kind: 'slide', segmentId: 's1' },
    },
    status: 'open',
  });
  const doc = new Y.Doc();
  const store = createYjsDemosStore(doc);
  let told = 0;
  store.subscribe(() => told++);
  store.addFeedback(said('f2', '2026-01-02T00:00:00.000Z'));
  store.addFeedback(said('f1', '2026-01-01T00:00:00.000Z'));
  assert(
    store
      .getSnapshot()
      .feedback.map((item) => item.id)
      .join() === 'f1,f2' && told === 2,
    'feedback is kept, oldest first, and listeners are told',
  );
  store.addFeedback(said('f1', '2026-01-01T00:00:00.000Z', 'Replaced'));
  assert(
    store.getSnapshot().feedback[0].text === 'Too fast',
    'an item already there is not replaced by another with its id',
  );
  store.updateFeedback('f1', { status: 'resolved' });
  store.updateFeedback('f1', { requirementId: 'REQ-3' });
  const [first] = store.getSnapshot().feedback;
  assert(
    first.status === 'resolved' && first.requirementId === 'REQ-3',
    'an item is resolved and linked to a requirement, each without undoing the other',
  );
  store.updateFeedback('f1', { requirementId: null });
  assert(
    !('requirementId' in store.getSnapshot().feedback[0]),
    'and the link can be taken away again',
  );
  store.updateFeedback('nope', { status: 'resolved' });
  store.removeFeedback('f2');
  assert(store.getSnapshot().feedback.length === 1, 'an item is removed; one not there is ignored');

  // Two people at once: each keeps theirs.
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  const theirs = createYjsDemosStore(other);
  store.addFeedback(said('mine', '2026-02-01T00:00:00.000Z'));
  theirs.addFeedback(said('theirs', '2026-02-02T00:00:00.000Z'));
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  assert(
    store.getSnapshot().feedback.length === 3 && theirs.getSnapshot().feedback.length === 3,
    'two people leaving feedback at the same moment both keep theirs',
  );

  // What another build or person wrote is read defensively.
  doc.getMap('demoFeedback').set('bad', { id: 'bad', text: '', place: null });
  doc.getMap('demoFeedback').set('misfiled', said('elsewhere', '2026-03-01T00:00:00.000Z'));
  assert(
    store.getSnapshot().feedback.length === 3,
    'a malformed item, or one filed under another id, is not shown',
  );

  // Files.
  store.setDemo(demo('a'));
  const file = fileWith(store.getSnapshot());
  assert(file.demoFeedback?.length === 3, 'feedback is saved in the file with the demos');
  const reread = parseDiagramFile(JSON.stringify(file));
  assert(
    JSON.stringify(reread.demoFeedback) === JSON.stringify(file.demoFeedback),
    'and reads back as it was written',
  );
  const reopened = new Y.Doc();
  seedDocument(reopened, reread);
  assert(
    createYjsDemosStore(reopened).getSnapshot().feedback.length === 3,
    'opening the file brings the feedback back',
  );
  seedDocument(reopened, reread);
  assert(
    createYjsDemosStore(reopened).getSnapshot().feedback.length === 3,
    'and doing so twice does not double it',
  );
  assert(
    !('demoFeedback' in fileWith({ demos: [demo('a')], media: {}, feedback: [] })),
    'a document with no feedback gains no key in its file',
  );
  const { doc: copy } = rebaseDocument(doc);
  assert(
    readDocumentContents(copy).demos.feedback.length === 3,
    'a copy of the document keeps its feedback',
  );
  store.destroy();
  theirs.destroy();
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
