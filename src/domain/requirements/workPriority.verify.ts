/**
 * Checks for priority: the team's levels, which requirements, work and
 * epics share, how items sort and
 * filter by them, and how the levels are stored and merged. Run with:
 *
 *   npx tsx src/domain/requirements/workPriority.verify.ts
 */
import * as Y from 'yjs';
import {
  DEFAULT_WORK_PRIORITIES,
  hasWorkPriority,
  newWorkPriorityId,
  parseWorkPriorities,
  priorityIdOf,
  priorityPatch,
  resolveWorkPriority,
  sortByWorkPriority,
  type WorkPriorityLevel,
  withWorkPrioritiesReordered,
  workPrioritiesOf,
  workPriorityOrderAfterMove,
  workPriorityRank,
} from './workPriority.ts';
import {
  itemMatchesFilter,
  NO_PRIORITY_FILTER_VALUE,
  normalizeFilter,
} from './requirementsFilter.ts';
import { buildEpicTree, sortEpicTree } from './requirementsHierarchy.ts';
import { bulkPatches } from './requirementsBulkEdit.ts';
import { BUILT_IN_ITEM_TYPES, BUILT_IN_RELATIONSHIP_TYPES } from './requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore.ts';
import { createYjsTeamStore } from '../../collab/stores/yjsTeamStore.ts';
import { adoptTeam, createLocalTeamStore, seedTeamStore } from '../../collab/stores/teamStore.ts';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from '../timeline/teamTypes.ts';
import { parseDiagramFile, toDiagramFile } from '../canvas/serialization.ts';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error('FAIL:', msg);
    failures++;
  } else {
    console.log('ok:', msg);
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

const doc: RequirementsDocument = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  categories: [],
  items: [
    item('TICKET-1', 'ticket', { workPriorityId: 'low' }),
    item('TICKET-2', 'ticket'),
    item('TICKET-3', 'ticket', { workPriorityId: 'critical' }),
    item('TICKET-4', 'ticket', { workPriorityId: 'gone' }),
    item('TICKET-5', 'ticket', { workPriorityId: 'critical' }),
    item('EPIC-1', 'epic', { workPriorityId: 'high' }),
    item('REQ-1', 'requirement', { workPriorityId: 'high' }),
  ],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  relationships: [],
  nextSequence: {},
};
const byId = (id: string) => doc.items.find((i) => i.id === id)!;
const ids = (items: { id: string }[]) => items.map((i) => i.id).join(',');
const levels = DEFAULT_WORK_PRIORITIES;

console.log('=== Levels ===');
assert(
  ids([...workPrioritiesOf(undefined)]) === 'critical,high,medium,low,lowest',
  'a team that has not changed them has the five defaults, most urgent first',
);
assert(
  workPrioritiesOf({ priorities: [] }).length === 0,
  'a team that removed every level has none, not the defaults',
);
assert(
  resolveWorkPriority(byId('TICKET-3'), levels)?.label === 'Critical',
  'an item has its level',
);
assert(resolveWorkPriority(byId('TICKET-2'), levels) === undefined, 'no priority is not a level');
assert(
  resolveWorkPriority(byId('TICKET-4'), levels) === undefined,
  'a level that no longer exists reads as no priority',
);
assert(
  workPriorityRank(byId('TICKET-4'), levels) === levels.length &&
    workPriorityRank(byId('TICKET-2'), levels) === levels.length,
  'both rank after every level',
);

console.log('\n=== What has a priority ===');
assert(hasWorkPriority(doc, byId('TICKET-1')), 'work has one');
assert(hasWorkPriority(doc, byId('EPIC-1')), 'an epic has one');
assert(hasWorkPriority(doc, byId('REQ-1')), 'and so does a requirement, on the same levels');
assert(
  !hasWorkPriority(doc, item('GOAL-1', 'goal')) && !hasWorkPriority(doc, item('RISK-1', 'risk')),
  'a goal or a risk has none',
);

