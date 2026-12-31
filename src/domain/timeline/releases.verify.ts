/**
 * Releases: what ships in them, delivered, and found in.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/releases.verify.ts
 */
import * as Y from 'yjs';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import {
  EMPTY_REQUIREMENTS_DOCUMENT,
  type RequirementItem,
  type RequirementsDocument,
} from '../requirements/requirementsTypes';
import { DEFAULT_WORKFLOW } from '../requirements/workflow';
import { createLocalMilestonesStore } from '../../collab/stores/milestonesStore';
import { createYjsMilestonesStore } from '../../collab/stores/yjsMilestonesStore';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore';
import type { Milestone } from './milestones';
import {
  buildReleaseIndex,
  doneWithoutRelease,
  epicDelivery,
  isDelivered,
  isShipped,
  NO_RELEASE,
  parseReleaseDemoNotes,
  parseShippedAt,
  releaseAfter,
  releaseOutline,
  releaseOutlineMarkdown,
  releasesOf,
  summarizeRelease,
  withDemoNote,
} from './releases';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const marker = (id: string, patch: Partial<Milestone> = {}): Milestone => ({
  id,
  type: 'release',
  name: id,
  scheduledAt: '2026-04-01',
  ...patch,
});
const item = (id: string, patch: Partial<RequirementItem> = {}): RequirementItem => ({
  id,
  typeId: 'ticket',
  title: id,
  body: '',
  status: 'todo',
  ...patch,
});
const done = (at: string) => [
  { id: `h-${at}`, at, field: 'status' as const, from: 'in-progress', to: 'done' },
];
const under = (parent: string, child: string) => ({
  id: `${parent}>${child}`,
  typeId: 'parent-of',
  fromItemId: parent,
  toItemId: child,
});

const releases = [
  marker('r2', { name: 'Two', scheduledAt: '2026-05-01' }),
  marker('r1', {
    name: 'One',
    version: 'v1.0',
    scheduledAt: '2026-04-01',
    shippedAt: '2026-04-03',
  }),
  marker('freeze', { type: 'code-freeze', shippedAt: '2026-04-01' }),
];
const doc: RequirementsDocument = {
  ...EMPTY_REQUIREMENTS_DOCUMENT,
  itemTypes: BUILT_IN_ITEM_TYPES,
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  items: [
    item('E1', { typeId: 'epic', releaseId: 'r1' }),
    item('T1', { status: 'done', points: 3, history: done('2026-04-01T10:00:00.000Z') }),
    item('T2', { status: 'done', points: 5, history: done('2026-03-24T10:00:00.000Z') }),
    item('T3', { status: 'in-progress', points: 2 }),
    item('T4', { status: 'done', releaseId: 'r2' }),
    item('T5', { status: 'done', releaseId: NO_RELEASE }),
    item('T6', { status: 'done' }),
    item('T7', { status: 'todo', releaseId: 'gone', foundInReleaseId: 'r1' }),
    item('T8', { status: 'done', releaseId: 'r1' }),
    item('R1', { typeId: 'requirement', releaseId: 'r1' }),
  ],
  relationships: [
    under('E1', 'T1'),
    under('E1', 'T2'),
    under('E1', 'T3'),
    under('E1', 'T4'),
    under('E1', 'T5'),
  ],
};
const byId = (id: string) => doc.items.find((candidate) => candidate.id === id)!;
const index = buildReleaseIndex(doc, releases);
const W = DEFAULT_WORKFLOW;

assert(
  releasesOf(releases)
    .map((r) => r.id)
    .join() === 'r1,r2',
  'the releases are the release markers, soonest first',
);
assert(
  isShipped(releases[1]) && !isShipped(releases[0]) && !isShipped(releases[2]),
  'a release has shipped once it has a shipped date; no other marker ships',
);
assert(
  parseShippedAt('2026-04-03') === '2026-04-03' &&
    parseShippedAt('April') === undefined &&
    parseShippedAt(5) === undefined,
  'a shipped date is a day',
);
assert(
  index.releaseOf(byId('T1'))?.id === 'r1' && index.sourceOf(byId('T1')) === 'epic',
  'a ticket that names no release takes its epic’s target',
);
assert(
  index.releaseOf(byId('T4'))?.id === 'r2' && index.sourceOf(byId('T4')) === 'own',
  'one that names its own ships in that',
);
assert(
  index.releaseOf(byId('T5')) === undefined && index.isExcluded(byId('T5')),
  'and one said to ship in none ships in none, whatever its epic says',
);
assert(
  index.releaseOf(byId('T7')) === undefined && !index.isExcluded(byId('T7')),
  'a release that no longer exists is no release',
);
assert(
  isDelivered(index, W, byId('T1')) &&
    !isDelivered(index, W, byId('T3')) &&
    !isDelivered(index, W, byId('T4')) &&
    !isDelivered(index, W, byId('T6')),
  'delivered is done and in a shipped release: not open work, not a release still to ship, not no release',
);

