/**
 * A workspace's official work items, as the editor follows and changes them.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workspaceItems.verify.ts
 */
import { StoreClientError } from '../access/storeErrors.ts';
import type {
  OfficialItem,
  OfficialLink,
  OfficialType,
} from '../../domain/requirements/promotion.ts';
import type { TrustedWorkItems } from './trustedStoreClient.ts';
import {
  openWorkspaceItems,
  type WorkItemsApi,
  type WorkItemsRefusal,
  type WorkspaceItems,
} from './workspaceItems.ts';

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

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean, ms = 2000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await wait(5);
  }
  return condition();
}

/** Items as the store keeps them: a sequence that rises with each change,
 * a read of what changed since, and one that can be held. */
function memoryStore() {
  let seq = 0;
  let key: string | null = 'ENG';
  let types: OfficialType[] = [{ id: 'wt-1', name: 'Ticket', color: '#22B8CF', isEpic: false }];
  const items = new Map<number, OfficialItem>();
  let links: OfficialLink[] = [];
  const state = {
    reachable: true,
    exists: true,
    refuse: false,
    calls: [] as string[],
    gate: null as Promise<void> | null,
  };
  const waiting = new Set<() => void>();
  const reach = async (call: string) => {
    state.calls.push(call);
    if (state.gate) await state.gate;
    if (!state.reachable) throw new StoreClientError('Unreachable.', 'offline');
    if (!state.exists) throw new StoreClientError('No such route.', 'not-found', 404);
  };
  const changed = () => {
    seq += 1;
    for (const told of [...waiting]) told();
    return seq;
  };
  const api: WorkItemsApi = {
    async workItems(_workspace, options = {}) {
      await reach(options.since === undefined ? 'GET all' : `GET since ${options.since}`);
      if (options.since !== undefined && options.waitSeconds && seq <= options.since) {
        await new Promise<void>((resolve, reject) => {
          const told = () => {
            waiting.delete(told);
            resolve();
          };
          waiting.add(told);
          options.signal?.addEventListener('abort', () => {
            waiting.delete(told);
            reject(new StoreClientError('Aborted.', 'offline'));
          });
        });
      }
      const all = [...items.values()].sort((a, b) => a.number - b.number);
      const heard: TrustedWorkItems = {
        seq,
        key,
        types,
        items: options.since === undefined ? all : all.filter((item) => item.seq > options.since!),
        links,
        removed: [],
      };
      return structuredClone(heard);
    },
    async setItemKey(_workspace, wanted) {
      await reach(`PUT key ${wanted}`);
      key = wanted.toUpperCase();
      changed();
      return key;
    },
    async promoteItems(_workspace, promotion) {
      await reach(`POST promotion ${promotion.items.length}`);
      const numbers: Record<string, number> = {};
      const at = changed();
      for (const sent of promotion.items) {
        const number = items.size + 1;
        const { itemKey, typeName: _typeName, ...fields } = sent;
        items.set(number, {
          ...fields,
          number,
          typeId: 'wt-1',
          origin: { docId: promotion.docId, itemKey },
          seq: at,
        } as OfficialItem);
        numbers[itemKey] = number;
      }
      return { numbers, minted: promotion.items.length, seq: at, key: key! };
    },
    async patchWorkItem(_workspace, number, changes) {
      await reach(`PATCH ${number} ${JSON.stringify(changes)}`);
      if (state.refuse) throw new StoreClientError('Not that.', 'conflict', 409);
      const item = items.get(number)!;
      const next = { ...item } as Record<string, unknown>;
      for (const [field, value] of Object.entries(changes)) {
        if (value === null) delete next[field];
        else next[field] = value;
      }
      next.seq = changed();
      items.set(number, next as unknown as OfficialItem);
      return structuredClone(next) as unknown as OfficialItem;
    },
    async putWorkItemLink(_workspace, link) {
      await reach(`PUT link ${link.relationship} ${link.from} ${link.to}`);
      links = [...links, link];
      changed();
    },
    async deleteWorkItemLink(_workspace, link) {
      await reach(`DELETE link ${link.relationship} ${link.from} ${link.to}`);
      links = links.filter(
        (held) =>
          !(
            held.from === link.from &&
            held.to === link.to &&
            held.relationship === link.relationship
          ),
      );
      changed();
    },
    async createWorkItemType(_workspace, type) {
      await reach(`POST type ${type.name}`);
      const made = { id: `wt-${types.length + 1}`, ...type };
      types = [...types, made];
      changed();
      return made;
    },
    async createWorkItem(_workspace, item) {
      await reach(`POST item ${item.title}`);
      const number = items.size + 1;
      const made = { body: '', status: 'todo', ...item, number, seq: changed() } as OfficialItem;
      items.set(number, made);
      return structuredClone(made);
    },
  };
  return {
    api,
    state,
    seed(titles: string[]) {
      const at = changed();
      for (const title of titles) {
        const number = items.size + 1;
        items.set(number, {
          number,
          typeId: 'wt-1',
          title,
          body: '',
          status: 'todo',
          seq: at,
        } as OfficialItem);
      }
    },
    /** A change made by someone else. */
    elsewhere(number: number, title: string) {
      items.set(number, { ...items.get(number)!, title, seq: changed() });
    },
    item: (number: number) => items.get(number),
    links: () => links,
    types: () => types,
  };
}

