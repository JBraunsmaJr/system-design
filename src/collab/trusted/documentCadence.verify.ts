/**
 * A document and its workspace's cadence: adopting it, the copy the
 * document carries, and milestones read from both.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/documentCadence.verify.ts
 */
import * as Y from 'yjs';
import { createDocumentStores, seedDocument } from '../sync/localDocument.ts';
import type { DiagramFile } from '../../domain/canvas/serialization.ts';
import { BUILT_IN_ITEM_TYPES } from '../../domain/requirements/requirementsRegistry.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes.ts';
import { createLocalMilestonesStore } from '../stores/milestonesStore.ts';
import { createUndoController, undoableStore } from '../stores/undoManager.ts';
import { planCadenceAdoption } from '../../domain/timeline/cadenceAdoption.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { Demo } from '../../domain/demos/demoTypes.ts';
import {
  applyCadenceAdoption,
  composeMilestones,
  hasAdoptedCadence,
  markCadenceAdopted,
  mirrorCadence,
  onCadenceAdoptionChange,
} from './documentCadence.ts';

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

const increment = (
  id: string,
  startDate: string,
  sprints: [id: string, days: number][],
): ProgramIncrement => ({
  id,
  name: id.toUpperCase(),
  startDate,
  sprints: sprints.map(([sprintId, durationDays]) => ({
    id: sprintId,
    name: sprintId,
    durationDays,
  })),
});
const milestone = (id: string, name: string, scheduledAt: string): Milestone => ({
  id,
  type: 'release',
  name,
  scheduledAt,
});

const workspace = {
  increments: [
    increment('wpi-1', '2027-01-04', [
      ['w-1', 14],
      ['w-2', 14],
    ]),
  ],
  milestones: [milestone('wm-1', 'Release 1', '2027-02-01')],
};

console.log('=== The record of what a document has adopted ===');
{
  const doc = new Y.Doc();
  let told = 0;
  const stop = onCadenceAdoptionChange(doc, () => told++);
  assert(!hasAdoptedCadence(doc, 'ws-a'), 'a document has adopted nothing to begin with');
  markCadenceAdopted(doc, 'ws-a');
  assert(
    hasAdoptedCadence(doc, 'ws-a') && !hasAdoptedCadence(doc, 'ws-b') && told === 1,
    'adopting is recorded per workspace, and whoever is listening is told',
  );
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  assert(hasAdoptedCadence(peer, 'ws-a'), 'it is in the document, so everyone who opens it agrees');
  stop();
}

console.log('=== The document’s copy ===');
{
  const doc = new Y.Doc();
  const stores = createDocumentStores(doc);
  const own = { programIncrements: stores.programIncrements, milestones: stores.milestones };
  assert(mirrorCadence(doc, own, workspace), 'an empty document is given the workspace’s cadence');
  assert(
    own.programIncrements.getSnapshot()[0].id === 'wpi-1' &&
      own.programIncrements
        .getSnapshot()[0]
        .sprints.map((s) => s.id)
        .join() === 'w-1,w-2' &&
      own.milestones.getSnapshot()[0].id === 'wm-1',
    'under the workspace’s own ids',
  );
  assert(!mirrorCadence(doc, own, workspace), 'a copy that is current is not written again');

  own.milestones.setRelatedItems('wm-1', ['TICKET-1', 'TICKET-2']);
  assert(
    !mirrorCadence(doc, own, workspace),
    'what the document says a milestone is for is not part of the comparison',
  );

  const changed = {
    increments: [
      increment('wpi-0', '2026-12-01', [['w-0', 14]]),
      {
        ...workspace.increments[0],
        name: 'Replanned',
        sprints: [workspace.increments[0].sprints[1]],
      },
    ],
    milestones: [
      { ...milestone('wm-1', 'Release 1', '2027-02-08'), version: '1.0' },
      milestone('wm-2', 'Audit', '2027-03-01'),
    ],
  };
  assert(mirrorCadence(doc, own, changed), 'a cadence that changed is copied again');
  const copied = own.programIncrements.getSnapshot();
  assert(
    copied.map((pi) => pi.id).join() === 'wpi-0,wpi-1' &&
      copied[1].name === 'Replanned' &&
      copied[1].sprints.map((s) => s.id).join() === 'w-2',
    'increments are the workspace’s, in its order, a removed sprint gone',
  );
  const milestones = own.milestones.getSnapshot();
  assert(
    milestones.length === 2 &&
      milestones.find((m) => m.id === 'wm-1')?.scheduledAt === '2027-02-08' &&
      milestones.find((m) => m.id === 'wm-1')?.version === '1.0',
    'a milestone that changed says what the workspace now says',
  );
  assert(
    (milestones.find((m) => m.id === 'wm-1')?.relatedItemIds ?? []).join() === 'TICKET-1,TICKET-2',
    'and is still for the items the document said',
  );
  assert(!mirrorCadence(doc, own, changed), 'after which the copy is current');

  assert(
    mirrorCadence(doc, own, {
      increments: changed.increments,
      milestones: [changed.milestones[1]],
    }) &&
      own.milestones
        .getSnapshot()
        .map((m) => m.id)
        .join() === 'wm-2',
    'a milestone the workspace no longer has is removed from the copy',
  );

  const undo = createUndoController(doc);
  assert(!undo.canUndo(), 'none of this is a step in the document’s undo history');
  for (const store of Object.values(stores)) store.destroy();
}