const one = summarizeRelease(doc, index, W, releases[1]);
assert(
  one.items.map((i) => i.id).join() === 'T1,T2,T3,T8' &&
    one.done.length === 3 &&
    one.points === 10 &&
    one.donePoints === 8,
  'a release holds the work that ships in it, and nothing that is not work',
);
assert(
  one.shipped && one.open.map((i) => i.id).join() === 'T3',
  'work still open when its release has shipped is flagged',
);
assert(
  one.waited?.counted === 2 && one.waited.longest === 10 && one.waited.median === 6,
  `done to shipped is counted over the work whose history says when (${JSON.stringify(one.waited)})`,
);
assert(one.foundIn.map((i) => i.id).join() === 'T7', 'and it lists what was found in it');
const two = summarizeRelease(doc, index, W, releases[0]);
assert(!two.shipped && two.waited === undefined, 'a release still to ship has no wait to report');

assert(
  doneWithoutRelease(doc, index, W)
    .map((i) => i.id)
    .join() === 'T6',
  'done work with no release is listed, less what was said to ship in none',
);

const delivery = epicDelivery(index, W, byId('E1'));
assert(
  delivery.total === 5 &&
    delivery.closed === 4 &&
    delivery.releasing === 4 &&
    delivery.delivered === 2 &&
    !delivery.complete &&
    !delivery.isDelivered &&
    delivery.releases.map((r) => r.id).join() === 'r1,r2',
  `an epic says how much of its work has shipped, across its releases (${JSON.stringify({ ...delivery, releases: undefined })})`,
);
{
  const finished: RequirementsDocument = {
    ...doc,
    items: doc.items.map((i) => (i.id === 'T3' ? { ...i, status: 'done' } : i)),
  };
  const before = epicDelivery(buildReleaseIndex(finished, releases), W, byId('E1'));
  assert(
    before.complete && !before.isDelivered,
    'it is complete when all its work is closed, and not delivered while a release of it is to ship',
  );
  const shipped = releases.map((r) => (r.id === 'r2' ? { ...r, shippedAt: '2026-05-02' } : r));
  const after = epicDelivery(buildReleaseIndex(finished, shipped), W, byId('E1'));
  assert(
    after.isDelivered && after.delivered === 4,
    'and delivered when all of it that has a release is delivered',
  );
}

// --- The release demo ---------------------------------------------------------------
{
  const noted = releases.map((r) =>
    r.id === 'r1'
      ? {
          ...r,
          demoNotes: withDemoNote(withDemoNote(undefined, 'E1', { note: 'Show the cart.' }), 'E1', {
            demoId: 'd1',
          }),
        }
      : r,
  );
  const outline = releaseOutline(doc, buildReleaseIndex(doc, noted), W, noted[1]);
  const [epic, other] = outline.sections;
  assert(
    outline.sections.length === 2 && epic.epic?.id === 'E1' && other.epic === null,
    'the outline of a release goes epic by epic, then the work under none',
  );
  assert(
    epic.shipped.map((i) => i.id).join() === 'T1,T2' &&
      epic.slipped.map((i) => i.id).join() === 'T3' &&
      other.shipped.map((i) => i.id).join() === 'T8',
    'each says what shipped and what slipped',
  );
  assert(
    epic.note?.note === 'Show the cart.' && epic.note.demoId === 'd1' && other.note === undefined,
    'and carries the note and the demo written for it',
  );
  const markdown = releaseOutlineMarkdown(outline);
  assert(
    markdown.startsWith('# One v1.0\n\nShipped 2026-04-03.') &&
      markdown.includes('## E1\n\nShow the cart.\n\n**Shipped**\n\n- T1 T1\n- T2 T2') &&
      markdown.includes('**Slipped**\n\n- T3 T3') &&
      markdown.includes('## Other work'),
    'the outline can be had as Markdown',
  );
  const after = releaseOutline(doc, buildReleaseIndex(doc, noted), W, noted[0]);
  assert(
    releaseOutlineMarkdown(outline, after).endsWith(
      "## What's next: Two\n\nPlanned for 2026-05-01. Not shipped yet.\n\n**In it**\n\n- T4 T4\n",
    ) && !markdown.includes('next'),
    'with what is in the release after it, when that is asked for',
  );
  assert(
    Object.keys(withDemoNote(noted[1].demoNotes, 'E1', { note: '', demoId: '' })).length === 0 &&
      parseReleaseDemoNotes({ E1: { note: 5 }, E2: 'x', E3: { note: 'Kept' } })?.E3.note ===
        'Kept' &&
      Object.keys(parseReleaseDemoNotes({ E1: { note: 5 }, E3: { note: 'Kept' } })!).length === 1,
    'a note taken back is gone, and notes from a file are read with care',
  );
  for (const [name, make] of [
    ['local', () => createLocalMilestonesStore([])],
    ['shared', () => createYjsMilestonesStore(new Y.Doc())],
  ] as const) {
    const store = make();
    const id = store.addMilestone({ type: 'release', name: 'Beta', scheduledAt: '2026-04-01' });
    store.updateMilestone(id, { demoNotes: { E1: { note: 'Say hello' } } });
    store.updateMilestone(id, { shippedAt: '2026-04-02' });
    assert(
      store.getSnapshot()[0].demoNotes?.E1.note === 'Say hello',
      `${name}: a release keeps its demo notes`,
    );
  }
}

