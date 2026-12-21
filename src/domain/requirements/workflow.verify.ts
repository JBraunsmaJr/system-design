/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/workflow.verify.ts
 */
import {
  canRemoveStatus,
  DEFAULT_WORKFLOW,
  finishedStatus,
  initialStatus,
  isBackwardMove,
  isClosed,
  isDone,
  isDropped,
  isNotStarted,
  isOpen,
  isUnderWay,
  isUsableWorkflow,
  newStatusId,
  parseWorkflow,
  resolveStatus,
  sameWorkflow,
  statusOrderAfterMove,
  type Workflow,
  withStatusesReordered,
  withStatusRemoved,
  withStatusSaved,
  workflowOf,
} from './workflow';
import { createLocalTeamStore } from '../../collab/stores/teamStore';
import { createYjsTeamStore } from '../../collab/stores/yjsTeamStore';
import { computeFeatureHealth } from '../timeline/featureHealth';
import { computeDependencyGraph } from '../timeline/dependencyGraph';
import { computeEpicInferredSchedule } from '../timeline/epicScheduling';
import { computeCoverage } from './requirementsCoverage';
import { itemMatchesFilter } from './requirementsFilter';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry';
import type { RequirementsDocument } from './requirementsTypes';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes';
import * as Y from 'yjs';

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

/** The first team's workflow. */
const TEAM: Workflow = [
  { id: 'todo', label: 'To do', color: '#888888', category: 'not-started' },
  { id: 'in-progress', label: 'In progress', color: '#f29900', category: 'in-progress' },
  { id: 'in-review', label: 'In review', color: '#9061f9', category: 'in-verification' },
  { id: 'testing', label: 'Testing', color: '#9061f9', category: 'in-verification' },
  { id: 'done', label: 'Done', color: '#0fa36b', category: 'done' },
  { id: 'cancelled', label: 'Cancelled', color: '#e5484d', category: 'dropped' },
  { id: 'duplicate', label: 'Duplicate', color: '#e5484d', category: 'dropped' },
];
const at = (status?: string) => ({ status });
const ids = (workflow: Workflow) => workflow.map((s) => s.id).join();

// === Which workflow ===
{
  assert(workflowOf(undefined) === DEFAULT_WORKFLOW, 'no team has the built-in statuses');
  assert(workflowOf({}) === DEFAULT_WORKFLOW, 'nor does a team that has not changed them');
  assert(workflowOf({ statuses: [...TEAM] }).length === 7, "a team's own are used");
  assert(
    workflowOf({ statuses: TEAM.filter((s) => s.category !== 'done') }) === DEFAULT_WORKFLOW,
    'statuses work could never finish in read as the built-in ones',
  );
  assert(isUsableWorkflow(TEAM) && !isUsableWorkflow([]), 'usable: somewhere to start and finish');
  assert(
    initialStatus(TEAM).id === 'todo' && finishedStatus(TEAM).id === 'done',
    'work starts in the first "not started" status and finishes in the first "done" one',
  );
}

// === What an item is in ===
{
  assert(resolveStatus(TEAM, 'testing').label === 'Testing', 'the status it names');
  assert(resolveStatus(TEAM, undefined).id === 'todo', 'none reads as the initial status');
  assert(resolveStatus(TEAM, 'gone').id === 'todo', 'so does one the team no longer has');
  const renamed: Workflow = [
    { id: 'backlog', label: 'Backlog', color: '#888888', category: 'not-started' },
    { id: 'doing', label: 'Doing', color: '#f29900', category: 'in-progress' },
    { id: 'shipped', label: 'Shipped', color: '#0fa36b', category: 'done' },
  ];
  assert(
    resolveStatus(renamed, 'done').id === 'shipped' &&
      resolveStatus(renamed, 'in-progress').id === 'doing' &&
      resolveStatus(renamed, 'todo').id === 'backlog',
    'the original ids keep their meaning in a workflow that has other names',
  );

  assert(isDone(TEAM, at('done')) && !isDone(TEAM, at('testing')), 'done is done');
  assert(
    isDropped(TEAM, at('cancelled')) && isDropped(TEAM, at('duplicate')),
    'cancelled and duplicate are dropped',
  );
  assert(
    isClosed(TEAM, at('done')) && isClosed(TEAM, at('duplicate')) && !isClosed(TEAM, at('testing')),
    'closed is done or dropped',
  );
  assert(isOpen(TEAM, at('in-review')) && !isOpen(TEAM, at('cancelled')), 'open is the rest');
  assert(
    isUnderWay(TEAM, at('in-progress')) &&
      isUnderWay(TEAM, at('testing')) &&
      !isUnderWay(TEAM, at('todo')) &&
      !isUnderWay(TEAM, at('done')),
    'under way is being built or being checked',
  );
  assert(isNotStarted(TEAM, at()) && !isNotStarted(TEAM, at('in-review')), 'not started');
}