console.log('=== Moving a document onto the workspace’s cadence ===');
{
  const doc = new Y.Doc();
  seedDocument(doc, {
    title: 'Adopting',
    nodes: [],
    edges: [],
    scenarios: [],
    requirements: { ...EMPTY_REQUIREMENTS_DOCUMENT, itemTypes: BUILT_IN_ITEM_TYPES },
  } as unknown as DiagramFile);
  const stores = createDocumentStores(doc);
  // The document's own: one sprint on the workspace's days, one after them.
  const piId = stores.programIncrements.addPI();
  stores.programIncrements.updatePIStart(piId, '2027-01-11');
  stores.programIncrements.addSprint(piId);
  stores.programIncrements.addSprint(piId);
  const [early, , late] = stores.programIncrements.getSnapshot()[0].sprints;
  const sameMilestone = stores.milestones.addMilestone({
    type: 'release',
    name: 'release 1',
    scheduledAt: '2027-02-01',
    relatedItemIds: [],
  });
  const ownMilestone = stores.milestones.addMilestone({
    type: 'deadline',
    name: 'Audit',
    scheduledAt: '2027-03-01',
    relatedItemIds: [],
  });
  const ticketType = stores.requirements.getSnapshot().itemTypes.find((t) => t.isWorkable)!;
  const inEarly = stores.requirements.addItem(ticketType.id);
  const inLate = stores.requirements.addItem(ticketType.id);
  const inNone = stores.requirements.addItem(ticketType.id);
  stores.requirements.updateItem(inEarly, { sprintId: early.id, targetMilestoneId: sameMilestone });
  stores.requirements.updateItem(inLate, { sprintId: late.id, targetMilestoneId: ownMilestone });
  stores.milestones.setRelatedItems(sameMilestone, [inEarly]);
  stores.milestones.setRelatedItems(ownMilestone, [inLate]);
  const demo: Demo = {
    id: 'demo-1',
    title: 'Plan',
    segments: [
      { id: 'seg-1', kind: 'plan', view: 'sprint', sprintId: early.id, piId },
      { id: 'seg-2', kind: 'plan', view: 'sprint', sprintId: late.id },
    ],
  } as Demo;
  stores.demos.setDemo(demo);

  const plan = planCadenceAdoption(
    {
      increments: stores.programIncrements.getSnapshot(),
      milestones: stores.milestones.getSnapshot(),
      items: stores.requirements.getSnapshot().items,
    },
    workspace,
  );
  assert(
    !plan.trivial && plan.itemsToBacklog === 1 && plan.milestonesToAdd[0]?.id === ownMilestone,
    'the plan: one sprint matched, one item for the backlog, one milestone to add',
  );
  const workspaceMilestones = [...workspace.milestones, ...plan.milestonesToAdd];
  applyCadenceAdoption({
    doc,
    plan,
    workspaceMilestones,
    requirements: stores.requirements,
    milestones: stores.milestones,
    demos: stores.demos,
  });
  const items = new Map(stores.requirements.getSnapshot().items.map((item) => [item.id, item]));
  assert(
    items.get(inEarly)?.sprintId === 'w-1' && items.get(inEarly)?.targetMilestoneId === 'wm-1',
    'an item in a matched sprint is in the workspace’s, and follows its milestone',
  );
  assert(
    !items.get(inLate)?.sprintId && items.get(inLate)?.targetMilestoneId === ownMilestone,
    'an item in an unmatched sprint is in the backlog; its added milestone keeps its id',
  );
  assert(!items.get(inNone)?.sprintId, 'an item in no sprint is left alone');
  const mine = new Map(stores.milestones.getSnapshot().map((m) => [m.id, m]));
  assert(
    !mine.has(sameMilestone) && (mine.get('wm-1')?.relatedItemIds ?? []).join() === inEarly,
    'what a milestone was for goes to the workspace milestone it became',
  );
  assert(
    (mine.get(ownMilestone)?.relatedItemIds ?? []).join() === inLate,
    'and stays with one that is added as it is',
  );
  const segments = stores.demos.getSnapshot().demos[0].segments as {
    sprintId?: string;
    piId?: string;
  }[];
  assert(
    segments[0].sprintId === 'w-1' && segments[0].piId === 'wpi-1' && !('sprintId' in segments[1]),
    'a demo’s plan segment follows its sprint and increment, or loses one that has no match',
  );

  // Then the copy: the document's own increments give way to the workspace's.
  markCadenceAdopted(doc, 'ws-a');
  const own = { programIncrements: stores.programIncrements, milestones: stores.milestones };
  mirrorCadence(doc, own, { increments: workspace.increments, milestones: workspaceMilestones });
  assert(
    stores.programIncrements
      .getSnapshot()
      .map((pi) => pi.id)
      .join() === 'wpi-1',
    'after which the document’s copy holds the workspace’s increments and not its own',
  );
  assert(
    (stores.milestones.getSnapshot().find((m) => m.id === 'wm-1')?.relatedItemIds ?? []).join() ===
      inEarly,
    'and its milestones are still for what they were for',
  );
  for (const store of Object.values(stores)) store.destroy();
}

