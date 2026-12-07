/**
 * Checks for comments on requirement items. Run with:
 *
 *   npx tsx src/domain/requirements/comments.verify.ts
 */
import * as Y from 'yjs';
import {
  commentCount,
  commentIdsRemovedWith,
  deleteCommentQuestion,
  deleteItemQuestion,
  type ItemComment,
  openThreadCount,
  parseItemComment,
  parseItemComments,
  threadsByItem,
  withCommentAdded,
  withCommentChanged,
  withCommentsMoved,
  withCommentsRemoved,
} from './comments.ts';
import { itemHasGap, normalizeFilter } from './requirementsFilter.ts';
import { toMarkdownDocument } from './requirementsExport.ts';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry.ts';
import type { RequirementsDocument } from './requirementsTypes.ts';
import { createLocalRequirementsStore } from '../../collab/stores/requirementsStore.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore.ts';
import { createUndoController, undoableStore } from '../../collab/stores/undoManager.ts';
import { parseDiagramFile, toDiagramFile } from '../canvas/serialization.ts';
import { aggregateSrdData } from '../srd/srdDataAggregator.ts';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes.ts';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error('FAIL:', msg);
    failures++;
  } else {
    console.log('ok:', msg);
  }
}

const at = (minute: number) => `2026-03-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const thread = (id: string, itemId: string, extra: Partial<ItemComment> = {}): ItemComment => ({
  id,
  itemId,
  text: `Thread ${id}`,
  author: { name: 'Ada' },
  createdAt: at(0),
  kind: 'comment',
  status: 'open',
  ...extra,
});
const reply = (id: string, parentId: string, itemId: string, minute: number): ItemComment => ({
  id,
  itemId,
  parentId,
  text: `Reply ${id}`,
  author: { name: 'Grace' },
  createdAt: at(minute),
});

const comments: ItemComment[] = [
  thread('t1', 'REQ-1', { kind: 'needs-resolution' }),
  reply('r2', 't1', 'REQ-1', 2),
  reply('r1', 't1', 'REQ-1', 1),
  thread('t2', 'REQ-1', { createdAt: at(5) }),
  thread('t3', 'REQ-2', { kind: 'needs-resolution', status: 'resolved' }),
];

console.log('=== A comment ===');
assert(parseItemComment(comments[0])?.kind === 'needs-resolution', 'a thread keeps its kind');
assert(
  parseItemComment({ ...comments[3], kind: undefined, status: undefined })?.kind === 'comment',
  'a thread with no kind is a plain comment',
);
{
  const parsed = parseItemComment({ ...comments[1], kind: 'needs-resolution', status: 'open' });
  assert(
    parsed !== null && !('kind' in parsed) && !('status' in parsed),
    'a reply has no kind or status',
  );
}
assert(parseItemComment({ ...comments[0], text: '   ' }) === null, 'one with no text is not one');
assert(parseItemComment({ ...comments[0], itemId: '' }) === null, 'nor one about no item');
assert(parseItemComment({ ...comments[0], createdAt: 'soon' }) === null, 'nor one with no time');
assert(
  parseItemComment({ ...comments[0], author: { name: '  ' } })?.author.name === 'Someone',
  'an author with no name is Someone',
);
assert(
  parseItemComments([...comments, comments[0], reply('stray', 'gone', 'REQ-1', 3), 7]).length === 5,
  'a list keeps each comment once and drops a reply whose thread is missing',
);
assert(
  parseItemComments([thread('t', 'REQ-1'), reply('r', 't', 'REQ-9', 1)]).length === 1,
  'and a reply about a different item than its thread',
);

console.log('\n=== Threads ===');
const byItem = threadsByItem(comments);
const req1 = byItem.get('REQ-1')!;
assert(req1.map((t) => t.root.id).join() === 't1,t2', 'an item has its threads, oldest first');
assert(req1[0].replies.map((r) => r.id).join() === 'r1,r2', 'each with its replies, oldest first');
assert(req1[0].isOpen && !req1[0].isResolved, 'one that needs resolution starts open');
assert(!req1[1].isOpen && !req1[1].isResolved, 'a plain comment is neither open nor resolved');
assert(byItem.get('REQ-2')![0].isResolved, 'a resolved one is resolved');
assert(commentCount(req1) === 4, 'replies count as comments');
assert(openThreadCount(req1) === 1, 'one thread is waiting');
assert(
  commentIdsRemovedWith(comments, 't1').sort().join() === 'r1,r2,t1',
  'removing a thread removes its replies',
);
assert(commentIdsRemovedWith(comments, 'r1').join() === 'r1', 'removing a reply removes only it');
assert(
  deleteItemQuestion('REQ-1', 4) ===
    'Delete REQ-1? Its 4 comments will be deleted with it and cannot be brought back.',
  'deleting an item with comments says what goes with it',
);
assert(
  deleteCommentQuestion(req1[0], 't1') ===
    'Delete this thread? Its 2 replies will be deleted with it and cannot be brought back.',
  'and so does deleting a thread',
);
assert(
  deleteCommentQuestion(req1[0], 'r1') === 'Delete this reply? It cannot be brought back.',
  'a reply is asked about on its own',
);

const empty: RequirementsDocument = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  categories: [],
  items: [
    { id: 'REQ-1', typeId: 'requirement', title: 'Fast', body: 'Body.' },
    { id: 'REQ-2', typeId: 'requirement', title: 'Safe', body: 'Body.' },
  ],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  relationships: [],
  nextSequence: { requirement: 3 },
};

console.log('\n=== In a document ===');
{
  let doc = empty;
  for (const comment of comments) doc = withCommentAdded(doc, comment);
  assert(doc.comments?.length === 5, 'comments are added');
  assert(withCommentAdded(doc, comments[0]) === doc, 'one already there is kept');
  assert(
    withCommentAdded(doc, reply('x', 'gone', 'REQ-1', 9)) === doc &&
      withCommentAdded(doc, reply('x', 'r1', 'REQ-1', 9)) === doc,
    'a reply to no thread, or to a reply, is not added',
  );
  const resolved = withCommentChanged(doc, 't1', { status: 'resolved' });
  assert(resolved.comments?.find((c) => c.id === 't1')?.status === 'resolved', 'a thread resolves');
  const again = withCommentChanged(resolved, 't1', { kind: 'needs-resolution' });
  assert(
    again.comments?.find((c) => c.id === 't1')?.status === 'open',
    'one made to need resolution starts open',
  );
  assert(
    withCommentChanged(doc, 'r1', { status: 'resolved' }).comments?.find((c) => c.id === 'r1')
      ?.status === undefined,
    'a reply is not resolved',
  );
  const moved = withCommentsMoved(doc, 'REQ-1', 'TICKET-1');
  assert(
    moved.comments?.filter((c) => c.itemId === 'TICKET-1').length === 4,
    "an item's comments follow it to its new id",
  );
  const none = withCommentsRemoved(
    doc,
    comments.map((c) => c.id),
  );
  assert(!('comments' in none), 'a document left with none has no comments key');
}

console.log('\n=== Stored ===');
for (const [name, make] of [
  ['local', () => createLocalRequirementsStore(empty)],
  [
    'Yjs',
    () => {
      const ydoc = new Y.Doc();
      seedYjsRequirementsDoc(ydoc, empty);
      return createYjsRequirementsStore(ydoc);
    },
  ],
] as const) {
  const store = make();
  assert(!('comments' in store.getSnapshot()), `${name}: a document with none has no key for them`);
  let notified = 0;
  const stop = store.subscribe(() => notified++);
  for (const comment of comments) store.addComment(comment);
  assert(
    store.getSnapshot().comments?.length === 5 && notified > 0,
    `${name}: comments are added, and the view is told`,
  );
  store.addComment(reply('x', 'gone', 'REQ-1', 9));
  assert(store.getSnapshot().comments?.length === 5, `${name}: a reply to no thread is not`);
  store.updateComment('t1', { status: 'resolved' });
  assert(
    store.getSnapshot().comments?.find((c) => c.id === 't1')?.status === 'resolved',
    `${name}: a thread resolves`,
  );
  store.moveComments('REQ-2', 'TICKET-7');
  assert(
    store.getSnapshot().comments?.find((c) => c.id === 't3')?.itemId === 'TICKET-7',
    `${name}: comments follow an item to its new id`,
  );
  store.removeComments(commentIdsRemovedWith(store.getSnapshot().comments ?? [], 't1'));
  assert(
    store
      .getSnapshot()
      .comments?.map((c) => c.id)
      .sort()
      .join() === 't2,t3',
    `${name}: a thread is removed with its replies`,
  );
  stop();
  store.destroy();
}
{
  // Two people commenting at once both keep theirs.
  const a = new Y.Doc();
  seedYjsRequirementsDoc(a, empty);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const storeA = createYjsRequirementsStore(a);
  const storeB = createYjsRequirementsStore(b);
  storeA.addComment(thread('from-a', 'REQ-1'));
  storeB.addComment(thread('from-b', 'REQ-1', { createdAt: at(1) }));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  assert(
    storeA
      .getSnapshot()
      .comments?.map((c) => c.id)
      .join() === 'from-a,from-b' &&
      JSON.stringify(storeA.getSnapshot().comments) ===
        JSON.stringify(storeB.getSnapshot().comments),
    'two people commenting at once both keep theirs, in the same order',
  );
  storeA.destroy();
  storeB.destroy();
}
{
  // Not an undo step: Ctrl+Z after commenting takes back the edit before it.
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, empty);
  const undo = createUndoController(ydoc);
  const store = undoableStore(createYjsRequirementsStore(ydoc), undo);
  store.updateItem('REQ-1', { title: 'Faster' });
  store.addComment(thread('kept', 'REQ-1'));
  store.removeComments([]);
  undo.undo();
  const after = store.getSnapshot();
  assert(
    after.items[0].title === 'Fast' && after.comments?.length === 1,
    'undo takes back the edit and leaves the comment',
  );
  store.removeComments(['kept']);
  undo.undo();
  undo.redo();
  assert(!('comments' in store.getSnapshot()), 'and does not bring back a deleted comment');
  store.destroy();
}

console.log('\n=== Saved, and not exported ===');
{
  let doc = empty;
  for (const comment of comments) doc = withCommentAdded(doc, comment);
  const file = toDiagramFile('Doc', [], [], [], doc, [], EMPTY_TEAM_DOCUMENT);
  const loaded = parseDiagramFile(JSON.stringify(file)).requirements;
  assert(
    JSON.stringify(loaded.comments) === JSON.stringify(parseItemComments(comments)),
    'comments kept in the document survive a save and a load',
  );
  const without = parseDiagramFile(
    JSON.stringify(toDiagramFile('Doc', [], [], [], empty, [], EMPTY_TEAM_DOCUMENT)),
  ).requirements;
  assert(!('comments' in without), 'a file with none gains no key for them');
  assert(!toMarkdownDocument('Doc', doc).includes('Thread t1'), 'the Markdown export has none');
  assert(
    !JSON.stringify(aggregateSrdData({ title: 'Doc', doc, programIncrements: [] })).includes(
      'Thread t1',
    ),
    'nor does the SRD',
  );
}

console.log('\n=== Filtered ===');
{
  const context = { doc: empty, openCommentItemIds: new Set(['REQ-1']) };
  assert(
    itemHasGap(empty.items[0], 'unresolved-comments', context) &&
      !itemHasGap(empty.items[1], 'unresolved-comments', context),
    'items with something unresolved can be shown on their own',
  );
  assert(
    !itemHasGap(empty.items[0], 'unresolved-comments', { doc: empty }),
    'without comments nothing counts as unresolved',
  );
  assert(
    normalizeFilter({ gaps: ['unresolved-comments'] }).gaps?.join() === 'unresolved-comments',
    'the filter is remembered',
  );
}

if (failures > 0) console.error(`\n${failures} assertion(s) failed`);
else console.log('\nAll comment checks passed.');