// === Going backward ===
{
  assert(isBackwardMove(TEAM, 'testing', 'in-progress'), 'testing back to in progress is backward');
  assert(isBackwardMove(TEAM, 'done', 'in-review'), 'so is reopening');
  assert(!isBackwardMove(TEAM, 'in-progress', 'in-review'), 'forward is not');
  assert(!isBackwardMove(TEAM, 'in-review', 'testing'), 'nor is a move within a category');
  assert(
    !isBackwardMove(TEAM, 'testing', 'cancelled') && !isBackwardMove(TEAM, 'cancelled', 'todo'),
    'nor is dropping something, or picking it back up',
  );
}

// === Changing the list ===
{
  const added = withStatusSaved(DEFAULT_WORKFLOW, {
    id: 'testing',
    label: 'Testing',
    color: '#9061f9',
    category: 'in-verification',
  });
  assert(
    ids(added) === 'backlog,todo,in-progress,in-review,done,testing',
    'a new status goes at the end',
  );
  assert(
    withStatusSaved(added, { ...added[5], label: 'QA' })[5].label === 'QA',
    'saving one that exists changes it in place',
  );
  assert(
    ids(
      withStatusesReordered(added, ['backlog', 'todo', 'in-progress', 'in-review', 'testing']),
    ) === 'backlog,todo,in-progress,in-review,testing,done',
    'reordering puts the named ones first, in that order',
  );
  assert(
    statusOrderAfterMove(added, 5, 4).join() === 'backlog,todo,in-progress,in-review,testing,done',
    'dragging one gives the order to ask for',
  );
  assert(
    ids(withStatusRemoved(added, 'testing')) === 'backlog,todo,in-progress,in-review,done',
    'removing one',
  );
  // One status to start in and one to finish in: neither can go.
  const THREE = DEFAULT_WORKFLOW.filter((s) => ['todo', 'in-progress', 'done'].includes(s.id));
  assert(
    ids(withStatusRemoved(THREE, 'done')) === 'todo,in-progress,done' &&
      !canRemoveStatus(THREE, 'done') &&
      !canRemoveStatus(THREE, 'todo') &&
      canRemoveStatus(THREE, 'in-progress') &&
      // With Backlog beside it, To Do is no longer the only place to start.
      canRemoveStatus(DEFAULT_WORKFLOW, 'todo') &&
      !canRemoveStatus(DEFAULT_WORKFLOW, 'done'),
    'the only status work can finish in, or start in, cannot be removed',
  );
  assert(
    withStatusSaved(THREE, { ...THREE[2], category: 'dropped' })[2].category === 'done',
    'nor turned into something else',
  );
  assert(
    newStatusId('Code review!', DEFAULT_WORKFLOW) === 'code-review' &&
      newStatusId('Done', DEFAULT_WORKFLOW) === 'done-2',
    'an id comes from the name, and is not one already taken',
  );
}

// === Read from a file ===
{
  assert(parseWorkflow(undefined) === undefined, 'no list is no workflow');
  const parsed = parseWorkflow([
    ...TEAM,
    { id: 'todo', label: 'Again', category: 'not-started' },
    { id: 'odd', label: 'Odd', category: 'sideways' },
    { id: '', label: 'No id', category: 'done' },
    'text',
    { id: 'plain', label: '  Plain  ', category: 'in-progress' },
  ]);
  assert(
    !!parsed && ids(parsed) === `${ids(TEAM)},plain`,
    'duplicates, unknown categories and non-statuses are dropped',
  );
  assert(
    parsed![7].label === 'Plain' && parsed![7].color === '#F2994A',
    "a name is trimmed, and a missing color is the category's",
  );
  assert(
    parseWorkflow([{ id: 'a', label: 'A', category: 'not-started' }]) === undefined,
    'a list work could not finish in is no workflow',
  );
  assert(sameWorkflow(TEAM, [...TEAM]) && !sameWorkflow(TEAM, DEFAULT_WORKFLOW), 'same or not');
}