console.log('\n=== A requirement from before the levels were shared ===');
assert(
  resolveWorkPriority({ priority: 'must' }, levels)?.id === 'high' &&
    resolveWorkPriority({ priority: 'should' }, levels)?.id === 'medium' &&
    resolveWorkPriority({ priority: 'could' }, levels)?.id === 'low',
  'must, should and could read as High, Medium and Low',
);
assert(
  priorityIdOf({ priority: 'must', workPriorityId: 'critical' }) === 'critical',
  'a level set since then is the one that counts',
);
assert(
  workPriorityRank({ priority: 'must' }, levels) === 1 &&
    ids(
      sortByWorkPriority(
        [
          { id: 'c', priority: 'could' as const },
          { id: 't', workPriorityId: 'critical' },
          { id: 'm', priority: 'must' as const },
        ],
        levels,
      ),
    ) === 't,m,c',
  'it ranks and sorts among everything else',
);
assert(
  resolveWorkPriority({ priority: 'must' }, [{ id: 'p1', label: 'P1', color: '#fff' }]) ===
    undefined,
  'with levels of the team own that have no such level, it is not set',
);
{
  const patch = priorityPatch(undefined);
  assert(
    'priority' in patch && patch.priority === undefined && patch.workPriorityId === undefined,
    'setting a priority, or none, clears the old field so it is not read back',
  );
}

console.log('\n=== Sorting ===');
const tickets = doc.items.filter((i) => i.typeId === 'ticket');
assert(
  ids(sortByWorkPriority(tickets, levels)) === 'TICKET-3,TICKET-5,TICKET-1,TICKET-2,TICKET-4',
  'most urgent first, ties and unset in the order they came, unset last',
);
const custom: WorkPriorityLevel[] = [
  { id: 'mission-critical', label: 'Mission critical', color: '#000000' },
  ...levels,
];
const withTop = [...tickets, item('TICKET-6', 'ticket', { workPriorityId: 'mission-critical' })];
assert(
  sortByWorkPriority(withTop, custom)[0].id === 'TICKET-6',
  'a level the team put at the top sorts above Critical',
);
assert(
  sortByWorkPriority(withTop, withWorkPrioritiesReordered(custom, ['low']))[0].id === 'TICKET-1',
  'reordering the levels reorders the items, with no item changed',
);
assert(tickets[0].id === 'TICKET-1', 'sorting returns a new list');

console.log('\n=== Sorting the epic tree ===');
const treeDoc: RequirementsDocument = {
  ...doc,
  items: [
    item('EPIC-1', 'epic', { workPriorityId: 'low' }),
    item('EPIC-2', 'epic', { workPriorityId: 'critical' }),
    item('TICKET-1', 'ticket'),
    item('TICKET-2', 'ticket', { workPriorityId: 'high' }),
    item('TICKET-3', 'ticket', { workPriorityId: 'medium' }),
    item('TICKET-4', 'ticket', { workPriorityId: 'high' }),
  ],
  relationships: [
    { id: 'r1', typeId: 'parent-of', fromItemId: 'EPIC-1', toItemId: 'TICKET-1' },
    { id: 'r2', typeId: 'parent-of', fromItemId: 'EPIC-1', toItemId: 'TICKET-2' },
  ],
};
const sorted = sortEpicTree(buildEpicTree(treeDoc), (items) => sortByWorkPriority(items, levels));
assert(ids(sorted.roots.map((n) => n.item)) === 'EPIC-2,EPIC-1', 'top-level epics are sorted');
assert(
  ids(sorted.roots[1].children.map((n) => n.item)) === 'TICKET-2,TICKET-1',
  'and each epic children, without leaving their parent',
);
assert(ids(sorted.unparented) === 'TICKET-4,TICKET-3', 'and the items under no epic');

console.log('\n=== Filtering ===');
const context = { doc, existingSprintIds: new Set<string>(), priorityLevels: levels };
const matching = (priorityIds: string[]) =>
  ids(doc.items.filter((i) => itemMatchesFilter(i, { priorityIds }, context)));