const open = (
  store: ReturnType<typeof memoryStore>,
  options: { readOnly?: boolean; longPollSeconds?: number } = {},
) => {
  const refusals: Array<{ why: WorkItemsRefusal; message?: string }> = [];
  const items = openWorkspaceItems({
    workspaceId: 'ws-1',
    api: store.api,
    readOnly: options.readOnly ?? false,
    persist: false,
    longPollSeconds: options.longPollSeconds ?? 0,
    retryMs: 20,
    onRefused: (why, message) => refusals.push({ why, message }),
  });
  return { items, refusals };
};
const titles = (items: WorkspaceItems) =>
  items
    .getSnapshot()
    .items.map((item) => item.title)
    .join();

console.log('=== Reading ===');
{
  const store = memoryStore();
  store.seed(['Cart', 'Pay']);
  const { items } = open(store);
  assert(
    !items.isSynced() && titles(items) === '',
    'nothing is shown as current before the store answers',
  );
  assert(await until(() => items.isSynced()), 'the store answers');
  assert(
    titles(items) === 'Cart,Pay' && items.getSnapshot().key === 'ENG' && items.isOnline(),
    'and its items, key and types are held',
  );
  items.close();
}
{
  const store = memoryStore();
  store.seed(['Cart']);
  const { items } = open(store, { longPollSeconds: 5 });
  await until(() => items.isSynced());
  let told = 0;
  items.subscribe(() => told++);
  store.elsewhere(1, 'Cart, renamed');
  assert(
    (await until(() => titles(items) === 'Cart, renamed')) && told > 0,
    'a change made elsewhere arrives without asking, and whoever listens is told',
  );
  assert(
    store.state.calls.some((call) => call.startsWith('GET since')),
    'by asking only for what changed',
  );
  items.close();
}
{
  const store = memoryStore();
  store.state.exists = false;
  const { items } = open(store);
  assert(
    (await until(() => items.isUnavailable())) && !items.isSynced(),
    'a store without official items is said to have none to give',
  );
  items.close();
}

