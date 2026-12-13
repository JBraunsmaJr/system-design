/**
 * A document's official work items: what promoting does to the document,
 * and how its copies are kept in step.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/documentItems.verify.ts
 */
import * as Y from 'yjs';
import type { DiagramFile } from '../../domain/canvas/serialization.ts';
import type { OfficialItem, OfficialLink } from '../../domain/requirements/promotion.ts';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../../domain/requirements/requirementsRegistry.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes.ts';
import { createDocumentStores, seedDocument } from '../sync/localDocument.ts';
import {
  applyPromotion,
  copiedItemSeq,
  itemKeys,
  mirrorOfficialItems,
  promotionOf,
} from './documentItems.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

function open() {
  const doc = new Y.Doc();
  seedDocument(doc, {
    title: 'Planned',
    nodes: [],
    edges: [],
    scenarios: [],
    requirements: {
      ...EMPTY_REQUIREMENTS_DOCUMENT,
      itemTypes: BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    },
  } as unknown as DiagramFile);
  const stores = createDocumentStores(doc);
  return { doc, stores, requirements: stores.requirements };
}

const TYPES = [
  { id: 'wt-ticket', name: 'Ticket', color: '#22B8CF', isEpic: false },
  { id: 'wt-epic', name: 'Epic', color: '#8b5cf6', isEpic: true },
];
const official = (
  number: number,
  itemKey: string,
  extra: Partial<OfficialItem> = {},
): OfficialItem => ({
  number,
  typeId: 'wt-ticket',
  title: `Item ${number}`,
  body: '',
  status: 'todo',
  origin: { docId: 'doc-1', itemKey },
  seq: 1,
  ...extra,
});

