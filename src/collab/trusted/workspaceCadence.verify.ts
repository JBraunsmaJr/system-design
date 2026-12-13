/**
 * A workspace's cadence, as the editor reads and changes it: the document's
 * own two stores, over rows the store keeps.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workspaceCadence.verify.ts
 */
import { StoreClientError } from '../access/storeErrors.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { TrustedCadence } from './trustedStoreClient.ts';
import {
  acquireWorkspaceCadence,
  openWorkspaceCadence,
  type CadenceApi,
  type CadenceRefusal,
  type WorkspaceCadence,
} from './workspaceCadence.ts';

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

/**
 * A cadence as the store keeps one: a sequence that rises with every
 * change, whole-increment writes, a sprint in one increment only, and a
 * read that can be held until something changes.
 */
function memoryStore() {
  let seq = 0;
  let increments: ProgramIncrement[] = [];
  let milestones: Milestone[] = [];
  const state = {
    reachable: true,
    exists: true,
    /** Each request, as "PUT increment pi-1". */
    calls: [] as string[],
    /** Held until released, to see what is shown meanwhile. */
    gate: null as Promise<void> | null,
  };
  const waiting = new Set<() => void>();
  const reach = async (call: string) => {
    state.calls.push(call);
    if (state.gate) await state.gate;
    if (!state.reachable) throw new StoreClientError('The store could not be reached.', 'offline');
    if (!state.exists) throw new StoreClientError('No route.', 'store-error', 404);
  };
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const read = (): TrustedCadence => copy({ seq, increments, milestones });
  const changed = () => {
    seq += 1;
    for (const wake of waiting) wake();
    return read();
  };
  // As the store does: text trimmed, what it does not keep left out.
  const stored = (increment: ProgramIncrement): ProgramIncrement => ({
    ...copy(increment),
    name: increment.name.trim(),
    reservations: increment.reservations ?? [],
  });
  const api: CadenceApi = {
    async cadence(_workspaceId, options = {}) {
      await reach('GET cadence');
      if (options.waitSeconds && options.since !== undefined && seq <= options.since) {
        await new Promise<void>((resolve) => {
          const done = () => {
            waiting.delete(done);
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, options.waitSeconds! * 1000);
          waiting.add(done);
          options.signal?.addEventListener('abort', done);
        });
      }
      return read();
    },
    async seedCadence(_workspaceId, seed) {
      await reach('POST seed');
      if (increments.length > 0 || milestones.length > 0) return { seeded: false, cadence: read() };
      increments = seed.increments.map(stored);
      milestones = copy(seed.milestones);
      return { seeded: true, cadence: changed() };
    },
    async putIncrement(_workspaceId, increment) {
      await reach(`PUT increment ${increment.id}`);
      for (const other of increments) {
        if (other.id === increment.id) continue;
        if (other.sprints.some((s) => increment.sprints.some((mine) => mine.id === s.id))) {
          throw new StoreClientError('That sprint belongs to another increment.', 'conflict', 409);
        }
      }
      const at = increments.findIndex((entry) => entry.id === increment.id);
      if (at < 0) increments = [...increments, stored(increment)];
      else
        increments = increments.map((entry, index) => (index === at ? stored(increment) : entry));
      return changed();
    },
    async deleteIncrement(_workspaceId, incrementId) {
      await reach(`DELETE increment ${incrementId}`);
      if (!increments.some((entry) => entry.id === incrementId)) return read();
      increments = increments.filter((entry) => entry.id !== incrementId);
      return changed();
    },
    async putMilestone(_workspaceId, milestone) {
      await reach(`PUT milestone ${milestone.id}`);
      const at = milestones.findIndex((entry) => entry.id === milestone.id);
      if (at < 0) milestones = [...milestones, copy(milestone)];
      else milestones = milestones.map((entry, index) => (index === at ? copy(milestone) : entry));
      return changed();
    },
    async deleteMilestone(_workspaceId, milestoneId) {
      await reach(`DELETE milestone ${milestoneId}`);
      if (!milestones.some((entry) => entry.id === milestoneId)) return read();
      milestones = milestones.filter((entry) => entry.id !== milestoneId);
      return changed();
    },
  };
  return { api, state, read };
}

function open(
  store: ReturnType<typeof memoryStore>,
  overrides: { readOnly?: boolean; longPollSeconds?: number } = {},
) {
  const refusals: { why: CadenceRefusal; message?: string }[] = [];
  const cadence = openWorkspaceCadence({
    workspaceId: 'ws-1',
    api: store.api,
    readOnly: overrides.readOnly ?? false,
    persist: false,
    longPollSeconds: overrides.longPollSeconds ?? 0,
    retryMs: 20,
    onRefused: (why, message) => refusals.push({ why, message }),
  });
  return { cadence, refusals };
}

