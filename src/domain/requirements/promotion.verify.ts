/**
 * Promoting a document's plan: what is a draft, what a promotion sends, and
 * how an official item reads as a document item.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/promotion.verify.ts
 */
import {
  buildPromotion,
  copyPatchFor,
  draftsOf,
  hasOfficialItems,
  officialId,
  officialLinksOf,
  splitOfficialPatch,
  withDraftAncestors,
} from './promotion.ts';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const item = (
  id: string,
  typeId: string,
  extra: Partial<RequirementItem> = {},
): RequirementItem => ({
  id,
  typeId,
  title: id,
  body: '',
  ...extra,
});
let relationshipCount = 0;
const rel = (typeId: string, fromItemId: string, toItemId: string) => ({
  id: `rel-${++relationshipCount}`,
  typeId,
  fromItemId,
  toItemId,
});

const doc: RequirementsDocument = {
  itemTypes: [
    ...BUILT_IN_ITEM_TYPES,
    {
      id: 'custom-1',
      label: 'Bug',
      prefix: 'BUG',
      color: '#d64545',
      isBuiltIn: false,
      isWorkable: true,
    },
  ],
  categories: [],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  nextSequence: {},
  items: [
    item('REQ-1', 'requirement'),
    item('EPIC-1', 'epic', {
      championIds: ['m-1'],
      featureStatus: 'at-risk',
      featureStatusNote: 'Late',
    }),
    item('EPIC-2', 'epic'),
    item('TICKET-1', 'ticket', {
      title: '  Cart ',
      status: 'in-progress',
      sprintId: 's-1',
      assigneeId: 'm-1',
      points: 3,
      workPriorityId: 'p-high',
      targetMilestoneId: 'ms-1',
      tags: ['cart'],
      categoryId: 'cat-1',
    }),
    item('TICKET-2', 'ticket'),
    item('BUG-1', 'custom-1', { title: '' }),
    item('ENG-7', 'ticket', { officialNumber: 7 }),
    item('RISK-1', 'risk'),
  ],
  relationships: [
    rel('parent-of', 'EPIC-2', 'EPIC-1'),
    rel('parent-of', 'EPIC-1', 'TICKET-1'),
    rel('parent-of', 'EPIC-2', 'TICKET-1'),
    rel('parent-of', 'EPIC-1', 'ENG-7'),
    rel('blocks', 'TICKET-1', 'TICKET-2'),
    rel('depends-on', 'BUG-1', 'TICKET-1'),
    rel('blocks', 'ENG-7', 'TICKET-2'),
    rel('addresses', 'TICKET-1', 'REQ-1'),
    rel('relates-to', 'RISK-1', 'TICKET-1'),
    rel('relates-to', 'TICKET-1', 'TICKET-2'),
  ],
};
const keyOf = (id: string) => `key-${id}`;

console.log('=== Drafts ===');
{
  check(
    draftsOf(doc)
      .map((entry) => entry.id)
      .join() === 'EPIC-1,EPIC-2,TICKET-1,TICKET-2,BUG-1',
    'the drafts are the work and the epics that are not official yet, custom work types included',
  );
  check(
    hasOfficialItems(doc) && !hasOfficialItems({ items: [item('TICKET-1', 'ticket')] }),
    'a document has been promoted when one of its items is official',
  );
  check(officialId('ENG', 412) === 'ENG-412', 'an official id is the key and the number');
  check(
    withDraftAncestors(doc, ['TICKET-1']).join() === 'EPIC-1,EPIC-2,TICKET-1',
    'promoting one item takes the draft epics above it along, in the order of the document',
  );
  check(
    withDraftAncestors(doc, ['TICKET-2', 'REQ-1', 'ENG-7']).join() === 'TICKET-2',
    'and leaves out what is not a draft',
  );
}