assert(matching(['critical']) === 'TICKET-3,TICKET-5', 'one level');
assert(
  matching(['critical', 'high']) === 'TICKET-3,TICKET-5,EPIC-1,REQ-1',
  'levels are alternatives, and a requirement at one is found with the work',
);
assert(
  matching([NO_PRIORITY_FILTER_VALUE]) === 'TICKET-2,TICKET-4',
  'no priority: unset, and a level that no longer exists',
);
assert(
  normalizeFilter({ priorityIds: ['high', 3] }).priorityIds?.join() === 'high',
  'a stored filter keeps its priority ids',
);

console.log('\n=== Bulk edit ===');
const patches = bulkPatches.priority(doc, doc.items, 'critical');
assert(
  ids(patches) === 'TICKET-1,TICKET-2,TICKET-4,EPIC-1,REQ-1',
  'applies to everything with a priority that is not already there',
);

console.log('\n=== Editing the levels ===');
assert(
  newWorkPriorityId('Mission Critical!', levels) === 'mission-critical',
  'an id from the label',
);
assert(newWorkPriorityId('High', levels) === 'high-2', 'made distinct from one that exists');
assert(
  workPriorityOrderAfterMove(levels, 1, 0).join() === 'high,critical,medium,low,lowest',
  'a level dragged up one place swaps with the one above',
);
assert(
  workPriorityOrderAfterMove(levels, 4, 0).join() === 'lowest,critical,high,medium,low' &&
    workPriorityOrderAfterMove(levels, 0, 3).join() === 'high,medium,low,critical,lowest',
  'dragged further, the ones it passes move over',
);
assert(
  workPriorityOrderAfterMove(levels, 0, 0).join() === levels.map((l) => l.id).join() &&
    workPriorityOrderAfterMove(levels, 0, 9).join() === levels.map((l) => l.id).join(),
  'dropped where it was, or nowhere, the order stays',
);
assert(parseWorkPriorities(undefined) === undefined, 'no list in a file means the defaults');
assert(
  ids(
    parseWorkPriorities([
      { id: 'a', label: ' A ', color: '#111111' },
      { id: 'a', label: 'again' },
      { id: 'b' },
      'junk',
      { id: 'c', label: 'C' },
    ]) ?? [],
  ) === 'a,c',
  'a list from a file drops what is not a level, and duplicates',
);

console.log('\n=== Stores ===');
for (const [name, make] of [
  ['local', () => createLocalTeamStore()],
  ['yjs', () => createYjsTeamStore(new Y.Doc())],
] as const) {
  const store = make();
  assert(store.getSnapshot().settings.priorities === undefined, `${name}: none until changed`);
  store.savePriority({ id: 'blocker', label: 'Blocker', color: '#ff0000' });
  assert(
    ids(store.getSnapshot().settings.priorities ?? []) ===
      'critical,high,medium,low,lowest,blocker',
    `${name}: the first change starts from the defaults; a new level goes last`,
  );
  store.reorderPriorities(['blocker']);
  assert(
    ids(store.getSnapshot().settings.priorities ?? []) ===
      'blocker,critical,high,medium,low,lowest',
    `${name}: reordered`,
  );
  store.savePriority({ id: 'high', label: 'Soon', color: '#00ff00' });
  const high = store.getSnapshot().settings.priorities?.[2];
  assert(high?.label === 'Soon' && high.color === '#00ff00', `${name}: renamed where it is`);
  store.deletePriority('lowest');
  assert(
    ids(store.getSnapshot().settings.priorities ?? []) === 'blocker,critical,high,medium,low',
    `${name}: removed`,
  );
  store.setPriorities([]);
  assert(store.getSnapshot().settings.priorities?.length === 0, `${name}: every level removed`);
  store.destroy();
}

