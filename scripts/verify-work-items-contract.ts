/**
 * The work item store's contract, against both implementations.
 *
 * store/src/workItems.ts (in memory) and store/src/postgresWorkItems.ts must
 * behave the same, because tests and demonstrations run on the first and
 * deployments on the second. One suite runs against each: memory always,
 * PostgreSQL when DATABASE_URL is set.
 *
 * It covers how a request is read, how numbers are given out, what a
 * promotion does the first time and the second, what is recorded as
 * history, which links are refused, and when the item sequence rises. Who
 * may call what is in verify-store-v2.ts.
 *
 * Run with: npx tsx scripts/verify-work-items-contract.ts
 */
import {
  WorkItemError,
  createMemoryWorkItemStore,
  linkRefusal,
  normalizeKey,
  normalizeLink,
  normalizeNewItem,
  normalizePatch,
  normalizePromotion,
  normalizeType,
  type WorkItemComment,
  type WorkItemStore,
} from '../store/src/workItems.ts';
import { createPostgresWorkItemStore } from '../store/src/postgresWorkItems.ts';
import { createPostgresStore } from '../store/src/postgresStore.ts';
import { createPostgresUserDirectory } from '../store/src/postgresUserDirectory.ts';
import { createPostgresWorkspaceStore } from '../store/src/postgresWorkspaces.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const DATABASE_URL = process.env.DATABASE_URL ?? '';

/** The WorkItemError reason `fn` failed with, or 'no-error' / 'other'. */
async function reasonOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
    return 'no-error';
  } catch (error) {
    return error instanceof WorkItemError ? error.reason : `other (${String(error)})`;
  }
}

console.log('=== How a request is read ===');
{
  check(normalizeKey(' eng ') === 'ENG', 'a key is kept in upper case');
  check(
    (await reasonOf(() => normalizeKey('E'))) === 'invalid' &&
      (await reasonOf(() => normalizeKey('1ENG'))) === 'invalid' &&
      (await reasonOf(() => normalizeKey('ENGINEERING-TEAM'))) === 'invalid',
    'one that is too short, starts with a digit or is too long is refused',
  );
  const type = normalizeType({ name: '  Bug ', isEpic: 'yes' });
  check(
    type.name === 'Bug' && type.isEpic === false && /^#/.test(type.color),
    'a type has its name trimmed, a color, and is an epic only when told so',
  );
  const item = normalizeNewItem({
    typeId: 'type-1',
    title: '  Ship it ',
    tags: ['a', 'a', ' ', 'b'],
    championIds: [],
    sprintId: null,
    somethingElse: true,
  });
  check(
    item.title === 'Ship it' && item.body === '' && item.status === 'todo',
    'a new item is to do, with an empty body, unless it says otherwise',
  );
  check(
    JSON.stringify(item.tags) === '["a","b"]' &&
      !('championIds' in item) &&
      !('sprintId' in item) &&
      !('somethingElse' in item),
    'tags lose blanks and repeats, and an empty list or an unknown field is left out',
  );
  check(
    (await reasonOf(() => normalizeNewItem({ typeId: 'type-1' }))) === 'invalid' &&
      (await reasonOf(() => normalizeNewItem({ typeId: 'type-1', title: '   ' }))) === 'invalid',
    'an item needs a title',
  );
  const patch = normalizePatch({ sprintId: null, tags: [], points: 3 });
  check(
    patch.sprintId === null && patch.tags === null && patch.points === 3,
    'in a patch, null clears a field and so does an empty list',
  );
  check(
    (await reasonOf(() => normalizePatch({}))) === 'invalid' &&
      (await reasonOf(() => normalizePatch({ title: null }))) === 'invalid' &&
      (await reasonOf(() => normalizePatch({ number: 4 }))) === 'invalid' &&
      (await reasonOf(() => normalizePatch({ status: 'archived' }))) === 'invalid',
    'an empty patch, clearing the title, an unknown field and an unknown status are refused',
  );
  check(
    (await reasonOf(() =>
      normalizePromotion({
        docId: 'doc-1',
        types: [{ name: 'Ticket' }],
        items: [{ itemKey: 'item-1', typeName: 'Bug', title: 'One' }],
      }),
    )) === 'invalid',
    'a promoted item must have one of the types sent with it',
  );
  check(
    (await reasonOf(() =>
      normalizePromotion({
        docId: 'doc-1',
        types: [{ name: 'Ticket' }],
        items: [
          { itemKey: 'item-1', typeName: 'ticket', title: 'One' },
          { itemKey: 'item-1', typeName: 'Ticket', title: 'Again' },
        ],
      }),
    )) === 'invalid',
    'and is listed once',
  );
  check(
    (await reasonOf(() => normalizeLink({ from: 1, to: 2, relationship: 'likes' }))) === 'invalid',
    'a link is parent-of or blocks',
  );
  check(
    linkRefusal([], { from: 1, to: 1, relationship: 'blocks' }) !== null &&
      linkRefusal([{ from: 1, to: 2, relationship: 'blocks' }], {
        from: 2,
        to: 1,
        relationship: 'blocks',
      }) !== null &&
      linkRefusal([{ from: 1, to: 2, relationship: 'blocks' }], {
        from: 2,
        to: 1,
        relationship: 'parent-of',
      }) === null,
    'a link to itself or back round is refused, each relationship on its own',
  );
}

