/**
 * A workspace's work: one schedule shared by every document in the
 * workspace, and what happens to the schedule a document was carrying.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workspaceWork.verify.ts
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import { createLocalRequirementsStore } from '../stores/requirementsStore.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../stores/yjsRequirementsStore.ts';
import { setHistoryClock } from '../../domain/requirements/itemHistory.ts';
import { BUILT_IN_ITEM_TYPES } from '../../domain/requirements/requirementsRegistry.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import {
  needsPlacing,
  planScheduleAdoption,
  suggestedSprint,
} from '../../domain/timeline/scheduleAdoption.ts';
import {
  adoptDocumentSchedule,
  finishScheduleAdoption,
  hasAdoptedSchedule,
  openWorkspaceWork,
  type WorkspaceWork,
} from './workspaceWork.ts';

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
    await wait(10);
  }
  return condition();
}

/** A log as the store keeps one. */
function memoryLog() {
  let version = 1;
  let blobs: { kind: string; bytes: Uint8Array; version: number }[] = [];
  const state = { reachable: true, missing: false };
  const reach = () => {
    if (state.missing) throw new StoreClientError('No such workspace.', 'not-found', 404);
    if (!state.reachable) throw new StoreClientError('The store could not be reached.', 'offline');
  };
  const log: DocumentLog = {
    async all() {
      reach();
      return { version, blobs: blobs.map(({ kind, bytes }) => ({ kind, bytes })) };
    },
    async since(after) {
      reach();
      return {
        version,
        updates: blobs.filter((blob) => blob.version > after).map((blob) => blob.bytes),
      };
    },
    async append(update, expectedVersion) {
      reach();
      if (expectedVersion !== version) {
        throw new StoreClientError('Someone else wrote first.', 'conflict');
      }
      version += 1;
      blobs.push({ kind: 'update', bytes: update, version });
      return version;
    },
    async compact(snapshot, expectedVersion) {
      reach();
      if (expectedVersion !== version) {
        throw new StoreClientError('Someone else wrote first.', 'conflict');
      }
      version += 1;
      blobs = [{ kind: 'snapshot', bytes: snapshot, version }];
      return version;
    },
  };
  return { log, state };
}

const open = (log: DocumentLog, readOnly = false): WorkspaceWork =>
  openWorkspaceWork({
    workspaceId: 'ws',
    log,
    readOnly,
    persist: false,
    retryMs: 20,
    pollMs: 20,
    debounceMs: 5,
    longPollSeconds: 0,
  });

const pi = (id: string, startDate: string, sprints: [string, number][]): ProgramIncrement => ({
  id,
  name: id.toUpperCase(),
  startDate,
  sprints: sprints.map(([sprintId, durationDays]) => ({
    id: sprintId,
    name: sprintId,
    durationDays,
  })),
});

/** A document's requirements with tickets in the given sprints. */
function documentWith(sprints: (string | undefined)[]) {
  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, { ...EMPTY_REQUIREMENTS_DOCUMENT, itemTypes: BUILT_IN_ITEM_TYPES });
  const store = createYjsRequirementsStore(doc);
  const ids = sprints.map((sprintId) => {
    const id = store.addItem('ticket');
    if (sprintId) store.updateItem(id, { sprintId });
    return id;
  });
  return { doc, store, ids };
}

setHistoryClock(() => '2026-03-01T09:00:00.000Z');