console.log('\n=== What a promotion sends ===');
{
  const all = buildPromotion(
    doc,
    draftsOf(doc).map((entry) => entry.id),
    keyOf,
    'doc-1',
  );
  check(
    all.docId === 'doc-1' &&
      all.items.map((entry) => entry.itemKey).join() ===
        'key-EPIC-1,key-EPIC-2,key-TICKET-1,key-TICKET-2,key-BUG-1',
    'each draft, by the key the document stores it under',
  );
  check(
    all.types
      .map((type) => `${type.name}:${type.isEpic}`)
      .sort()
      .join() === 'Bug:false,Epic:true,Ticket:false',
    'with the types they use, and which of those is an epic',
  );
  const cart = all.items.find((entry) => entry.itemKey === 'key-TICKET-1')!;
  check(
    cart.title === 'Cart' &&
      cart.typeName === 'Ticket' &&
      cart.status === 'in-progress' &&
      cart.sprintId === 's-1' &&
      cart.assigneeId === 'm-1' &&
      cart.points === 3 &&
      cart.priorityId === 'p-high' &&
      cart.milestoneId === 'ms-1' &&
      cart.tags?.join() === 'cart' &&
      !('categoryId' in cart),
    "an item's fields go under the store's names, and what is the document's own stays behind",
  );
  check(
    JSON.stringify(cart.refs) ===
      '[{"docId":"doc-1","itemKey":"key-REQ-1"},{"docId":"doc-1","itemKey":"key-RISK-1"}]',
    'the descriptive items it is related to go as references',
  );
  const epic = all.items.find((entry) => entry.itemKey === 'key-EPIC-1')!;
  check(
    epic.status === 'todo' &&
      epic.featureStatus === 'at-risk' &&
      epic.championIds?.join() === 'm-1',
    'an epic is sent as to do, with its champions and its stated status',
  );
  check(
    all.items.find((entry) => entry.itemKey === 'key-BUG-1')!.title === 'Untitled' &&
      !('sprintId' in all.items.find((entry) => entry.itemKey === 'key-BUG-1')!),
    'an item with no title is sent as Untitled, and a field with no value is left out',
  );
  const links = all.links.map((link) => `${link.from} ${link.relationship} ${link.to}`);
  check(
    links.includes('key-EPIC-2 parent-of key-EPIC-1') &&
      links.includes('key-EPIC-1 parent-of key-TICKET-1') &&
      !links.includes('key-EPIC-2 parent-of key-TICKET-1'),
    'parent links go, one parent per item',
  );
  check(
    links.includes('key-TICKET-1 blocks key-TICKET-2') &&
      links.includes('key-TICKET-1 blocks key-BUG-1'),
    'every blocking relationship goes as "blocker blocks blocked", whichever way round it is kept',
  );
  check(
    links.includes('7 blocks key-TICKET-2'),
    'an end that is already official is named by its number',
  );
  check(
    links.includes('key-EPIC-1 parent-of 7') &&
      !links.some((link) => link.includes('REQ-1') || link.includes('relates')),
    'a draft is linked to an official item it is the parent of; links to descriptive items, and kinds that are not kept, do not go',
  );

  const one = buildPromotion(doc, ['TICKET-2', 'ENG-7', 'REQ-1'], keyOf, 'doc-1');
  check(
    one.items.length === 1 &&
      one.links.map((link) => `${link.from} ${link.relationship} ${link.to}`).join() ===
        '7 blocks key-TICKET-2',
    'promoting one draft sends it alone, with only the links whose other end is official',
  );
  check(
    officialLinksOf(doc, () => true).filter(
      (link) => link.toId === 'TICKET-1' && link.relationship === 'parent-of',
    ).length === 1,
    'the links the workspace keeps never give an item two parents',
  );
}

console.log("\n=== An official item, as the document's copy ===");
{
  const copy = item('ENG-7', 'ticket', {
    officialNumber: 7,
    title: 'Old',
    status: 'todo',
    sprintId: 's-1',
    tags: ['a'],
    categoryId: 'cat-1',
  });
  const patch = copyPatchFor(
    copy,
    { title: 'New', body: '', status: 'canceled', tags: ['a'], priorityId: 'p-1' },
    false,
  );
  check(
    patch.title === 'New' &&
      patch.status === 'canceled' &&
      patch.workPriorityId === 'p-1' &&
      'sprintId' in patch &&
      patch.sprintId === undefined,
    'the copy is patched where it differs, and a field the official item lacks is cleared',
  );
  check(!('tags' in patch) && !('body' in patch) && !('categoryId' in patch), 'and nowhere else');
  check(
    Object.keys(
      copyPatchFor(
        { ...copy, ...patch } as RequirementItem,
        { title: 'New', body: '', status: 'canceled', tags: ['a'], priorityId: 'p-1' },
        false,
      ),
    ).length === 0,
    'a copy that is up to date needs nothing',
  );
  check(
    !(
      'status' in
      copyPatchFor(
        item('ENG-8', 'epic', { officialNumber: 8 }),
        { title: 'ENG-8', body: '', status: 'todo' },
        true,
      )
    ),
    "an epic's copy keeps having no status",
  );

  const split = splitOfficialPatch({
    title: '  Renamed ',
    sprintId: undefined,
    tags: [],
    workPriorityId: 'p-2',
    targetMilestoneId: 'ms-2',
    categoryId: 'cat-2',
  });
  check(
    split.official.title === 'Renamed' &&
      split.official.sprintId === null &&
      split.official.tags === null &&
      split.official.priorityId === 'p-2' &&
      split.official.milestoneId === 'ms-2',
    'a change to an official item goes to the store under its names, with null for what is cleared',
  );
  check(
    JSON.stringify(split.own) === '{"categoryId":"cat-2"}',
    "and what is the document's own stays in the document",
  );
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll promotion checks passed.');