console.log('\n=== Two people at once ===');
{
  const a = new Y.Doc();
  const b = new Y.Doc();
  const storeA = createYjsTeamStore(a);
  storeA.savePriority({ id: 'blocker', label: 'Blocker', color: '#ff0000' });
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const storeB = createYjsTeamStore(b);
  // One renames a level while the other moves it.
  storeA.savePriority({ id: 'high', label: 'Soon', color: '#F2994A' });
  storeB.reorderPriorities(['blocker', 'high']);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  const merged = storeA.getSnapshot().settings.priorities ?? [];
  assert(
    ids(merged) === 'blocker,high,critical,medium,low,lowest' && merged[1].label === 'Soon',
    'a rename and a reorder made at the same moment both survive',
  );
  assert(
    JSON.stringify(merged) === JSON.stringify(storeB.getSnapshot().settings.priorities),
    'and both people end with the same list',
  );
}

console.log('\n=== Bringing a team across ===');
{
  const fileTeam: TeamDocument = {
    members: [],
    settings: { ...EMPTY_TEAM_DOCUMENT.settings, priorities: custom },
  };
  const seeded = createYjsTeamStore(new Y.Doc());
  seedTeamStore(seeded, fileTeam);
  assert(
    ids(seeded.getSnapshot().settings.priorities ?? []) === ids(custom),
    'a file brings its own levels',
  );
  const plain = createYjsTeamStore(new Y.Doc());
  seedTeamStore(plain, EMPTY_TEAM_DOCUMENT);
  assert(plain.getSnapshot().settings.priorities === undefined, 'a file without any leaves none');

  const workspace = createYjsTeamStore(new Y.Doc(), { writeDefaults: false });
  assert(adoptTeam(workspace, fileTeam).settings, 'an untouched workspace adopts them');
  assert(
    ids(workspace.getSnapshot().settings.priorities ?? []) === ids(custom),
    'and now has the document levels',
  );
  const busy = createYjsTeamStore(new Y.Doc(), { writeDefaults: false });
  busy.savePriority({ id: 'p0', label: 'P0', color: '#000000' });
  adoptTeam(busy, fileTeam);
  assert(
    !busy.getSnapshot().settings.priorities?.some((l) => l.id === 'mission-critical'),
    'a workspace with levels of its own keeps them',
  );
}

console.log('\n=== The item field ===');
{
  const ydoc = new Y.Doc();
  seedYjsRequirementsDoc(ydoc, doc);
  const store = createYjsRequirementsStore(ydoc);
  const read = (id: string) => store.getSnapshot().items.find((i) => i.id === id)!;
  assert(read('TICKET-3').workPriorityId === 'critical', 'seeded with the item');
  assert(!('workPriorityId' in read('TICKET-2')), 'absent on an item without one');
  store.updateItem('TICKET-2', { workPriorityId: 'high' });
  assert(read('TICKET-2').workPriorityId === 'high', 'set');
  store.updateItem('TICKET-2', { workPriorityId: undefined });
  assert(read('TICKET-2').workPriorityId === undefined, 'cleared');
  store.destroy();
}

console.log('\n=== In a file ===');
{
  const team: TeamDocument = {
    members: [],
    settings: { ...EMPTY_TEAM_DOCUMENT.settings, priorities: custom },
  };
  const file = toDiagramFile('Priorities', [], [], [], doc, [], team);
  const loaded = parseDiagramFile(JSON.stringify(file));
  assert(
    ids(loaded.team?.settings.priorities ?? []) === ids(custom),
    'the team levels survive a save and a load',
  );
  assert(
    loaded.requirements.items.find((i) => i.id === 'TICKET-3')?.workPriorityId === 'critical',
    'and so does an item priority',
  );
  const plainFile = toDiagramFile('Plain', [], [], [], doc, [], EMPTY_TEAM_DOCUMENT);
  assert(
    parseDiagramFile(JSON.stringify(plainFile)).team?.settings.priorities === undefined,
    'a team on the defaults writes and reads no list',
  );
}

if (failures > 0) console.error(`\n${failures} assertion(s) failed`);
else console.log('\nAll work priority checks passed.');