console.log('=== Promoting ===');
{
  const { doc, stores, requirements } = open();
  const epic = requirements.addItem('epic');
  const cart = requirements.addItem('ticket');
  const pay = requirements.addItem('ticket');
  const need = requirements.addItem('requirement');
  requirements.updateItem(need, { body: `Met by #${cart} and #${pay}.` });
  requirements.addRelationship('parent-of', epic, cart);
  requirements.addRelationship('blocks', cart, pay);
  check(promotionOf(doc) === null, 'a document that was never promoted says so');

  const keys = itemKeys(doc);
  check(keys.size === 4 && keys.get(cart) !== keys.get(pay), 'every item has a key of its own');
  const renamed = applyPromotion(doc, {
    workspaceId: 'ws-1',
    key: 'ENG',
    seq: 7,
    numbers: { [keys.get(epic)!]: 1, [keys.get(cart)!]: 2, 'item-gone': 9 },
  });
  const after = requirements.getSnapshot();
  check(
    after.items.map((item) => item.id).join() === `ENG-1,ENG-2,${pay},${need}`,
    "the promoted items take the workspace's ids, in place; the others keep theirs",
  );
  check(
    after.items[0].officialNumber === 1 &&
      after.items[1].officialNumber === 2 &&
      after.items[2].officialNumber === undefined,
    'and are marked with their numbers',
  );
  check(
    renamed.map((entry) => `${entry.from}>${entry.to}`).join() === `${epic}>ENG-1,${cart}>ENG-2`,
    'the caller is told which ids changed, for what is kept by item id',
  );
  check(
    after.relationships.some((r) => r.fromItemId === 'ENG-1' && r.toItemId === 'ENG-2') &&
      after.relationships.some((r) => r.fromItemId === 'ENG-2' && r.toItemId === pay),
    'relationships follow the new ids',
  );
  check(after.items[3].body === `Met by #ENG-2 and #${pay}.`, 'and so do references in text');
  check(
    promotionOf(doc)?.workspaceId === 'ws-1' &&
      promotionOf(doc)?.key === 'ENG' &&
      copiedItemSeq(doc) === 7,
    'the document records where it was promoted to, and the sequence that answered',
  );
  const again = applyPromotion(doc, {
    workspaceId: 'ws-1',
    key: 'ENG',
    seq: 7,
    numbers: { [keys.get(epic)!]: 1, [keys.get(cart)!]: 2 },
  });
  check(
    again.length === 0 && requirements.getSnapshot().items[0].id === 'ENG-1',
    'applying the same answer again changes nothing',
  );

  console.log("\n=== Keeping the document's copies in step ===");
  const links: OfficialLink[] = [{ from: 1, to: 2, relationship: 'parent-of' }];
  const workspace = {
    seq: 9,
    key: 'ENG',
    types: TYPES,
    items: [
      official(1, keys.get(epic)!, { typeId: 'wt-epic', title: 'Checkout' }),
      official(2, keys.get(cart)!, {
        title: 'Cart, renamed',
        status: 'canceled',
        sprintId: 's-1',
        priorityId: 'p-1',
        tags: ['x'],
      }),
      official(3, 'someone-elses', { origin: { docId: 'doc-2', itemKey: 'k' } }),
    ],
    links,
  };
  requirements.updateItem('ENG-2', { points: 5, verificationNote: 'own' });
  mirrorOfficialItems(doc, 'doc-1', requirements, workspace);
  const mirrored = requirements.getSnapshot();
  const copy = mirrored.items.find((item) => item.id === 'ENG-2')!;
  check(
    copy.title === 'Cart, renamed' &&
      copy.status === 'canceled' &&
      copy.sprintId === 's-1' &&
      copy.workPriorityId === 'p-1' &&
      copy.tags?.join() === 'x',
    "a copy takes the workspace's fields",
  );
  check(copy.points === undefined, 'loses a field the workspace does not have');
  check(copy.verificationNote === 'own', "and keeps what is the document's own");
  check(
    mirrored.items.find((item) => item.id === 'ENG-1')!.title === 'Checkout' &&
      mirrored.items.find((item) => item.id === 'ENG-1')!.status === undefined,
    "an epic's copy takes its title and still has no status",
  );
  check(mirrored.items.length === 4, 'an item of another document is not added');
  check(
    mirrored.relationships.filter((r) => r.fromItemId === 'ENG-1' && r.toItemId === 'ENG-2')
      .length === 1 &&
      mirrored.relationships.some((r) => r.fromItemId === 'ENG-2' && r.toItemId === pay),
    'a link the workspace has is kept once, and a link to a draft is left alone',
  );
  check(copiedItemSeq(doc) === 9, 'the sequence the copies are at is recorded');

  let changes = 0;
  const count = () => changes++;
  doc.on('update', count);
  mirrorOfficialItems(doc, 'doc-1', requirements, workspace);
  doc.off('update', count);
  check(changes === 0, 'mirroring a document that is up to date writes nothing');

  // The workspace gains a link and loses one.
  applyPromotion(doc, {
    workspaceId: 'ws-1',
    key: 'ENG',
    seq: 10,
    numbers: { [keys.get(pay)!]: 4 },
  });
  mirrorOfficialItems(doc, 'doc-1', requirements, {
    ...workspace,
    seq: 11,
    items: [...workspace.items, official(4, keys.get(pay)!, { title: 'Pay' })],
    links: [{ from: 4, to: 2, relationship: 'blocks' }],
  });
  const relinked = requirements.getSnapshot();
  check(
    !relinked.relationships.some((r) => r.fromItemId === 'ENG-1' && r.toItemId === 'ENG-2') &&
      !relinked.relationships.some((r) => r.fromItemId === 'ENG-2' && r.toItemId === 'ENG-4') &&
      relinked.relationships.some(
        (r) => r.typeId === 'blocks' && r.fromItemId === 'ENG-4' && r.toItemId === 'ENG-2',
      ),
    "links between two copies become the workspace's: one it dropped goes, one it added comes",
  );

  // A copy the workspace does not know as this document's.
  mirrorOfficialItems(doc, 'doc-1', requirements, {
    ...workspace,
    seq: 12,
    items: workspace.items.filter((item) => item.number !== 2),
    links: [],
  });
  const dropped = requirements.getSnapshot().items.find((item) => item.id === 'ENG-2')!;
  check(
    dropped.officialNumber === undefined && dropped.title === 'Cart, renamed',
    "a copy whose number the workspace does not have for this document becomes the document's own again",
  );
  for (const store of Object.values(stores)) store.destroy();
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll document item checks passed.');
