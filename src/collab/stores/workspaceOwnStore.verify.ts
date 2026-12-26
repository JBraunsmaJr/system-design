/**
 * The workspace's own items as the workspace view edits them: ids from the
 * workspace's numbering, kept when a type is converted.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/stores/workspaceOwnStore.verify.ts
 */
import * as Y from 'yjs';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../../domain/requirements/requirementsRegistry';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes';
import { createIdPool, workspaceOwnItems } from './workspaceOwnStore';
import { createYjsRequirementsStore, seedYjsRequirementsDoc } from './yjsRequirementsStore';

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
const tick = () => new Promise((done) => setTimeout(done, 5));

async function main() {
  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, {
    ...EMPTY_REQUIREMENTS_DOCUMENT,
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  });
  const raw = createYjsRequirementsStore(doc);

  let next = 1;
  let reachable = true;
  const asked: number[] = [];
  const takeIds = async (count: number) => {
    asked.push(count);
    if (!reachable) throw new Error('offline');
    return Array.from({ length: count }, () => `PLAT-${next++}`);
  };
  const pool = createIdPool(takeIds, 3, 10);
  let refused = 0;
  const store = workspaceOwnItems(raw, pool, () => refused++);

  assert(
    store.addItem('ticket') === '' && refused === 1 && raw.getSnapshot().items.length === 0,
    'before the store has handed over an id, nothing is created and the person is told',
  );
  await tick();
  assert(pool.size() === 3 && asked.join() === '3', 'a few ids are taken ahead of time');
  assert(
    store
      .getSnapshot()
      .itemTypes.map((type) => type.id)
      .join() === 'ticket,bug,epic,objective' && store.getSnapshot() === store.getSnapshot(),
    'only work, epics and objectives are offered as types: the rest stay in documents',
  );

  const epic = store.addItem('epic');
  const ticket = store.addChildItem(epic, 'ticket', 'Cart API')!;
  const made = raw.getSnapshot();
  assert(
    epic === 'PLAT-1' &&
      ticket === 'PLAT-2' &&
      made.items.map((item) => item.id).join() === 'PLAT-1,PLAT-2',
    "new items take the workspace's next ids, whatever their type",
  );
  assert(
    made.items[1].status === 'todo' &&
      made.items[1].title === 'Cart API' &&
      made.items[0].status === undefined &&
      made.items[1].history?.[0].field === 'created',
    'a work item starts to do, an epic has no status, and each records that it was created',
  );
  assert(
    made.relationships.length === 1 &&
      made.relationships[0].fromItemId === epic &&
      made.relationships[0].toItemId === ticket,
    'a child is under its parent',
  );
  assert(
    store.addChildItem('PLAT-99', 'ticket') === null && store.addItem('no-such-type') === '',
    'nothing is created under a parent, or of a type, that is not there',
  );
  await tick();
  assert(pool.size() === 3, 'the ids used are replaced');

  raw.updateItem(ticket, { points: 5, sprintId: 's1' });
  assert(
    store.convertItemType(ticket, 'epic') === ticket &&
      raw.getSnapshot().items[1].typeId === 'epic' &&
      raw.getSnapshot().items[1].points === undefined &&
      raw.getSnapshot().items[1].sprintId === undefined,
    'converting an item to another type keeps its id, and drops what only work has',
  );
  assert(
    store.convertAllItemsOfType('epic', 'ticket') === 2 &&
      raw
        .getSnapshot()
        .items.map((item) => `${item.id}:${item.typeId}:${item.status}`)
        .join() === 'PLAT-1:ticket:todo,PLAT-2:ticket:todo',
    'as does converting every item of a type',
  );

  reachable = false;
  store.addItem('ticket');
  store.addItem('ticket');
  store.addItem('ticket');
  await tick();
  assert(
    store.addItem('ticket') === '' && raw.getSnapshot().items.length === 5,
    'with the store out of reach the ids in hand are used, and then no more is created',
  );
  reachable = true;
  await new Promise((done) => setTimeout(done, 40));
  const after = store.addItem('ticket');
  assert(
    after !== '' && new Set(raw.getSnapshot().items.map((item) => item.id)).size === 6,
    `once it answers again ids are in hand again, none given twice (${after})`,
  );
  pool.close();
  if (failures > 0) console.error(`${failures} failure(s)`);
}
void main();