// === The rules ===
{
  const mine = [
    pi('a', '2026-03-02', [
      ['a1', 14],
      ['a2', 14],
    ]),
  ];
  const items = [{ id: 'T-1', sprintId: 'a1' }, { id: 'T-2', sprintId: 'a2' }, { id: 'T-3' }];
  const fresh = planScheduleAdoption(mine, [], items);
  assert(
    fresh.moveIn && !needsPlacing(fresh) && Object.keys(fresh.matched).length === 0,
    "a workspace with no schedule takes the document's, and nothing has to change",
  );
  assert(!planScheduleAdoption([], [], []).moveIn, 'a document with none brings none');

  const theirs = [
    pi('w', '2026-03-02', [
      ['w1', 14],
      ['w2', 7],
    ]),
  ];
  const joining = planScheduleAdoption(mine, theirs, items);
  assert(
    !joining.moveIn && joining.matched.a1 === 'w1',
    'a sprint with the same dates as one of the workspace is that sprint',
  );
  assert(
    joining.toPlace.length === 1 &&
      joining.toPlace[0].sprintId === 'a2' &&
      joining.toPlace[0].itemIds.join() === 'T-2',
    'one with other dates has to be placed, with the tickets it holds',
  );
  assert(
    suggestedSprint(joining.toPlace[0], theirs) === 'w2',
    'and the workspace sprint that overlaps it most is suggested',
  );
  assert(
    suggestedSprint(
      { ...joining.toPlace[0], startDate: '2027-01-01', endDate: '2027-01-14' },
      theirs,
    ) === null,
    'or none, when nothing overlaps',
  );
  const idle = planScheduleAdoption(mine, theirs, [{ id: 'T-3' }]);
  assert(
    !needsPlacing(idle) && Object.keys(idle.matched).length === 0,
    'sprints that hold no tickets need nothing',
  );
  const same = planScheduleAdoption(mine, mine, items);
  assert(
    !needsPlacing(same) && Object.keys(same.matched).length === 0,
    'sprints the workspace already has under the same ids are left alone',
  );
}

// === Sprints re-identified, not moved ===
{
  const store = createLocalRequirementsStore({
    ...EMPTY_REQUIREMENTS_DOCUMENT,
    itemTypes: BUILT_IN_ITEM_TYPES,
  });
  const id = store.addItem('ticket');
  store.updateItem(id, { sprintId: 'a1' });
  store.updateItem(id, { sprintId: 'a2' });
  const before = store.getSnapshot().items[0].history!.length;
  store.remapSprints({ a1: 'w1', a2: 'w2' });
  const item = store.getSnapshot().items[0];
  const sprintEntries = item.history!.filter((entry) => entry.field === 'sprint');
  assert(
    item.sprintId === 'w2' &&
      item.history!.length === before &&
      sprintEntries[0].to === 'w1' &&
      sprintEntries[1].from === 'w1' &&
      sprintEntries[1].to === 'w2',
    'renaming sprints rewrites what the history says and adds nothing to it',
  );
  store.remapSprints({ w2: null });
  assert(
    store.getSnapshot().items[0].sprintId === undefined,
    'a sprint with nowhere to go leaves its tickets unscheduled',
  );
  const other = store.addItem('ticket');
  store.updateItem(other, { sprintId: 's9' });
  const entries = store.getSnapshot().items[1].history!.length;
  store.unassignItemsFromSprints(['s9']);
  assert(
    store.getSnapshot().items[1].history!.length === entries + 1,
    'deleting a sprint, though, is something that happened to its tickets',
  );
}