console.log('=== Milestones, put together ===');
{
  const doc = new Y.Doc();
  const stores = createDocumentStores(doc);
  const undo = createUndoController(doc);
  const theirs = createLocalMilestonesStore([
    milestone('wm-1', 'Release 1', '2027-02-01'),
    milestone('wm-2', 'Audit', '2027-03-01'),
  ]);
  const composed = composeMilestones(theirs, undoableStore(stores.milestones, undo), doc);
  let told = 0;
  composed.subscribe(() => told++);

  const first = composed.getSnapshot();
  assert(
    first.map((m) => m.id).join() === 'wm-1,wm-2' && (first[0].relatedItemIds ?? []).length === 0,
    'the workspace’s milestones, for nothing yet',
  );
  assert(composed.getSnapshot() === first, 'asked again with nothing changed, it is the same list');

  composed.addRelatedItem('wm-1', 'TICKET-1');
  const linked = composed.getSnapshot();
  assert(
    (linked[0].relatedItemIds ?? []).join() === 'TICKET-1' && told > 0,
    'linking an item writes it to the document, which did not have the milestone yet',
  );
  assert(linked[1] === first[1], 'a milestone that did not change is the same object as before');
  assert(
    theirs.getSnapshot()[0] === theirs.getSnapshot()[0] && !theirs.getSnapshot()[0].relatedItemIds,
    'and the workspace’s milestone says nothing of it',
  );
  undo.undo();
  assert(
    (composed.getSnapshot()[0].relatedItemIds ?? []).length === 0,
    'it is undone with the document',
  );

  composed.updateMilestone('wm-2', { name: 'Security audit', relatedItemIds: ['TICKET-2'] });
  const renamed = composed.getSnapshot()[1];
  assert(
    theirs.getSnapshot()[1].name === 'Security audit' &&
      renamed.name === 'Security audit' &&
      (renamed.relatedItemIds ?? []).join() === 'TICKET-2',
    'one change to both goes to each: the name to the workspace, the items to the document',
  );

  const added = composed.addMilestone({
    type: 'release',
    name: 'Release 2',
    scheduledAt: '2027-04-01',
    relatedItemIds: ['TICKET-3'],
  });
  const withAdded = composed.getSnapshot().find((m) => m.id === added);
  assert(
    !!withAdded &&
      theirs.getSnapshot().some((m) => m.id === added) &&
      (withAdded.relatedItemIds ?? []).join() === 'TICKET-3',
    'a new milestone is the workspace’s, and for the document’s items from the start',
  );

  composed.deleteMilestone('wm-1');
  assert(
    !composed.getSnapshot().some((m) => m.id === 'wm-1') &&
      !theirs.getSnapshot().some((m) => m.id === 'wm-1'),
    'removing one removes it from the workspace',
  );
  for (const store of Object.values(stores)) store.destroy();
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll document cadence checks passed.');