async function run(
  label: string,
  store: WorkItemStore,
  ids: { one: string; two: string; missing: string; user: string },
) {
  console.log(`\n=== ${label} ===`);
  const { one, two, missing, user } = ids;

  const empty = await store.snapshot(one);
  check(
    empty.seq === 0 && empty.key === null && empty.items.length === 0 && empty.types.length === 0,
    'a workspace that was never written to has no key, no types and no items, at sequence 0',
  );
  check(
    (await reasonOf(() => store.snapshot(missing))) === 'not-found' &&
      (await reasonOf(() => store.setKey(missing, 'NOPE'))) === 'not-found',
    'a workspace that does not exist is not found',
  );

  console.log('  -- the key');
  const ticket = await store.putType(one, normalizeType({ name: 'Ticket' }));
  check(
    (await reasonOf(() =>
      store.create(one, normalizeNewItem({ typeId: ticket.id, title: 'x' }), user),
    )) === 'no-key',
    'nothing is minted before the workspace has a key',
  );
  check(
    (await store.setKey(one, 'ENG')) === 'ENG' && (await store.key(one)) === 'ENG',
    'it is set',
  );
  check((await store.setKey(one, 'CORE')) === 'CORE', 'and can change while nothing is minted');
  await store.setKey(one, 'ENG');
  check(
    (await reasonOf(() => store.setKey(two, 'ENG'))) === 'conflict',
    'another workspace cannot take the same one',
  );
  await store.setKey(two, 'OPS');

  console.log('  -- types');
  check(
    (await reasonOf(() => store.putType(one, normalizeType({ name: 'ticket' })))) === 'conflict',
    'two types cannot have one name, whatever the case',
  );
  const renamed = await store.putType(one, { ...ticket, color: '#112233' });
  check(
    renamed.id === ticket.id && (await store.snapshot(one)).types.length === 1,
    'writing a type with its id replaces it',
  );
  const spare = await store.putType(one, normalizeType({ name: 'Spare' }));
  await store.deleteType(one, spare.id);
  check(
    (await store.snapshot(one)).types.length === 1 &&
      (await reasonOf(() => store.deleteType(one, spare.id))) === 'not-found',
    'a type nothing uses can be deleted, once',
  );

  console.log('  -- items made in the workspace');
  const seqBefore = await store.seq(one);
  const first = await store.create(
    one,
    normalizeNewItem({ typeId: ticket.id, title: 'First', points: 3, tags: ['a'] }),
    user,
  );
  const second = await store.create(
    one,
    normalizeNewItem({ typeId: ticket.id, title: 'Second' }),
    user,
  );
  check(first.number === 1 && second.number === 2, 'numbers are given out from 1, in order');
  check(
    first.points === 3 &&
      JSON.stringify(first.tags) === '["a"]' &&
      first.origin === undefined &&
      first.createdBy === user &&
      first.status === 'todo',
    'an item comes back as it was stored, with who made it and no origin',
  );
  check((await store.seq(one)) === seqBefore + 2, 'each one raises the sequence by one');
  check(
    (await reasonOf(() =>
      store.create(one, normalizeNewItem({ typeId: 'type-none', title: 'x' }), user),
    )) === 'invalid',
    'an item cannot have a type the workspace does not have',
  );
  check(
    (await reasonOf(() => store.setKey(one, 'CORE'))) === 'conflict' &&
      (await store.setKey(one, 'ENG')) === 'ENG',
    'once an item is minted the key no longer changes',
  );
  check(
    (await reasonOf(() => store.deleteType(one, ticket.id))) === 'conflict',
    'and a type that items have cannot be deleted',
  );
  check(
    (
      await store.create(
        two,
        normalizeNewItem({
          typeId: (await store.putType(two, normalizeType({ name: 'Ticket' }))).id,
          title: 'Theirs',
        }),
        user,
      )
    ).number === 1,
    'another workspace counts for itself',
  );

  console.log('  -- patching');
  const atPatch = await store.seq(one);
  const patched = await store.patch(
    one,
    1,
    normalizePatch({ status: 'in-progress', sprintId: 's-1', points: 3 }),
    user,
  );
  check(
    patched.status === 'in-progress' && patched.sprintId === 's-1' && patched.seq === atPatch + 1,
    'a patch sets the fields it names and records the sequence it changed at',
  );
  check(patched.title === 'First' && patched.points === 3, 'and leaves the rest');
  const same = await store.patch(one, 1, normalizePatch({ status: 'in-progress' }), user);
  check(
    same.seq === patched.seq && (await store.seq(one)) === atPatch + 1,
    'a patch that changes nothing raises nothing',
  );
  const cleared = await store.patch(one, 1, normalizePatch({ sprintId: null, tags: [] }), user);
  check(!('sprintId' in cleared) && !('tags' in cleared), 'null clears a field');
  check(
    (await reasonOf(() => store.patch(one, 99, normalizePatch({ title: 'x' }), user))) ===
      'not-found' &&
      (await reasonOf(() => store.patch(one, 1, normalizePatch({ typeId: 'type-none' }), user))) ===
        'invalid',
    'an item that is not there is not found, and a type the workspace lacks is refused',
  );
  const history = await store.history(one, 1);
  check(
    history.map((change) => change.field).join(',') === 'created,status,sprintId,sprintId,tags',
    'history has a row for the item being made and one per field changed, oldest first',
  );
  check(
    history[1].from === 'todo' && history[1].to === 'in-progress' && history[1].userId === user,
    'a row says who, from what and to what',
  );
  check(
    !('from' in history[2]) && history[2].to === 's-1' && !('to' in history[3]),
    'and leaves out a side that had no value',
  );

  console.log('  -- reading what changed');
  const all = await store.snapshot(one);
  const mark = all.seq;
  await store.patch(one, 2, normalizePatch({ title: 'Second, renamed' }), user);
  const delta = await store.snapshot(one, mark);
  check(
    all.items.map((item) => item.number).join(',') === '1,2' &&
      delta.items.length === 1 &&
      delta.items[0].title === 'Second, renamed' &&
      delta.seq === mark + 1,
    'a snapshot lists everything by number; one with `since` lists what changed after it',
  );
  check((await store.snapshot(one, delta.seq)).items.length === 0, 'and nothing when up to date');
  check((await store.item(one, 2)).title === 'Second, renamed', 'one item can be read by number');

  console.log('  -- promoting');
  const promotion = normalizePromotion({
    docId: 'doc-a',
    types: [
      { name: 'ticket', color: '#000000' },
      { name: 'Epic', color: '#5B6CFF', isEpic: true },
    ],
    items: [
      { itemKey: 'item-epic', typeName: 'Epic', title: 'Checkout' },
      { itemKey: 'item-a', typeName: 'Ticket', title: 'Cart', status: 'done', sprintId: 's-1' },
      {
        itemKey: 'item-b',
        typeName: 'Ticket',
        title: 'Pay',
        refs: [{ docId: 'doc-a', itemKey: 'item-req' }],
      },
    ],
    links: [
      { from: 'item-epic', to: 'item-a', relationship: 'parent-of' },
      { from: 'item-epic', to: 'item-b', relationship: 'parent-of' },
      { from: 'item-a', to: 'item-b', relationship: 'blocks' },
    ],
  });
  const beforePromotion = await store.seq(one);
  const promoted = await store.promote(one, promotion, user);
  check(
    promoted.minted === 3 &&
      promoted.numbers['item-epic'] === 3 &&
      promoted.numbers['item-a'] === 4 &&
      promoted.numbers['item-b'] === 5,
    'a promotion mints a number for each item, in the order sent',
  );
  check(promoted.seq === beforePromotion + 1, 'as one change');
  const after = await store.snapshot(one);
  check(
    after.types.map((type) => type.name).join(',') === 'Ticket,Epic' &&
      after.types[1].isEpic &&
      after.types[0].color === '#112233',
    'a type the workspace has by name is used as it is; one it lacks is added',
  );
  const cart = after.items.find((item) => item.number === 4)!;
  check(
    cart.typeId === ticket.id &&
      cart.status === 'done' &&
      cart.sprintId === 's-1' &&
      cart.origin?.docId === 'doc-a' &&
      cart.origin.itemKey === 'item-a',
    'an item keeps its fields and records where it came from',
  );
  check(
    JSON.stringify(after.items.find((item) => item.number === 5)!.refs) ===
      '[{"docId":"doc-a","itemKey":"item-req"}]',
    'and the descriptive items it refers to',
  );
  check(
    after.links.length === 3 &&
      after.links.some(
        (link) => link.from === 3 && link.to === 5 && link.relationship === 'parent-of',
      ) &&
      after.links.some(
        (link) => link.from === 4 && link.to === 5 && link.relationship === 'blocks',
      ),
    'links are stored between the numbers',
  );
  const again = await store.promote(one, promotion, user);
  check(
    again.minted === 0 && again.numbers['item-b'] === 5 && again.seq === promoted.seq,
    'sent again, it mints nothing and changes nothing',
  );
  await store.patch(one, 4, normalizePatch({ title: 'Cart, official' }), user);
  const drafts = await store.promote(
    one,
    normalizePromotion({
      docId: 'doc-a',
      types: [{ name: 'Ticket' }],
      items: [
        { itemKey: 'item-a', typeName: 'Ticket', title: 'Cart, as the document had it' },
        { itemKey: 'item-c', typeName: 'Ticket', title: 'Refunds' },
      ],
      links: [{ from: 'item-epic', to: 'item-c', relationship: 'parent-of' }],
    }),
    user,
  );
  check(
    drafts.minted === 1 && drafts.numbers['item-c'] === 6 && drafts.numbers['item-a'] === 4,
    'a later promotion mints only what is new, and can link it to what was promoted before',
  );
  check(
    (await store.item(one, 4)).title === 'Cart, official',
    'and does not change an item that is already official',
  );
  const byNumber = await store.promote(
    one,
    normalizePromotion({
      docId: 'doc-a',
      types: [{ name: 'Ticket' }],
      items: [{ itemKey: 'item-f', typeName: 'Ticket', title: 'Emails' }],
      links: [{ from: 3, to: 'item-f', relationship: 'parent-of' }],
    }),
    user,
  );
  check(
    (await store.snapshot(one)).links.some(
      (link) => link.from === 3 && link.to === byNumber.numbers['item-f'],
    ),
    'a link can name an official item by its number',
  );
  check(
    (await reasonOf(() =>
      store.promote(
        one,
        normalizePromotion({
          docId: 'doc-a',
          types: [{ name: 'Ticket' }],
          items: [{ itemKey: 'item-g', typeName: 'Ticket', title: 'Nowhere' }],
          links: [{ from: 999, to: 'item-g', relationship: 'parent-of' }],
        }),
        user,
      ),
    )) === 'invalid',
    'but not a number no item has',
  );
  const refused = await store.seq(one);
  check(
    (await reasonOf(() =>
      store.promote(
        one,
        normalizePromotion({
          docId: 'doc-a',
          types: [{ name: 'Ticket' }],
          items: [{ itemKey: 'item-d', typeName: 'Ticket', title: 'Lost' }],
          links: [{ from: 'item-d', to: 'item-nowhere', relationship: 'blocks' }],
        }),
        user,
      ),
    )) === 'invalid' &&
      (await reasonOf(() =>
        store.promote(
          one,
          normalizePromotion({
            docId: 'doc-a',
            types: [{ name: 'Ticket' }],
            items: [{ itemKey: 'item-e', typeName: 'Ticket', title: 'Loop' }],
            links: [
              { from: 'item-b', to: 'item-e', relationship: 'blocks' },
              { from: 'item-e', to: 'item-a', relationship: 'blocks' },
            ],
          }),
          user,
        ),
      )) === 'invalid',
    'a promotion whose links name nothing, or go round, is refused',
  );
  check(
    (await store.seq(one)) === refused && (await store.snapshot(one)).items.length === 7,
    'and leaves nothing behind',
  );
  check(
    (await store.create(one, normalizeNewItem({ typeId: ticket.id, title: 'Next' }), user))
      .number === 8,
    'nor a number used up',
  );
  check(
    (await reasonOf(() =>
      store.promote(
        two,
        normalizePromotion({
          docId: 'doc-a',
          types: [{ name: 'Ticket' }],
          items: [{ itemKey: 'item-a', typeName: 'Ticket', title: 'Cart' }],
        }),
        user,
      ),
    )) === 'conflict',
    'a document promoted into one workspace cannot be promoted into another',
  );
  check(
    (await store.promotedFrom('doc-a')) && !(await store.promotedFrom('doc-b')),
    'the store can say whether a document has been promoted',
  );

  console.log('  -- links');
  await store.link(one, { from: 1, to: 2, relationship: 'blocks' }, user);
  const linkedAt = await store.seq(one);
  await store.link(one, { from: 1, to: 2, relationship: 'blocks' }, user);
  check((await store.seq(one)) === linkedAt, 'adding a link that is there changes nothing');
  check(
    (await reasonOf(() => store.link(one, { from: 2, to: 1, relationship: 'blocks' }, user))) ===
      'invalid' &&
      (await reasonOf(() =>
        store.link(one, { from: 1, to: 4, relationship: 'parent-of' }, user),
      )) === 'invalid' &&
      (await reasonOf(() => store.link(one, { from: 1, to: 99, relationship: 'blocks' }, user))) ===
        'not-found',
    'a circular dependency, a second parent and a link to nothing are refused',
  );
  check(
    (await store.history(one, 1)).at(-1)?.field === 'blocks' &&
      (await store.history(one, 1)).at(-1)?.to === 2,
    'a link is in the history of the item it is from',
  );
  await store.unlink(one, { from: 1, to: 2, relationship: 'blocks' }, user);
  check(
    !(await store.snapshot(one)).links.some((link) => link.from === 1) &&
      (await store.seq(one)) === linkedAt + 1,
    'and can be taken away',
  );

  console.log('  -- when the cadence loses a sprint');
  await store.patch(one, 1, normalizePatch({ sprintId: 's-2', milestoneId: 'm-1' }), user);
  const released = await store.releaseMissing(one, { sprintIds: ['s-2'], milestoneIds: [] });
  const state = await store.snapshot(one);
  check(
    released === 2 &&
      state.items.find((item) => item.number === 4)!.sprintId === undefined &&
      state.items.find((item) => item.number === 1)!.sprintId === 's-2' &&
      state.items.find((item) => item.number === 1)!.milestoneId === undefined,
    'items in a sprint or at a milestone that is gone are released, and the others are left',
  );
  check(
    (await store.history(one, 4)).at(-1)?.field === 'sprintId' &&
      (await store.history(one, 4)).at(-1)?.userId === null,
    'which the history records, as done by nobody',
  );
  check(
    (await store.releaseMissing(one, { sprintIds: ['s-2'], milestoneIds: [] })) === 0 &&
      (await store.seq(one)) === state.seq,
    'with nothing to release, nothing changes',
  );

  // Types added by one promotion are listed in the order they were sent.
  await store.setKey(two, 'TWO').catch(() => {});
  await store.promote(
    two,
    normalizePromotion({
      docId: 'doc-types',
      types: [{ name: 'Zeta' }, { name: 'Alpha' }, { name: 'Mid', isEpic: true }, { name: 'Beta' }],
      items: [{ itemKey: 'item-z', typeName: 'Zeta', title: 'Z' }],
    }),
    user,
  );
  check(
    (await store.snapshot(two)).types
      .map((type) => type.name)
      .filter((name) => ['Zeta', 'Alpha', 'Mid', 'Beta'].includes(name))
      .join() === 'Zeta,Alpha,Mid,Beta',
    'types added together are listed in the order they were sent',
  );

  console.log('  -- comments');
  const said = (
    id: string,
    number: number,
    extra: Partial<WorkItemComment> = {},
  ): WorkItemComment => ({
    id: `${label}-${id}`,
    number,
    parentId: null,
    text: `Said ${id}`,
    author: { userId: user, name: 'Ada' },
    createdAt: new Date(
      Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, '')) || 0),
    ).toISOString(),
    ...extra,
  });
  check(
    (await store.comments(one)).comments.length === 0 && (await store.commentVersion(one)) === 0,
    'a workspace starts with no comments, at version 0',
  );
  const v1 = await store.addComments(one, [
    said('c1', 1, { kind: 'needs-resolution', mentions: [{ userId: 'user-9', name: 'Ed' }] }),
  ]);
  await store.addComments(one, [said('c2', 1, { parentId: `${label}-c1` }), said('c3', 2)]);
  const everyComment = (await store.comments(one)).comments;
  check(
    v1 === 1 &&
      (await store.commentVersion(one)) === 2 &&
      everyComment.map((c) => c.id).join() === `${label}-c1,${label}-c2,${label}-c3`,
    'comments are kept oldest first, and each change raises the version',
  );
  check(
    everyComment[0].kind === 'needs-resolution' &&
      everyComment[0].status === 'open' &&
      everyComment[0].mentions?.[0]?.name === 'Ed' &&
      everyComment[0].author.name === 'Ada' &&
      everyComment[0].createdAt === said('c1', 1).createdAt &&
      everyComment[1].parentId === `${label}-c1` &&
      everyComment[1].kind === undefined &&
      everyComment[2].kind === 'comment' &&
      everyComment[2].mentions === undefined,
    'a thread has a kind and a status, a reply has neither, and everything given is kept',
  );
  check(
    (await store.addComments(one, [said('c1', 1, { text: 'Again' })])) === 2 &&
      (await store.comments(one)).comments[0].text === 'Said c1',
    'adding one that is already there changes nothing',
  );
  check(
    (await reasonOf(() => store.addComments(one, [said('c4', 9999)]))) === 'not-found' &&
      (await reasonOf(() =>
        store.addComments(one, [said('c5', 2, { parentId: `${label}-c1` })]),
      )) === 'invalid' &&
      (await reasonOf(() =>
        store.addComments(one, [said('c6', 1, { parentId: `${label}-c2` })]),
      )) === 'invalid',
    'a comment is about an item the workspace has, and a reply answers a thread about that item',
  );
  await store.addComments(one, [
    said('c8', 2, { parentId: `${label}-c7` }),
    said('c7', 2, { status: 'resolved', kind: 'needs-resolution' }),
  ]);
  check(
    (await store.comments(one)).comments.length === 5,
    'a thread and its replies can be added together, in any order',
  );
  const resolved = await store.updateComment(one, `${label}-c1`, { status: 'resolved' });
  const versionThen = await store.commentVersion(one);
  await store.updateComment(one, `${label}-c1`, { status: 'resolved' });
  const rekinded = await store.updateComment(one, `${label}-c1`, { kind: 'comment' });
  check(
    resolved.status === 'resolved' &&
      (await store.commentVersion(one)) === versionThen + 1 &&
      rekinded.kind === 'comment' &&
      rekinded.status === 'open',
    'a thread is resolved; saying so twice is one change; a new kind opens it again',
  );
  check(
    (await reasonOf(() => store.updateComment(one, `${label}-c2`, { status: 'resolved' }))) ===
      'invalid' &&
      (await reasonOf(() => store.updateComment(one, 'nope', { status: 'resolved' }))) ===
        'not-found' &&
      (await reasonOf(() => store.updateComment(two, `${label}-c1`, { status: 'resolved' }))) ===
        'not-found',
    'a reply has no status, and a comment is found only in its own workspace',
  );
  const removedComments = await store.removeComment(one, `${label}-c1`);
  check(
    removedComments.map((c) => c.id).join() === `${label}-c1,${label}-c2` &&
      (await store.comments(one)).comments.map((c) => c.id).join() ===
        `${label}-c3,${label}-c7,${label}-c8` &&
      (await reasonOf(() => store.removeComment(one, `${label}-c1`))) === 'not-found',
    'removing a thread takes its replies, and says what went',
  );
  check(
    (await store.comments(two)).comments.length === 0,
    "another workspace's comments are its own",
  );

  console.log('  -- removing');
  check(
    (await reasonOf(() => store.remove(one, 1))) === 'conflict',
    'an item made in the workspace cannot be removed',
  );
  check(
    (await reasonOf(() => store.remove(one, 5))) === 'conflict',
    'nor one that other items link to',
  );
  const lone = await store.promote(
    one,
    normalizePromotion({
      docId: 'doc-a',
      types: [{ name: 'Ticket' }],
      items: [{ itemKey: 'item-lone', typeName: 'Ticket', title: 'Lone' }],
    }),
    user,
  );
  const loneNumber = lone.numbers['item-lone'];
  await store.addComments(one, [said('c20', loneNumber)]);
  const beforeRemoval = await store.seq(one);
  await store.remove(one, loneNumber);
  check(
    !(await store.comments(one)).comments.some((c) => c.number === loneNumber),
    'what was said about an item goes with it',
  );
  const gone = await store.snapshot(one, beforeRemoval);
  check(
    gone.removed.length === 1 &&
      gone.removed[0] === loneNumber &&
      (await reasonOf(() => store.item(one, loneNumber))) === 'not-found',
    'one promoted from a document, that nothing links to, can be; a reader behind is told',
  );
  check(
    (await store.create(one, normalizeNewItem({ typeId: ticket.id, title: 'After' }), user))
      .number ===
      loneNumber + 1,
    'and its number is not given out again',
  );
}