async function main() {
  // === One schedule for the workspace ===
  const { log, state } = memoryLog();
  const first = open(log);
  assert(!first.isSynced(), 'the work is not to be changed before the store has answered');
  assert(await until(() => first.isSynced()), 'and is once it has');
  assert(
    first.requirements.getSnapshot().itemTypes.some((type) => type.id === 'ticket'),
    'it has the item types a ticket needs',
  );

  const one = documentWith(['a1', 'a2', undefined]);
  const oneSchedule = {
    programIncrements: [
      pi('a', '2026-03-02', [
        ['a1', 14],
        ['a2', 14],
      ]),
    ],
    milestones: [{ id: 'm1', type: 'release' as const, name: 'Launch', scheduledAt: '2026-03-20' }],
    items: one.store.getSnapshot().items,
  };
  const moved = adoptDocumentSchedule(one.doc, oneSchedule, first, one.store.remapSprints);
  assert(
    moved.outcome === 'adopted' &&
      moved.programIncrements === 1 &&
      moved.milestones === 1 &&
      moved.rematched === 0,
    "the first document's schedule becomes the workspace's",
  );
  assert(
    first.programIncrements
      .getSnapshot()[0]
      ?.sprints.map((s) => s.id)
      .join() === 'a1,a2' && one.store.getSnapshot().items[0].sprintId === 'a1',
    'under the same ids, so its tickets are where they were',
  );
  assert(
    hasAdoptedSchedule(one.doc, 'ws') &&
      adoptDocumentSchedule(one.doc, oneSchedule, first, one.store.remapSprints).outcome ===
        'already',
    'once: the document remembers',
  );

  // Someone else, in another browser, sees it.
  const second = open(log);
  assert(
    await until(() => second.programIncrements.getSnapshot().length === 1),
    'everyone in the workspace has the same schedule',
  );
  second.programIncrements.updateSprintName('a', 'a1', 'Sprint One');
  assert(
    await until(() => first.programIncrements.getSnapshot()[0].sprints[0].name === 'Sprint One'),
    'and a change one of them makes reaches the others',
  );

  // === A document that joins later ===
  const two = documentWith(['b1', 'b2', 'b2']);
  const twoSchedule = {
    // b1 has the dates of a1; b2 runs a week into a2.
    programIncrements: [
      pi('b', '2026-03-02', [
        ['b1', 14],
        ['b2', 7],
      ]),
    ],
    milestones: [{ id: 'm2', type: 'release' as const, name: 'Beta', scheduledAt: '2026-03-10' }],
    items: two.store.getSnapshot().items,
  };
  const joining = adoptDocumentSchedule(two.doc, twoSchedule, first, two.store.remapSprints);
  assert(
    joining.outcome === 'needs-placing' &&
      joining.adoption.matched.b1 === 'a1' &&
      joining.adoption.toPlace.map((s) => s.sprintId).join() === 'b2',
    'is asked where the tickets of its unmatched sprints go',
  );
  assert(
    !hasAdoptedSchedule(two.doc, 'ws') &&
      two.store.getSnapshot().items[0].sprintId === 'b1' &&
      first.programIncrements.getSnapshot().length === 1,
    'and nothing changes until someone answers',
  );
  if (joining.outcome !== 'needs-placing') return;
  const done = finishScheduleAdoption(
    two.doc,
    twoSchedule,
    first,
    joining.adoption,
    { b2: 'a2' },
    two.store.remapSprints,
  );
  const placed = two.store.getSnapshot().items.map((item) => item.sprintId);
  assert(
    done.outcome === 'adopted' && done.rematched === 3 && placed.join() === 'a1,a2,a2',
    'then its tickets are in the workspace sprints: matched by date, and as chosen',
  );
  assert(
    done.outcome === 'adopted' &&
      done.programIncrements === 0 &&
      done.milestones === 1 &&
      first.milestones.getSnapshot().length === 2,
    'its program increments are not added; its markers are',
  );
  assert(
    two.store.getSnapshot().items[0].history!.filter((entry) => entry.field === 'sprint').length ===
      1,
    'and no ticket looks as if it had just been moved',
  );

  const three = documentWith(['c1']);
  const threeSchedule = {
    programIncrements: [pi('c', '2027-06-01', [['c1', 14]])],
    milestones: [],
    items: three.store.getSnapshot().items,
  };
  const far = adoptDocumentSchedule(three.doc, threeSchedule, first, three.store.remapSprints);
  if (far.outcome === 'needs-placing') {
    finishScheduleAdoption(
      three.doc,
      threeSchedule,
      first,
      far.adoption,
      {},
      three.store.remapSprints,
    );
  }
  assert(
    three.store.getSnapshot().items[0].sprintId === undefined &&
      hasAdoptedSchedule(three.doc, 'ws'),
    'tickets nobody places are left unscheduled',
  );

  // === Out of reach ===
  await first.close();
  await second.close();
  state.reachable = false;
  const away = open(log);
  await wait(80);
  assert(!away.isSynced() && !away.isUnavailable(), 'an unreachable store is waited for');
  state.reachable = true;
  assert(await until(() => away.isSynced()), 'and the work opens when it returns');
  assert(
    away.programIncrements.getSnapshot()[0]?.sprints[0].name === 'Sprint One',
    'with what was saved',
  );
  await away.close();

  const gone = memoryLog();
  gone.state.missing = true;
  const none = open(gone.log);
  assert(
    await until(() => none.isUnavailable()),
    'a store with no work for the workspace says so, and the document keeps its own schedule',
  );
  await none.close();

  const viewer = open(log, true);
  assert(await until(() => viewer.isSynced()), 'a viewer follows the work');
  assert(
    viewer.requirements.getSnapshot().itemTypes.length > 0,
    'and sees what an editor put there',
  );
  await viewer.close();

  setHistoryClock();
  if (failures > 0) console.error(`${failures} failure(s)`);
}

void main();
