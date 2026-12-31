/**
 * Checks for sorting and grouping work, and for choosing tickets by what
 * their merge requests need.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/itemSort.verify.ts
 */
import type { ProgramIncrement } from '../timeline/programIncrements';
import type { TeamDocument } from '../timeline/teamTypes';
import { mergeRequestNeed } from '../timeline/boardMergeRequests';
import { nextSort, type RequirementsSortBy, SORT_KEYS, sortItemsBy } from './itemSort';
import type { MergeRequestAnswer, MergeRequestStatus } from './mergeRequests';
import { itemMatchesFilter, normalizeFilter } from './requirementsFilter';
import { BUILT_IN_ITEM_TYPES } from './requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes';
import { DEFAULT_WORKFLOW } from './workflow';
import { groupWork } from './workGroups';
import { DEFAULT_WORK_PRIORITIES } from './workPriority';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

const item = (id: string, more: Partial<RequirementItem> = {}): RequirementItem => ({
  id,
  typeId: 'ticket',
  title: `Title ${id}`,
  body: '',
  ...more,
});
const url = (n: number) => `https://git.test/a/b/-/merge_requests/${n}`;
const linked = (...ns: number[]) => ({ links: ns.map((n) => ({ id: `l${n}`, url: url(n) })) });
const items = [
  item('AR-10', { points: 3, sprintId: 's2', assigneeId: 'b', status: 'done', ...linked(1) }),
  item('AR-9', { points: 8, sprintId: 's1', assigneeId: 'a', workPriorityId: 'low', ...linked(2) }),
  item('AR-2', { sprintId: 'gone', assigneeId: 'gone', workPriorityId: 'critical', ...linked(3) }),
  item('EPIC-1', { typeId: 'epic', title: 'an epic' }),
  item('AR-3', { points: 0, status: 'in-progress' }),
];
const doc = {
  items,
  itemTypes: BUILT_IN_ITEM_TYPES,
  relationshipTypes: [],
  relationships: [],
  categories: [],
} as unknown as RequirementsDocument;
const programIncrements = [
  {
    id: 'p1',
    name: 'PI 1',
    startDate: '2026-01-01',
    sprints: [{ id: 's1', name: 'Sprint 1', durationDays: 14 }],
  },
  {
    id: 'p2',
    name: 'PI 2',
    startDate: '2026-01-15',
    sprints: [{ id: 's2', name: 'Sprint 1', durationDays: 14 }],
  },
] as unknown as ProgramIncrement[];
const team = {
  members: [
    { id: 'b', name: 'ben' },
    { id: 'a', name: 'Ana' },
  ],
} as unknown as TeamDocument;
const status = (more: Partial<MergeRequestStatus> = {}): MergeRequestStatus => ({
  state: 'opened',
  draft: false,
  pipeline: 'passed',
  conflicts: false,
  mergeable: true,
  unresolvedThreads: 0,
  changesRequestedBy: [],
  approvalsLeft: null,
  ...more,
});
const answers = new Map<string, MergeRequestAnswer>(
  (
    [
      [1, status()],
      [2, status({ unresolvedThreads: 2 })],
      [3, status({ pipeline: 'failed' })],
      [4, status({ state: 'merged' })],
      [5, status({ pipeline: 'running' })],
    ] as const
  ).map(([n, said]) => [url(n), { url: url(n), status: said }]),
);
const mergeRequestNeedOf = (one: RequirementItem) =>
  one.typeId === 'ticket' && one.status !== 'done' ? mergeRequestNeed(one, answers) : null;
const context = {
  doc,
  workflow: DEFAULT_WORKFLOW,
  priorityLevels: DEFAULT_WORK_PRIORITIES,
  programIncrements,
  team,
  mergeRequestNeedOf,
};
const order = (by: RequirementsSortBy, isDescending = false) =>
  sortItemsBy(items, by, isDescending, context)
    .map((one) => one.id)
    .join();

