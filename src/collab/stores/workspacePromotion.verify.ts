/**
 * Work that belongs to a workspace: promoting it there, a document's copy
 * of it, and the two shown as one.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/stores/workspacePromotion.verify.ts
 */
import * as Y from 'yjs';
import { setHistoryClock } from '../../domain/requirements/itemHistory';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../../domain/requirements/requirementsRegistry';
import {
  EMPTY_REQUIREMENTS_DOCUMENT,
  type RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import {
  countNotPromotedUnder,
  isStaleWorkspaceItem,
  isWorkspaceItem,
  promotableDescendants,
} from '../../domain/requirements/workspaceItems';
import { computeRetrospective, retroScopes } from '../../domain/timeline/retrospective';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import { createLocalRequirementsStore, type RequirementsStore } from './requirementsStore';
import { withWorkspaceItems } from './workspaceItemsStore';
import {
  ensureItemType,
  moveWorkspaceLinks,
  promoteItems,
  referenceWorkspaceItems,
  refreshWorkspaceCopies,
} from './workspacePromotion';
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

const BASE: RequirementsDocument = {
  ...EMPTY_REQUIREMENTS_DOCUMENT,
  itemTypes: BUILT_IN_ITEM_TYPES,
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
};
const PARENT = BUILT_IN_RELATIONSHIP_TYPES.find((type) => /parent/i.test(type.label))!.id;

const local = (): RequirementsStore => createLocalRequirementsStore(BASE);
const shared = (): RequirementsStore => {
  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, BASE);
  return createYjsRequirementsStore(doc);
};

/** Hands out PLAT-1, PLAT-2, ... as the store would. */
const PLAN = { docId: 'd1', title: () => 'Checkout plan' };
const OTHER = { docId: 'd2', title: () => 'Another plan' };
function sequence() {
  let next = 1;
  return async (count: number) => Array.from({ length: count }, () => `PLAT-${next++}`);
}

let clock = Date.parse('2026-03-02T09:00:00.000Z');
setHistoryClock(() => new Date(clock).toISOString());
const later = (hours: number) => {
  clock += hours * 3600_000;
};

