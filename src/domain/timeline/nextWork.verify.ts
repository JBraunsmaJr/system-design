/**
 * Checks for what to work on next (nextWork.ts): what a person who has
 * finished something mid-sprint is offered, in what order, and how room
 * decides what the backlog may add.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/nextWork.verify.ts
 */
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import { computeNextWork } from './nextWork';
import type { ProgramIncrement } from './programIncrements';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from './teamTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

// Two-week sprints from Monday January 5: s1 to Jan 18, s2 to Feb 1.
const pis: ProgramIncrement[] = [
  {
    id: 'pi-1',
    name: 'PI 1',
    startDate: '2026-01-05',
    sprints: [
      { id: 's1', name: 'Sprint 1', durationDays: 14 },
      { id: 's2', name: 'Sprint 2', durationDays: 14 },
    ],
  },
];
// Ten working days each at a point a day: 10 points each, 20 in a sprint.
const team: TeamDocument = {
  ...EMPTY_TEAM_DOCUMENT,
  members: [
    { id: 'ada', name: 'Ada', ptoSpans: [] },
    { id: 'bo', name: 'Bo', ptoSpans: [] },
  ],
  settings: { ...EMPTY_TEAM_DOCUMENT.settings, defaultPointsPerDay: 1, excludeUsHolidays: false },
} as TeamDocument;
const item = (id: string, extra: Partial<RequirementItem> = {}): RequirementItem =>
  ({ id, typeId: 'ticket', title: `Title of ${id}`, body: '', ...extra }) as RequirementItem;
const rel = (typeId: string, from: string, to: string) => ({
  id: `${typeId}:${from}:${to}`,
  typeId,
  fromItemId: from,
  toItemId: to,
});
const next = (
  items: RequirementItem[],
  options: {
    relationships?: ReturnType<typeof rel>[];
    memberId?: string;
    today?: string;
    team?: TeamDocument;
  } = {},
) =>
  computeNextWork({
    requirements: {
      itemTypes: BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      categories: [],
      items,
      relationships: options.relationships ?? [],
      nextSequence: {},
    } as RequirementsDocument,
    programIncrements: pis,
    team: options.team ?? team,
    today: options.today ?? '2026-01-08',
    memberId: options.memberId,
  })!;
const ids = (list: { item: RequirementItem }[]) => list.map((entry) => entry.item.id).join();

console.log('\n=== Which sprint ===');
{
  assert(
    next([]).sprint.id === 's1' && next([]).inProgress,
    'the sprint in progress is the one worked in',
  );
  const before = next([], { today: '2025-12-20' });
  assert(before.sprint.id === 's1' && !before.inProgress, 'before any has begun, the next one');
  assert(
    computeNextWork({
      requirements: { items: [], relationships: [] } as unknown as RequirementsDocument,
      programIncrements: pis,
      team,
      today: '2027-01-01',
    }) === null,
    'with every sprint over there is nothing to answer',
  );
}

console.log('\n=== In the sprint ===');
{
  const work = [
    item('PLAIN', { sprintId: 's1' }),
    item('URGENT', { sprintId: 's1', workPriorityId: 'critical' }),
    item('BOS', { sprintId: 's1', assigneeId: 'bo', workPriorityId: 'critical' }),
    item('ADAS', { sprintId: 's1', assigneeId: 'ada' }),
    item('GOING', { sprintId: 's1', assigneeId: 'ada', status: 'in-progress' }),
    item('REVIEW', { sprintId: 's1', assigneeId: 'bo', status: 'in-review' }),
    item('DONE', { sprintId: 's1', status: 'done' }),
    item('STUCK', { sprintId: 's1' }),
    item('ASIDE', { sprintId: 's1', scope: 'deprioritized' }),
    item('LATER', { sprintId: 's2' }),
  ];
  const relationships = [rel('blocks', 'GOING', 'STUCK')];
  const everyone = next(work, { relationships });
  assert(
    ids(everyone.ready) === 'URGENT,BOS,PLAIN,ADAS',
    `for anyone: all unstarted work with nothing in its way, best first (${ids(everyone.ready)})`,
  );
  assert(
    ids(everyone.blocked) === 'STUCK' &&
      everyone.blocked[0].openBlockers.map((b) => b.id).join() === 'GOING',
    'work waiting on something unfinished is listed apart, with what it waits on',
  );
  assert(
    everyone.underWay.map((i) => i.id).join() === 'GOING,REVIEW' && everyone.member === null,
    'and what is under way is counted',
  );

  const ada = next(work, { relationships, memberId: 'ada' });
  assert(
    ids(ada.ready) === 'ADAS,URGENT,PLAIN' && ada.ready[0].mine && !ada.ready[1].mine,
    `for one person: their own first, then what nobody has taken; never someone else's (${ids(ada.ready)})`,
  );
  assert(
    ada.underWay.map((i) => i.id).join() === 'GOING',
    'only their own work counts as under way',
  );
}

console.log('\n=== From the backlog, by room ===');
{
  // 20 points of capacity; 10 planned leaves room for 10.
  const work = [
    item('PLANNED', { sprintId: 's1', points: 10, assigneeId: 'bo', status: 'in-progress' }),
    item('FITS', { points: 3 }),
    item('BIG', { points: 13 }),
    item('URGENT', { points: 5, workPriorityId: 'critical' }),
    item('WAITS', { points: 1 }),
    item('BLOCKER', { points: 1, scope: 'deprioritized' }),
    item('OPEN-BLOCKER', { points: 8 }),
    item('BOS', { points: 1, assigneeId: 'bo' }),
  ];
  const relationships = [rel('depends-on', 'WAITS', 'OPEN-BLOCKER')];
  const everyone = next(work, { relationships });
  assert(everyone.room === 10, `the sprint's room is worked out (${everyone.room})`);
  assert(
    ids(everyone.pullIn) === 'URGENT,OPEN-BLOCKER,FITS,BOS',
    `what could start and fits, best first; not what is too big, waiting or set aside (${ids(everyone.pullIn)})`,
  );

  const ada = next(work, { relationships, memberId: 'ada' });
  assert(
    ada.member?.name === 'Ada' && ada.member.room === 10,
    `a person's own room is worked out (${ada.member?.room})`,
  );
  assert(!ids(ada.pullIn).includes('BOS'), "someone else's backlog work is not offered to them");

  // Bo has 10 of 10: no room, so nothing new for Bo - but Bo's own still is.
  const bo = next(work, { relationships, memberId: 'bo' });
  assert(
    bo.member!.room === 0 && ids(bo.pullIn) === 'BOS',
    `someone with no room is offered only what is already theirs (${ids(bo.pullIn)})`,
  );

  const full = next([...work, item('MORE', { sprintId: 's1', points: 10 })], { relationships });
  assert(
    full.room === 0 && full.pullIn.length === 0,
    'a full sprint is offered nothing from the backlog',
  );

  const unknown = next(work, { relationships, team: EMPTY_TEAM_DOCUMENT });
  assert(
    unknown.room === null && ids(unknown.pullIn).includes('BIG'),
    'with no capacity worked out, room holds nothing back',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