console.log('=== Sorting ===');
assert(order('id') === 'AR-2,AR-3,AR-9,AR-10,EPIC-1', 'ids count: 9 is before 10');
assert(
  order('points') === 'AR-3,AR-10,AR-9,AR-2,EPIC-1' &&
    order('points', true) === 'AR-9,AR-10,AR-3,AR-2,EPIC-1',
  'what has none is last either way, and none is not 0',
);
assert(order('priority') === 'AR-2,AR-9,AR-10,EPIC-1,AR-3', 'the most urgent first');
assert(order('sprint') === 'AR-9,AR-10,AR-2,EPIC-1,AR-3', "in the plan's order, not by name");
assert(order('assignee') === 'AR-9,AR-10,AR-2,EPIC-1,AR-3', 'by name, whatever its case');
assert(order('status') === 'AR-9,AR-2,AR-3,AR-10,EPIC-1', "in the team's order");
assert(order('merge-requests') === 'AR-2,AR-9,AR-10,EPIC-1,AR-3', 'blocked before waiting');
assert(order('manual') === items.map((one) => one.id).join(), 'or as they are');
assert(
  SORT_KEYS.every((by) => sortItemsBy(items, by, true, context).length === items.length),
  'no order loses an item',
);
const once = nextSort({ by: 'manual', isDescending: false }, 'points');
const twice = nextSort(once, 'points');
assert(
  !once.isDescending && twice.isDescending && nextSort(twice, 'points').by === 'manual',
  'a heading sorts, turns it around, then puts it back',
);
assert(!nextSort(twice, 'title').isDescending, 'and another starts the usual way around');

console.log('\n=== Grouping ===');
const groups = (by: 'status' | 'sprint' | 'assignee', today = '2025-12-01') =>
  groupWork(by, items, { ...context, today })
    .map((group) => `${group.label}=${group.items.map((one) => one.id).join('+')}`)
    .join(' ');
assert(
  groups('sprint') ===
    'PI 1: Sprint 1=AR-9 PI 2: Sprint 1=AR-10 Backlog=AR-2+AR-3 Everything else=EPIC-1',
  'two sprints with one name say which PI, and one that is gone is the backlog',
);
assert(
  groups('sprint', '2026-01-14').startsWith('PI 1: Sprint 1 (current)=AR-9 PI 2: Sprint 1=AR-10 '),
  'on its last day a sprint is still the current one',
);
assert(
  groups('sprint', '2026-01-15') ===
    'PI 2: Sprint 1 (current)=AR-10 PI 1: Sprint 1=AR-9 Backlog=AR-2+AR-3 Everything else=EPIC-1',
  'the current sprint is first, and one that is over comes after what is ahead',
);
assert(
  groups('sprint', '2027-01-01').startsWith('PI 2: Sprint 1=AR-10 PI 1: Sprint 1=AR-9 Backlog'),
  'of the ones that are over, the latest is first',
);
assert(
  groups('assignee') === 'ben=AR-10 Ana=AR-9 Unassigned=AR-2+AR-3 Everything else=EPIC-1',
  'by who has it, and nobody',
);
assert(
  groups('status') === 'Backlog=AR-9+AR-2 In Progress=AR-3 Done=AR-10 Everything else=EPIC-1',
  'by status, without the ones nothing is in',
);

console.log('\n=== What merge requests need ===');
const need = (...ns: number[]) => mergeRequestNeed(item('X-1', linked(...ns)), answers);
assert(
  [need(1), need(2), need(3), need(4), need(5), need(), need(99)].join() ===
    'ready,waiting,blocked,merged,,none,',
  'as the badge has it, and nothing for one that is running or not known',
);
assert(need(1, 3) === 'blocked' && need(1, 2) === 'waiting', 'the worst of several');
const matching = (mergeRequests: string[], needOf?: typeof mergeRequestNeedOf) =>
  items
    .filter((one) =>
      itemMatchesFilter(one, normalizeFilter({ mergeRequests }), {
        doc,
        existingSprintIds: new Set(),
        mergeRequestNeedOf: needOf,
      }),
    )
    .map((one) => one.id)
    .join();
assert(
  matching(['blocked', 'waiting'], mergeRequestNeedOf) === 'AR-9,AR-2',
  'the filter shows either of two',
);
assert(matching(['ready'], mergeRequestNeedOf) === '', 'and not a closed one');
assert(matching(['none'], mergeRequestNeedOf) === 'AR-3', 'or the ones without any');
assert(
  normalizeFilter({ mergeRequests: ['nonsense'] }).mergeRequests === undefined,
  'one it does not know is dropped',
);

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