const ready = (cadence: WorkspaceCadence) => until(() => cadence.isSynced());

console.log('=== Reading ===');
{
  const store = memoryStore();
  await store.api.seedCadence('ws-1', {
    increments: [
      {
        id: 'pi-1',
        name: 'PI 1',
        startDate: '2027-01-04',
        sprints: [{ id: 's-1', name: 'Sprint 1', durationDays: 14 }],
      },
    ],
    milestones: [{ id: 'm-1', type: 'release', name: 'Release', scheduledAt: '2027-02-01' }],
  });
  const { cadence } = open(store);
  assert(
    !cadence.isSynced() && cadence.programIncrements.getSnapshot().length === 0,
    'before the store answers there is nothing, and it says it is not yet current',
  );
  await ready(cadence);
  assert(
    cadence.isSynced() &&
      cadence.isOnline() &&
      cadence.programIncrements.getSnapshot()[0]?.sprints[0].id === 's-1' &&
      cadence.milestones.getSnapshot()[0]?.name === 'Release',
    'then the two stores hold the workspace’s increments and milestones',
  );
  cadence.close();
}

console.log('=== Changing: shown at once, then sent ===');
{
  const store = memoryStore();
  const { cadence, refusals } = open(store);
  await ready(cadence);
  let told = 0;
  cadence.programIncrements.subscribe(() => told++);

  let release = () => {};
  store.state.gate = new Promise((resolve) => (release = resolve));
  const piId = cadence.programIncrements.addPI();
  assert(
    piId !== '' && cadence.programIncrements.getSnapshot()[0]?.id === piId && told === 1,
    'a new increment is in the store’s snapshot, and its listeners told, before the store answers',
  );
  assert(store.read().increments.length === 0, 'which it has not yet');
  cadence.programIncrements.updatePIName(piId, 'Renamed');
  cadence.programIncrements.updatePIName(piId, 'Renamed twice');
  cadence.programIncrements.addSprint(piId);
  release();
  store.state.gate = null;
  await cadence.settled();
  const written = store.read().increments[0];
  assert(
    written?.name === 'Renamed twice' && written.sprints.length === 2,
    'the store ends with every change made',
  );
  const puts = store.state.calls.filter((call) => call.startsWith('PUT increment'));
  assert(
    puts.length === 2,
    `changes made while one was on its way go as one request, not one each (${puts.length} sent)`,
  );
  const shown = cadence.programIncrements.getSnapshot();
  assert(
    shown.length === 1 && shown[0].name === 'Renamed twice' && shown[0].sprints.length === 2,
    'and what is shown is then what the store holds',
  );
  assert(refusals.length === 0, 'nothing was refused');

  const before = cadence.programIncrements.getSnapshot();
  const sprintId = before[0].sprints[1].id;
  cadence.programIncrements.updateSprintEnd(piId, before[0].sprints[0].id, '2099-01-01');
  cadence.programIncrements.moveSprint(piId, sprintId, 'up');
  cadence.programIncrements.addReservation(piId, { name: 'Bugs', unit: 'percentage', value: 20 });
  cadence.programIncrements.updatePIDetails(piId, { goal: 'Ship it' });
  await cadence.settled();
  const after = store.read().increments[0];
  assert(
    after.sprints[0].id === sprintId &&
      after.reservations?.length === 1 &&
      after.goal === 'Ship it',
    'every operation a document’s increments have works the same way here',
  );

  cadence.programIncrements.deletePI(piId);
  await cadence.settled();
  assert(
    store.read().increments.length === 0 && cadence.programIncrements.getSnapshot().length === 0,
    'an increment is removed',
  );
  cadence.close();
}