// === In the team stores ===
for (const [name, make] of [
  ['local', () => createLocalTeamStore(EMPTY_TEAM_DOCUMENT)],
  ['collaborative', () => createYjsTeamStore(new Y.Doc())],
] as const) {
  const store = make();
  assert(
    store.getSnapshot().settings.statuses === undefined,
    `${name}: a new team has not changed its statuses`,
  );
  store.saveStatus({
    id: 'testing',
    label: 'Testing',
    color: '#9061f9',
    category: 'in-verification',
  });
  assert(
    ids(workflowOf(store.getSnapshot().settings)) ===
      'backlog,todo,in-progress,in-review,done,testing',
    `${name}: the first change starts from the built-in ones`,
  );
  store.reorderStatuses(['backlog', 'todo', 'in-progress', 'in-review', 'testing', 'done']);
  store.saveStatus({ id: 'testing', label: 'QA', color: '#9061f9', category: 'in-verification' });
  const after = workflowOf(store.getSnapshot().settings);
  assert(
    ids(after) === 'backlog,todo,in-progress,in-review,testing,done' && after[4].label === 'QA',
    `${name}: reordering and renaming`,
  );
  store.deleteStatus('done');
  assert(
    ids(workflowOf(store.getSnapshot().settings)) ===
      'backlog,todo,in-progress,in-review,testing,done',
    `${name}: the last finishing status stays`,
  );
  store.deleteStatus('testing');
  assert(
    ids(workflowOf(store.getSnapshot().settings)) === 'backlog,todo,in-progress,in-review,done',
    `${name}: another can be removed`,
  );
  store.setStatuses(TEAM);
  assert(
    sameWorkflow(workflowOf(store.getSnapshot().settings), TEAM),
    `${name}: a whole list is brought across`,
  );
}

// Two people changing the list at once.
{
  const a = new Y.Doc();
  const b = new Y.Doc();
  const storeA = createYjsTeamStore(a);
  storeA.setStatuses(TEAM);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const storeB = createYjsTeamStore(b);
  storeA.saveStatus({ ...TEAM[3], label: 'QA' });
  storeB.reorderStatuses(['todo', 'in-progress', 'testing', 'in-review']);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  const merged = workflowOf(storeA.getSnapshot().settings);
  assert(
    ids(merged).startsWith('todo,in-progress,testing,in-review') &&
      merged.find((s) => s.id === 'testing')?.label === 'QA' &&
      sameWorkflow(merged, workflowOf(storeB.getSnapshot().settings)),
    'one renaming while another reorders keeps both changes',
  );
}

// === What the rest of the editor makes of it ===
{
  const ticket = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    typeId: 'ticket',
    title: id,
    body: '',
    status,
    points: 2,
    ...extra,
  });
  const doc: RequirementsDocument = {
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    items: [
      { id: 'EPIC-1', typeId: 'epic', title: 'Feature', body: '' },
      ticket('T-1', 'done'),
      ticket('T-2', 'testing'),
      ticket('T-3', 'cancelled'),
      ticket('T-4', 'todo'),
      ticket('T-5', 'duplicate'),
    ],
    relationships: [
      ...['T-1', 'T-2', 'T-3', 'T-4', 'T-5'].map((id) => ({
        id: `p-${id}`,
        typeId: 'parent-of',
        fromItemId: 'EPIC-1',
        toItemId: id,
      })),
      // T-4 waits on the cancelled T-3, which is to say on nothing.
      { id: 'b', typeId: 'blocks', fromItemId: 'T-3', toItemId: 'T-4' },
    ],
    nextSequence: {},
  };
  const team = {
    ...EMPTY_TEAM_DOCUMENT,
    settings: { ...EMPTY_TEAM_DOCUMENT.settings, statuses: [...TEAM] },
  };

  const [feature] = computeFeatureHealth({
    requirements: doc,
    programIncrements: [],
    milestones: [],
    team,
    today: '2026-01-05',
  });
  assert(
    feature.total === 3 && feature.done === 1 && feature.inProgress === 1 && feature.todo === 1,
    `a feature counts what is done, under way and not started, and leaves dropped work out (${feature.total}/${feature.done}/${feature.inProgress}/${feature.todo})`,
  );
  assert(feature.points === 6 && feature.donePoints === 2, 'in points too');

  const schedule = computeEpicInferredSchedule('EPIC-1', doc, [], [], TEAM);
  assert(
    schedule.totalChildrenCount === 3 && schedule.completedChildrenCount === 1,
    'an epic is made of the work that was not dropped',
  );

  const coverage = computeCoverage(doc, new Set(), TEAM);
  assert(coverage.workable === 3 && coverage.done === 1, 'so is how much work is done');

  const graph = computeDependencyGraph(doc, TEAM);
  const node = (id: string) => graph.nodes.find((n) => n.item.id === id);
  assert(!node('T-3') && !node('T-5'), 'dropped work is not in the dependency graph');
  assert(node('T-4')?.state === 'unlocked', 'and nothing waits on it');
  assert(node('T-2')?.state === 'in-progress', 'work being checked is under way');
  assert(node('T-1')?.state === 'done', 'done is done');

  const matches = (id: string, statuses: string[]) =>
    itemMatchesFilter(
      doc.items.find((i) => i.id === id)!,
      { statuses },
      {
        doc,
        existingSprintIds: new Set(),
        workflow: TEAM,
      },
    );
  assert(matches('T-2', ['testing']) && !matches('T-2', ['done']), 'filtering by a team status');
}

if (failures > 0) console.error(`${failures} failure(s)`);