console.log('\n=== Changing ===');
{
  const store = memoryStore();
  store.seed(['Cart', 'Pay']);
  const { items, refusals } = open(store);
  await until(() => items.isSynced());

  let release = () => {};
  store.state.gate = new Promise<void>((resolve) => (release = resolve));
  assert(items.patch(1, { title: 'Basket' }), 'a change is taken');
  assert(items.patch(2, { status: 'done' }), 'and another, to another item');
  assert(
    items.patch(2, { points: 3 }) && items.patch(2, { status: 'in-progress' }),
    'and two more to that one',
  );
  assert(!items.isSettled(), 'they are on their way');
  store.state.gate = null;
  release();
  await items.settled();
  const patches = store.state.calls.filter((call) => call.startsWith('PATCH'));
  assert(
    patches.length === 2 && patches[1] === 'PATCH 2 {"status":"in-progress","points":3}',
    `changes to one item that were still waiting went as one (${patches.join(' | ')})`,
  );
  assert(
    items.isSettled() &&
      titles(items) === 'Basket,Pay' &&
      items.getSnapshot().items[1].status === 'in-progress' &&
      refusals.length === 0,
    'and what is held afterward is what the store holds',
  );

  items.link({ from: 1, to: 2, relationship: 'blocks' });
  await items.settled();
  assert(
    store.links().length === 1 && items.getSnapshot().links.length === 1,
    'a link is made in the store and held',
  );
  items.unlink({ from: 1, to: 2, relationship: 'blocks' });
  await items.settled();
  assert(store.links().length === 0 && items.getSnapshot().links.length === 0, 'and removed');

  store.state.refuse = true;
  const before = items.refusals();
  items.patch(1, { title: 'Refused' });
  items.patch(2, { title: 'Built on it' });
  await items.settled();
  assert(
    items.refusals() === before + 1 &&
      refusals.at(-1)?.why === 'refused' &&
      refusals.at(-1)?.message === 'Not that.' &&
      titles(items) === 'Basket,Pay' &&
      !store.state.calls.some((call) => call.includes('Built on it')),
    'a change the store refuses is reported, with what was built on it not sent, and nothing held changes',
  );
  store.state.refuse = false;

  store.state.reachable = false;
  items.patch(1, { title: 'Offline' });
  await items.settled();
  assert(
    refusals.at(-1)?.why === 'offline' && !items.isOnline(),
    'a store that cannot be reached is said to be offline',
  );
  const count = store.state.calls.length;
  assert(
    !items.patch(1, { title: 'Still offline' }) &&
      !items.link({ from: 1, to: 2, relationship: 'blocks' }) &&
      store.state.calls.length === count,
    'and nothing more is taken until it can be',
  );
  items.close();
}
{
  const store = memoryStore();
  store.seed(['Cart']);
  const { items, refusals } = open(store, { readOnly: true });
  await until(() => items.isSynced());
  assert(
    !items.patch(1, { title: 'No' }) &&
      refusals.at(-1)?.why === 'view-only' &&
      !store.state.calls.some((call) => call.startsWith('PATCH')),
    'someone who may only view changes nothing, and is told why',
  );
  items.close();
}

console.log('\n=== Promoting and making ===');
{
  const store = memoryStore();
  const { items } = open(store);
  await until(() => items.isSynced());
  const result = await items.promote({
    docId: 'doc-1',
    types: [{ name: 'Ticket', color: '#22B8CF', isEpic: false }],
    items: [
      { itemKey: 'k1', typeName: 'Ticket', title: 'Cart', body: '', status: 'todo' },
      { itemKey: 'k2', typeName: 'Ticket', title: 'Pay', body: '', status: 'todo' },
    ],
    links: [],
  });
  assert(
    result.numbers.k1 === 1 && result.numbers.k2 === 2 && titles(items) === 'Cart,Pay',
    'a promotion answers with the numbers, and the new items are held at once',
  );
  assert(
    (await items.setKey('ops')) === 'OPS' && items.getSnapshot().key === 'OPS',
    'a key that is set is held',
  );
  const made = await items.create(
    { name: 'Ticket', color: '#000000', isEpic: false },
    { title: 'Rotate keys' },
  );
  assert(
    made.number === 3 &&
      made.typeId === 'wt-1' &&
      !store.state.calls.some((call) => call.startsWith('POST type')) &&
      titles(items) === 'Cart,Pay,Rotate keys',
    'an item is made with a type the workspace already has by that name',
  );
  const epic = await items.create(
    { name: 'Epic', color: '#8b5cf6', isEpic: true },
    { title: 'Checkout' },
  );
  assert(
    store.types().length === 2 &&
      epic.typeId === store.types()[1].id &&
      items.getSnapshot().types.length === 2,
    'and a type it does not have is added first',
  );
  store.state.reachable = false;
  let rejected = false;
  await items
    .create({ name: 'Ticket', color: '#000000', isEpic: false }, { title: 'No' })
    .catch(() => {
      rejected = true;
    });
  assert(rejected, 'making an item rejects when the store cannot be reached');
  items.close();
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll workspace items checks passed.');