await run('memory', createMemoryWorkItemStore({ workspaceExists: (id) => id !== 'ws-missing' }), {
  one: 'ws-one',
  two: 'ws-two',
  missing: 'ws-missing',
  user: 'user-1',
});

if (DATABASE_URL) {
  const store = createPostgresStore({ connectionString: DATABASE_URL });
  await store.migrate();
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const cleanUp = async () => {
    // The items' rows go with their workspace.
    await pool.query(`DELETE FROM workspaces WHERE name LIKE 'WIC %'`);
    await pool.query('DELETE FROM users WHERE issuer = $1', ['https://work-items-contract.test']);
  };
  await cleanUp();
  try {
    const directory = createPostgresUserDirectory(pool);
    const owner = await directory.upsertUser({
      issuer: 'https://work-items-contract.test',
      subject: 'owner',
      displayName: 'Owner',
    });
    const workspaces = createPostgresWorkspaceStore(pool);
    const make = async (name: string) =>
      (await workspaces.createWorkspace({ name: `WIC ${name}`, createdBy: owner.userId }))
        .workspaceId;
    await run('PostgreSQL', createPostgresWorkItemStore(pool), {
      one: await make('one'),
      two: await make('two'),
      missing: 'ws_no-such-workspace',
      user: owner.userId,
    });
  } finally {
    await cleanUp();
    await pool.end();
    await store.close();
  }
} else {
  console.log('\n(DATABASE_URL is not set: PostgreSQL is not covered by this run)');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll work item contract checks passed.');