console.log('=== Milestones ===');
{
  const store = memoryStore();
  const { cadence } = open(store);
  await ready(cadence);
  const id = cadence.milestones.addMilestone({
    type: 'release',
    name: '  Release 1 ',
    scheduledAt: '2027-02-01',
    relatedItemIds: ['TICKET-1'],
  });
  await cadence.settled();
  const stored = store.read().milestones[0];
  assert(
    stored.id === id && stored.name === 'Release 1' && !('relatedItemIds' in stored),
    'a milestone is added, without the items it is for: those are a document’s',
  );
  const calls = store.state.calls.length;
  cadence.milestones.updateMilestone(id, { relatedItemIds: ['TICKET-1', 'TICKET-2'] });
  cadence.milestones.addRelatedItem(id, 'TICKET-3');
  await cadence.settled();
  assert(
    store.state.calls.length === calls,
    'a change to what a milestone is for sends nothing to the workspace',
  );
  cadence.milestones.updateMilestone(id, { scheduledAt: '2027-02-08', relatedItemIds: [] });
  await cadence.settled();
  assert(
    store.read().milestones[0].scheduledAt === '2027-02-08' &&
      !('relatedItemIds' in store.read().milestones[0]),
    'a change to the milestone itself does',
  );
  cadence.addMilestonesKeepingIds([
    { id: 'doc-m-1', type: 'deadline', name: 'Audit', scheduledAt: '2027-03-01' },
    { id, type: 'release', name: 'Not this one', scheduledAt: '2027-01-01' },
  ]);
  await cadence.settled();
  assert(
    store
      .read()
      .milestones.map((m) => m.id)
      .join() === `${id},doc-m-1` && store.read().milestones[0].name === 'Release 1',
    'a document’s milestones are added under their own ids; one the workspace has is left alone',
  );
  cadence.milestones.deleteMilestone(id);
  await cadence.settled();
  assert(store.read().milestones.length === 1, 'a milestone is removed');
  cadence.close();
}

console.log('=== A change the store refuses is taken back ===');
{
  const store = memoryStore();
  await store.api.seedCadence('ws-1', {
    increments: [
      {
        id: 'pi-1',
        name: 'PI 1',
        startDate: '2027-01-04',
        sprints: [{ id: 's-1', name: 'Sprint 1', durationDays: 14 }],
      },
    ],
    milestones: [],
  });
  const { cadence, refusals } = open(store);
  await ready(cadence);
  // Someone else takes the sprint id this browser is about to use: the
  // store refuses the second increment that names it.
  const original = store.api.putIncrement;
  store.api.putIncrement = async (workspaceId, increment) =>
    original(workspaceId, {
      ...increment,
      sprints:
        increment.id === 'pi-1' ? increment.sprints : [{ ...increment.sprints[0], id: 's-1' }],
    });
  cadence.programIncrements.addPI();
  assert(cadence.programIncrements.getSnapshot().length === 2, 'it shows while it is on its way');
  await cadence.settled();
  assert(
    cadence.programIncrements.getSnapshot().length === 1 &&
      cadence.programIncrements.getSnapshot()[0].id === 'pi-1',
    'and is gone once the store has refused it',
  );
  assert(
    refusals.length === 1 && refusals[0].why === 'refused' && !!refusals[0].message,
    'and the caller is told, with the store’s reason',
  );
  cadence.close();
}

console.log('=== Without a connection ===');
{
  const store = memoryStore();
  store.state.reachable = false;
  const { cadence, refusals } = open(store, { longPollSeconds: 1 });
  await wait(40);
  assert(
    !cadence.isSynced() && !cadence.isOnline(),
    'a store that cannot be reached is not current',
  );
  assert(
    cadence.programIncrements.addPI() === '' &&
      cadence.programIncrements.getSnapshot().length === 0 &&
      refusals.at(-1)?.why === 'offline',
    'and a change is refused outright, with the reason',
  );
  store.state.reachable = true;
  assert(await ready(cadence), 'it is asked again, and answers');
  const piId = cadence.programIncrements.addPI();
  await cadence.settled();
  assert(store.read().increments[0]?.id === piId, 'and then a change is made');

  // The connection goes while a change is on its way.
  store.state.reachable = false;
  cadence.programIncrements.updatePIName(piId, 'Lost');
  await cadence.settled();
  assert(
    cadence.programIncrements.getSnapshot()[0].name !== 'Lost' &&
      refusals.at(-1)?.why === 'offline' &&
      !cadence.isOnline(),
    'a change that could not be sent is taken back, and the cadence knows it is offline',
  );
  const count = refusals.length;
  cadence.programIncrements.updatePIName(piId, 'Lost again');
  assert(
    refusals.length === count + 1 &&
      cadence.programIncrements.getSnapshot()[0].name !== 'Lost again',
    'while it is, changes are refused outright',
  );
  store.state.reachable = true;
  assert(await until(() => cadence.isOnline()), 'until the store answers again');
  cadence.close();
}