async function scenario(name: string, make: () => RequirementsStore) {
  clock = Date.parse('2026-03-02T09:00:00.000Z');
  const document = make();
  const work = make();
  const takeIds = sequence();

  // A document with an epic, two tickets under it, a requirement, and a spike
  // of a type only this document has.
  const epic = document.addItem('epic');
  document.updateItem(epic, { title: 'Checkout' });
  const t1 = document.addChildItem(epic, 'ticket', 'Cart API')!;
  const t2 = document.addChildItem(epic, 'ticket', 'Payment form')!;
  const req = document.addItem('requirement');
  document.updateItem(req, { title: 'Refunds' });
  document.addCustomType('Spike', 'SPIKE', '#ff8800', true);
  const spikeType = document.getSnapshot().itemTypes.find((type) => type.label === 'Spike')!;
  const spike = document.addItem(spikeType.id);
  document.createAndAssignCategory(t1, 'Payments');
  document.updateItem(t1, { points: 5, sprintId: 's1', body: `Needs #${t2} and #${req}.` });
  later(2);
  document.updateItem(t1, { status: 'in-progress' });
  document.updateItem(req, { body: `Covered by #${t1}.` });
  document.addRelationship(PARENT, req, t2);
  const linksBefore = document.getSnapshot().relationships.length;

  // === Promotion ===
  later(1);
  const promoted = await promoteItems({
    ids: [epic, t1, req, spike],
    document,
    work,
    source: PLAN,
    takeIds,
  });
  assert(
    promoted.map((p) => `${p.from}>${p.to}`).join() ===
      `${epic}>PLAT-1,${t1}>PLAT-2,${spike}>PLAT-3`,
    `${name}: work and epics are promoted, each to an id of the workspace's; a requirement is not`,
  );
  const ws = work.getSnapshot();
  const arrived = ws.items.find((item) => item.id === 'PLAT-2')!;
  assert(
    arrived.title === 'Cart API' &&
      arrived.points === 5 &&
      arrived.sprintId === 's1' &&
      arrived.status === 'in-progress' &&
      !arrived.workspace,
    `${name}: an item arrives in the workspace with what it had`,
  );
  assert(
    arrived.history!.map((entry) => entry.field).join() ===
      'created,sprint,points,status,promoted' &&
      arrived.history![4].from === t1 &&
      arrived.formerIds?.join() === t1,
    `${name}: its history too, then that it was promoted, and its old id is remembered`,
  );
  assert(
    arrived.body ===
      `Needs [#${t2}](?doc=d1&item=${t2} "Payment form, in Checkout plan") and [#${req}](?doc=d1&item=${req} "Refunds, in Checkout plan").`,
    `${name}: what its text says of items still in the document becomes links into it`,
  );
  assert(
    ws.categories.some((c) => c.label === 'Payments' && c.id === arrived.categoryId),
    `${name}: its category goes by name`,
  );
  const spikeThere = ws.items.find((item) => item.id === 'PLAT-3')!;
  assert(
    ws.itemTypes.find((type) => type.id === spikeThere.typeId)?.label === 'Spike',
    `${name}: a type the workspace did not have is added to its one list`,
  );
  assert(
    ws.relationships.length === 1 &&
      ws.relationships[0].fromItemId === 'PLAT-1' &&
      ws.relationships[0].toItemId === 'PLAT-2',
    `${name}: a link between two promoted items goes with them`,
  );

  const after = document.getSnapshot();
  const copy = after.items.find((item) => item.id === 'PLAT-2')!;
  assert(
    isWorkspaceItem(copy) &&
      copy.title === 'Cart API' &&
      copy.points === 5 &&
      copy.body === '' &&
      copy.history === undefined &&
      copy.formerIds?.join() === t1 &&
      !after.items.some((item) => item.id === t1),
    `${name}: in the document it is replaced by a small copy under the new id`,
  );
  assert(
    after.items.find((item) => item.id === req)!.body === 'Covered by #PLAT-2.',
    `${name}: text that named the old id names the new one`,
  );
  const epicToT2 = after.relationships.find((r) => r.toItemId === t2 && r.fromItemId === 'PLAT-1');
  assert(
    after.relationships.length === linksBefore - 1 && epicToT2 !== undefined,
    `${name}: a link to an item still in the document stays in the document`,
  );
  assert(
    (await promoteItems({ ids: ['PLAT-2', req], document, work, source: PLAN, takeIds })).length ===
      0,
    `${name}: what is already the workspace's is not promoted again`,
  );

  // === One list ===
  let refusals = 0;
  const source = { store: work, document: PLAN, editable: true, onRefused: () => refusals++ };
  const plan = withWorkspaceItems(document, source);
  const seen = plan.getSnapshot();
  const live = seen.items.find((item) => item.id === 'PLAT-2')!;
  assert(
    live.body === `Needs #${t2} and #${req}.` &&
      live.workspace?.live === true &&
      !isStaleWorkspaceItem(live) &&
      live.typeId === 'ticket' &&
      live.categoryId === after.categories.find((c) => c.label === 'Payments')?.id,
    `${name}: a document shows the workspace's own item where it has a copy, under its own type and category`,
  );
  assert(
    seen.items.length === after.items.length &&
      seen.relationships.length === after.relationships.length + 1,
    `${name}: with the workspace's links among them, and nothing it has no copy of`,
  );
  assert(plan.getSnapshot() === seen, `${name}: the same snapshot until something changes`);

  // The next day: a change of estimate after the sprint's first day.
  later(28);
  let notified = 0;
  const stop = plan.subscribe(() => notified++);
  plan.updateItem('PLAT-2', { status: 'done', points: 8 });
  const changed = work.getSnapshot().items.find((item) => item.id === 'PLAT-2')!;
  assert(
    changed.status === 'done' &&
      changed.points === 8 &&
      changed
        .history!.slice(-2)
        .map((entry) => entry.field)
        .join() === 'status,points' &&
      document.getSnapshot().items.find((item) => item.id === 'PLAT-2')!.status === 'in-progress',
    `${name}: a change to it goes to the workspace, which records it; the copy is left alone`,
  );
  assert(notified > 0, `${name}: and the document's views are told`);
  stop();
  assert(
    plan.getSnapshot().items.find((item) => item.id === t2) ===
      seen.items.find((item) => item.id === t2),
    `${name}: an item that did not change is the same object`,
  );
  plan.updateItems([
    { id: 'PLAT-3', patch: { title: 'Try Stripe' } },
    { id: t2, patch: { title: 'Card form' } },
  ]);
  assert(
    work.getSnapshot().items.find((item) => item.id === 'PLAT-3')!.title === 'Try Stripe' &&
      document.getSnapshot().items.find((item) => item.id === t2)!.title === 'Card form',
    `${name}: a bulk edit goes where each item lives`,
  );
  assert(
    plan.convertItemType('PLAT-2', 'epic') === undefined && refusals === 1,
    `${name}: a workspace item's type is not converted from a document`,
  );
  assert(
    plan.addRelationship(PARENT, 'PLAT-1', 'PLAT-3') === null &&
      work.getSnapshot().relationships.length === 2,
    `${name}: a link between two workspace items is made in the workspace`,
  );
  const cross = plan
    .getSnapshot()
    .relationships.find((r) => r.toItemId === t2 && r.fromItemId === 'PLAT-1');
  assert(cross !== undefined, `${name}: the epic still has its ticket in the document`);

  // The history shows in a retrospective as if it had never moved.
  const retro = computeRetrospective(
    retroScopes([
      {
        id: 'p',
        name: 'PI',
        startDate: '2026-03-02',
        sprints: [{ id: 's1', name: 'S1', durationDays: 14 }],
      },
    ])[1],
    { requirements: plan.getSnapshot(), team: EMPTY_TEAM_DOCUMENT, now: clock + 20 * 86_400_000 },
  );
  assert(
    retro.committed.count === 1 && retro.done.count === 1 && retro.reestimated === 1,
    `${name}: and a retrospective reads a promoted ticket's history as one`,
  );

  // === Out of reach ===
  const cached = withWorkspaceItems(document, {
    store: work,
    document: PLAN,
    current: false,
    editable: false,
    onRefused: () => refusals++,
  });
  const remembered = cached.getSnapshot().items.find((item) => item.id === 'PLAT-2')!;
  assert(
    isStaleWorkspaceItem(remembered) && remembered.status === 'done' && remembered.body !== '',
    `${name}: before the store answers, what this browser kept shows, marked as possibly out of date`,
  );
  const offline = withWorkspaceItems(document, {
    store: null,
    document: PLAN,
    editable: false,
    onRefused: () => refusals++,
  });
  const stale = offline.getSnapshot().items.find((item) => item.id === 'PLAT-2')!;
  assert(
    isStaleWorkspaceItem(stale) && stale.status === 'in-progress' && stale.title === 'Cart API',
    `${name}: without the store the document shows its copy, as it last knew it`,
  );
  const refusedBefore = refusals;
  offline.updateItem('PLAT-2', { status: 'todo' });
  assert(
    refusals === refusedBefore + 1 &&
      document.getSnapshot().items.find((item) => item.id === 'PLAT-2')!.status === 'in-progress',
    `${name}: and it cannot be changed`,
  );
  offline.updateItem(t2, { points: 3 });
  assert(
    document.getSnapshot().items.find((item) => item.id === t2)!.points === 3,
    `${name}: the document's own items still can`,
  );

  assert(
    refreshWorkspaceCopies(document, work) === 2 &&
      document.getSnapshot().items.find((item) => item.id === 'PLAT-2')!.status === 'done' &&
      refreshWorkspaceCopies(document, work) === 0,
    `${name}: copies are brought up to date, and only when they are behind`,
  );

  // === Another document ===
  const other = make();
  const copied = referenceWorkspaceItems(['PLAT-2', 'PLAT-3', 'PLAT-99'], other, work);
  const theirs = other.getSnapshot();
  assert(
    copied.join() === 'PLAT-2,PLAT-3' &&
      theirs.items.every(isWorkspaceItem) &&
      theirs.itemTypes.find((type) => type.id === theirs.items[1].typeId)?.label === 'Spike',
    `${name}: another document takes a copy of workspace items, adding the type it lacked`,
  );
  assert(referenceWorkspaceItems(['PLAT-2'], other, work).length === 0, `${name}: once each`);
  const otherPlan = withWorkspaceItems(other, { ...source, document: OTHER });
  otherPlan.updateItem('PLAT-2', { title: 'Cart API v2' });
  assert(
    plan.getSnapshot().items.find((item) => item.id === 'PLAT-2')!.title === 'Cart API v2',
    `${name}: and a change made from one document shows in the other`,
  );

  // === References in text ===
  const bodyIn = (store: RequirementsStore, id = 'PLAT-2') =>
    store.getSnapshot().items.find((item) => item.id === id)!.body;
  const otherReq = other.addItem('requirement');
  assert(
    otherReq === req && bodyIn(otherPlan) === arrived.body,
    `${name}: another document with a ${req} of its own still shows the link to the first's`,
  );
  plan.updateItem('PLAT-2', { body: `See #${req}, \`#${req}\` and #PLAT-1.` });
  assert(
    bodyIn(plan) === `See #${req}, \`#${req}\` and #PLAT-1.` &&
      bodyIn(work) ===
        `See [#${req}](?doc=d1&item=${req} "Refunds, in Checkout plan"), \`#${req}\` and #PLAT-1.`,
    `${name}: a reference written later from the document reads plainly there and is a link in the workspace`,
  );
  otherPlan.updateItem('PLAT-2', { body: `${bodyIn(otherPlan)} Also #${req}.` });
  assert(
    bodyIn(plan) ===
      `See #${req}, \`#${req}\` and #PLAT-1. Also [#${req}](?doc=d2&item=${req} "In Another plan").` &&
      bodyIn(otherPlan).endsWith(`Also #${req}.`),
    `${name}: and each document's references stay its own`,
  );
  const last = make();
  const lastWork = make();
  const a = last.addItem('ticket');
  const b = last.addItem('ticket');
  last.updateItem(a, { body: `After #${b}.` });
  const lastIds = sequence();
  const move = (id: string) =>
    promoteItems({ ids: [id], document: last, work: lastWork, source: PLAN, takeIds: lastIds });
  await move(a);
  assert(
    bodyIn(lastWork, 'PLAT-1').includes(`item=${b}`),
    `${name}: a ticket left behind is linked`,
  );
  await move(b);
  assert(
    bodyIn(lastWork, 'PLAT-1') === 'After #PLAT-2.',
    `${name}: and once it is promoted too, is named by its new id`,
  );

  // === Objectives, and links between items promoted at different times ===
  const goals = make();
  const goalsWork = make();
  const goal = goals.addItem('objective');
  goals.updateItem(goal, {
    title: 'Checkout is live',
    objectivePiId: 'pi1',
    businessValue: 8,
    objectiveCommitment: 'stretch',
  });
  const feature = goals.addChildItem(goal, 'epic', 'Checkout')!;
  const step = goals.addChildItem(feature, 'ticket', 'Cart')!;
  const goalIds = sequence();
  const moveGoal = (id: string) =>
    promoteItems({ ids: [id], document: goals, work: goalsWork, source: PLAN, takeIds: goalIds });
  await moveGoal(feature);
  assert(
    goals.getSnapshot().relationships.length === 2 &&
      goalsWork.getSnapshot().relationships.length === 0,
    `${name}: an epic promoted alone keeps its links in the document`,
  );
  await moveGoal(step);
  await moveGoal(goal);
  const linksOf = (store: RequirementsStore) =>
    store
      .getSnapshot()
      .relationships.map((r) => `${r.fromItemId}>${r.toItemId}`)
      .sort()
      .join();
  assert(
    linksOf(goals) === '' && linksOf(goalsWork) === 'PLAT-1>PLAT-2,PLAT-3>PLAT-1',
    `${name}: once what is at the other end is promoted too, the link is the workspace's`,
  );
  const goalThere = goalsWork.getSnapshot().items.find((item) => item.id === 'PLAT-3')!;
  const goalCopy = goals.getSnapshot().items.find((item) => item.id === 'PLAT-3')!;
  assert(
    [goalThere, goalCopy].every(
      (item) =>
        item.typeId === 'objective' &&
        item.objectivePiId === 'pi1' &&
        item.businessValue === 8 &&
        item.objectiveCommitment === 'stretch',
    ),
    `${name}: an objective is promoted with its increment and value, which its copy keeps`,
  );
  // Links left behind by an earlier version, one of them made twice.
  goals.addRelationship(PARENT, 'PLAT-3', 'PLAT-2');
  goals.addRelationship(PARENT, 'PLAT-1', 'PLAT-2');
  const ownReq = goals.addItem('requirement');
  goals.addRelationship(PARENT, ownReq, 'PLAT-2');
  assert(
    moveWorkspaceLinks(goals, goalsWork) === 2 &&
      linksOf(goalsWork) === 'PLAT-1>PLAT-2,PLAT-3>PLAT-1,PLAT-3>PLAT-2' &&
      linksOf(goals) === `${ownReq}>PLAT-2` &&
      moveWorkspaceLinks(goals, goalsWork) === 0,
    `${name}: links the document still held go once each, and one to its own item stays`,
  );
  assert(
    ensureItemType(goalsWork, {
      id: 'team-goal',
      label: 'PI Goal',
      prefix: 'OBJ',
      color: '#ffffff',
      isBuiltIn: false,
      isWorkable: false,
    }) === 'objective',
    `${name}: a team's own objective type is the workspace's Objective`,
  );

  goals.addCustomType('Sub-epic', 'SUB', '#ffffff', false);
  const subEpic = goals.getSnapshot().itemTypes.find((type) => type.label === 'Sub-epic')!;
  assert(
    (await moveGoal(goals.addItem(subEpic.id))).length === 1,
    `${name}: a team's own type of epic can be promoted, as it is an epic everywhere else`,
  );

  otherPlan.deleteItem('PLAT-3');
  assert(
    !other.getSnapshot().items.some((item) => item.id === 'PLAT-3') &&
      work.getSnapshot().items.some((item) => item.id === 'PLAT-3'),
    `${name}: deleting it from a document removes the copy, not the workspace's item`,
  );

  assert(
    promotableDescendants(plan.getSnapshot(), ['PLAT-1']).join() === t2 &&
      countNotPromotedUnder(plan.getSnapshot(), 'PLAT-1') === 1 &&
      countNotPromotedUnder(plan.getSnapshot(), 'PLAT-2') === 0,
    `${name}: a workspace epic says which of its tickets are still the document's, to offer them`,
  );

  work.deleteItem('PLAT-3');
  const gone = plan.getSnapshot().items.find((item) => item.id === 'PLAT-3')!;
  assert(
    gone.workspace?.removed === true &&
      isStaleWorkspaceItem(gone) &&
      plan.getSnapshot().items.find((item) => item.id === 'PLAT-3') === gone,
    `${name}: an item deleted from the workspace shows as the document last knew it, marked as removed`,
  );
  plan.deleteItem('PLAT-3');
  assert(
    !plan.getSnapshot().items.some((item) => item.id === 'PLAT-3'),
    `${name}: until its copy is deleted from the document`,
  );

  const builtIn = BUILT_IN_ITEM_TYPES.find((type) => type.id === 'ticket')!;
  assert(
    ensureItemType(work, builtIn) === 'ticket',
    `${name}: a built-in type is itself everywhere`,
  );
}

async function main() {
  await scenario('a file', local);
  await scenario('a collaborative document', shared);
  setHistoryClock();
  if (failures > 0) console.error(`${failures} failure(s)`);
}
void main();