// --- The release after ---------------------------------------------------------------
{
  const after = (list: Milestone[], id = 'a') =>
    releaseAfter(
      list,
      list.find((m) => m.id === id)!,
    )?.id;
  const at = (id: string, version: string | undefined, scheduledAt: string) =>
    marker(id, { ...(version ? { version } : {}), scheduledAt });
  assert(
    after([
      at('a', '1.9.0', '2026-01-01'),
      at('b', '2.0', '2026-02-01'),
      at('c', 'v1.10.0', '2026-03-01'),
      at('d', '1.8.5', '2026-01-15'),
    ]) === 'c',
    'the release after is the next version up, whatever the dates say',
  );
  assert(
    after([
      at('a', '1.4.0-beta.2', '2026-01-01'),
      at('b', '1.4.0', '2026-01-03'),
      at('c', '1.4.0-beta.10', '2026-01-04'),
      at('d', '1.4.0-beta.1', '2026-01-05'),
    ]) === 'c' &&
      after([at('a', '1.4.0', '2026-01-01'), at('b', '1.4.0-rc.1', '2026-02-01')]) === undefined,
    'a version comes after what led up to it',
  );
  assert(
    after([
      at('a', undefined, '2026-02-01'),
      at('b', undefined, '2026-04-01'),
      at('c', '1.0', '2026-03-01'),
      at('d', '0.9', '2026-01-01'),
    ]) === 'c' &&
      after([
        at('a', '2.0', '2026-02-01'),
        at('b', '1.0', '2026-03-01'),
        at('c', undefined, '2026-04-01'),
      ]) === 'c' &&
      after([at('a', '2.0', '2026-02-01'), at('b', '1.0', '2026-03-01')]) === undefined,
    'without versions to go by it is the next by date, and never a lower version',
  );
}

// --- Kept by the stores and in a file ----------------------------------------------
for (const [name, make] of [
  ['local', () => createLocalMilestonesStore([])],
  [
    'shared',
    () => {
      const ydoc = new Y.Doc();
      return createYjsMilestonesStore(ydoc);
    },
  ],
] as const) {
  const store = make();
  const id = store.addMilestone({ type: 'release', name: 'Beta', scheduledAt: '2026-04-01' });
  store.updateMilestone(id, { shippedAt: '2026-04-02' });
  const shippedNow = store.getSnapshot()[0];
  store.updateMilestone(id, { name: 'Beta 2' });
  const renamed = store.getSnapshot()[0];
  store.updateMilestone(id, { shippedAt: undefined });
  assert(
    shippedNow.shippedAt === '2026-04-02' &&
      renamed.shippedAt === '2026-04-02' &&
      !isShipped(store.getSnapshot()[0]),
    `${name}: a release is marked shipped, stays so through other changes, and can be unmarked`,
  );
}
{
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, doc);
  const store = createYjsRequirementsStore(ydoc);
  const read = (id: string) => store.getSnapshot().items.find((i) => i.id === id)!;
  store.updateItem('T6', { releaseId: 'r2', foundInReleaseId: 'r1' });
  const set = read('T6');
  store.updateItem('T6', { releaseId: undefined });
  assert(
    read('T4').releaseId === 'r2' &&
      read('T7').foundInReleaseId === 'r1' &&
      set.releaseId === 'r2' &&
      set.foundInReleaseId === 'r1' &&
      read('T6').releaseId === undefined &&
      !('releaseId' in read('T1')),
    'shared: an item keeps its release and the one it was found in, and can be given none',
  );
}

console.log(failures === 0 ? '\nAll release checks passed.' : `\n${failures} failed.`);