console.log('=== Someone who may only view ===');
{
  const store = memoryStore();
  const { cadence, refusals } = open(store, { readOnly: true });
  await ready(cadence);
  cadence.programIncrements.addPI();
  cadence.milestones.addMilestone({ type: 'release', name: 'x', scheduledAt: '2027-01-01' });
  assert(
    refusals.length === 2 &&
      refusals.every((r) => r.why === 'view-only') &&
      store.state.calls.every((call) => call.startsWith('GET')),
    'is refused every change, and nothing is sent',
  );
  cadence.close();
}

console.log('=== Other people’s changes ===');
{
  const store = memoryStore();
  const { cadence } = open(store, { longPollSeconds: 5 });
  await ready(cadence);
  let told = 0;
  cadence.programIncrements.subscribe(() => told++);
  let milestonesTold = 0;
  cadence.milestones.subscribe(() => milestonesTold++);
  await wait(20);
  await store.api.putIncrement('ws-1', {
    id: 'pi-theirs',
    name: 'Theirs',
    startDate: '2027-01-04',
    sprints: [],
  });
  assert(
    await until(() => cadence.programIncrements.getSnapshot()[0]?.id === 'pi-theirs', 1000),
    'arrive without this browser asking again',
  );
  assert(told === 1 && milestonesTold === 0, 'and only the part that changed tells its listeners');
  const held = cadence.programIncrements.getSnapshot()[0];
  await store.api.putMilestone('ws-1', {
    id: 'm-theirs',
    type: 'release',
    name: 'Theirs',
    scheduledAt: '2027-02-01',
  });
  await until(() => cadence.milestones.getSnapshot().length === 1, 1000);
  assert(
    cadence.programIncrements.getSnapshot()[0] === held && told === 1,
    'an increment that did not change is the same object as before',
  );
  cadence.close();
}

console.log('=== A store with no cadence to give ===');
{
  const store = memoryStore();
  store.state.exists = false;
  const { cadence } = open(store, { longPollSeconds: 1 });
  assert(
    await until(() => cadence.isUnavailable()),
    'is unavailable, so the document keeps its own',
  );
  const calls = store.state.calls.length;
  await wait(60);
  assert(store.state.calls.length === calls, 'and is not asked again');
  cadence.close();
}

console.log('=== Seeding ===');
{
  const store = memoryStore();
  const { cadence } = open(store);
  await ready(cadence);
  const seed = {
    increments: [{ id: 'pi-doc', name: 'From the document', startDate: '2027-01-04', sprints: [] }],
    milestones: [
      {
        id: 'm-doc',
        type: 'release',
        name: 'Release',
        scheduledAt: '2027-02-01',
        relatedItemIds: ['TICKET-1'],
      },
    ],
  };
  assert((await cadence.seed(seed)) === true, 'an empty workspace is seeded from a document');
  assert(
    cadence.programIncrements.getSnapshot()[0]?.id === 'pi-doc' &&
      cadence.milestones.getSnapshot()[0]?.id === 'm-doc' &&
      !('relatedItemIds' in store.read().milestones[0]),
    'whose increments and milestones it then shows, under the ids they had',
  );
  assert(
    (await cadence.seed({ increments: [], milestones: [] })) === false &&
      cadence.programIncrements.getSnapshot().length === 1,
    'a workspace that has a cadence is not seeded again',
  );
  cadence.close();
}

console.log('=== One live cadence per workspace ===');
{
  const store = memoryStore();
  const told: CadenceRefusal[] = [];
  const first = acquireWorkspaceCadence({
    workspaceId: 'ws-shared',
    api: store.api,
    readOnly: true,
    persist: false,
    longPollSeconds: 0,
    onRefused: (why) => told.push(why),
  });
  first.release();
  const second = acquireWorkspaceCadence({
    workspaceId: 'ws-shared',
    api: store.api,
    readOnly: true,
    persist: false,
    longPollSeconds: 0,
    onRefused: (why) => told.push(why),
  });
  assert(
    second.cadence === first.cadence,
    'letting go and asking again in one task gives the same one',
  );
  await ready(second.cadence);
  second.cadence.programIncrements.addPI();
  assert(told.length === 1, 'and only whoever still holds it is told of a refusal');
  second.release();
  await wait(10);
  const third = acquireWorkspaceCadence({
    workspaceId: 'ws-shared',
    api: store.api,
    readOnly: true,
    persist: false,
    longPollSeconds: 0,
  });
  assert(third.cadence !== first.cadence, 'once nobody holds it, it is closed and the next is new');
  third.release();
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll workspace cadence checks passed.');
