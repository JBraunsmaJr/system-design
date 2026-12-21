/**
 * Checks for sprint planning candidates (sprintCandidates.ts): what the
 * backlog offers a sprint, in what order, and why.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/sprintCandidates.verify.ts
 */
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import type { ProgramIncrement } from './programIncrements';
import {
  computeSprintCandidates,
  defaultPlanningSprint,
  planningSprints,
} from './sprintCandidates';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from './teamTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

// Three two-week sprints from January 5: s1 to Jan 18, s2 to Feb 1, s3 to Feb 15.
const pis: ProgramIncrement[] = [
  {
    id: 'pi-1',
    name: 'PI 1',
    startDate: '2026-01-05',
    sprints: [
      { id: 's1', name: 'Sprint 1', durationDays: 14 },
      { id: 's2', name: 'Sprint 2', durationDays: 14 },
      { id: 's3', name: 'Sprint 3', durationDays: 14 },
    ],
  },
];
const item = (id: string, typeId: string, extra: Partial<RequirementItem> = {}): RequirementItem =>
  ({ id, typeId, title: `Title of ${id}`, body: '', ...extra }) as RequirementItem;
const rel = (typeId: string, from: string, to: string) => ({
  id: `${typeId}:${from}:${to}`,
  typeId,
  fromItemId: from,
  toItemId: to,
});
const requirements = (
  items: RequirementItem[],
  relationships: ReturnType<typeof rel>[] = [],
): RequirementsDocument =>
  ({
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    items,
    relationships,
    nextSequence: {},
  }) as RequirementsDocument;
const candidates = (
  items: RequirementItem[],
  relationships: ReturnType<typeof rel>[] = [],
  sprintId = 's2',
  team: TeamDocument = EMPTY_TEAM_DOCUMENT,
) =>
  computeSprintCandidates({
    requirements: requirements(items, relationships),
    programIncrements: pis,
    team,
    sprintId,
  })!;
const order = (list: { item: RequirementItem }[]) => list.map((c) => c.item.id).join();

console.log('\n=== Which sprints can be planned ===');
{
  const sprints = planningSprints(pis, '2026-01-20');
  assert(
    sprints.map((s) => s.id).join() === 's2,s3' && sprints[0].piName === 'PI 1',
    'the sprint in progress and those to come; one that is over is not planned',
  );
  assert(
    defaultPlanningSprint(sprints, '2026-01-20')?.id === 's2' &&
      defaultPlanningSprint(planningSprints(pis, '2025-12-01'), '2025-12-01')?.id === 's1' &&
      defaultPlanningSprint([], '2026-01-20') === null,
    'planning starts on the sprint in progress, else the next one',
  );
  assert(
    computeSprintCandidates({
      requirements: requirements([]),
      programIncrements: pis,
      team: EMPTY_TEAM_DOCUMENT,
      sprintId: 'gone',
    }) === null,
    'a sprint that does not exist has no candidates',
  );
}

console.log('\n=== What is offered ===');
{
  const found = candidates([
    item('EPIC-1', 'epic'),
    item('T-1', 'ticket'),
    item('T-2', 'ticket', { sprintId: 's1' }),
    item('T-3', 'ticket', { status: 'done' }),
    item('T-4', 'ticket', { sprintId: 'deleted' }),
    item('REQ-1', 'requirement'),
  ]);
  assert(
    order(found.ready) === 'T-1,T-4' && found.waiting.length === 0,
    'open work that is in no sprint - or in one that no longer exists - and nothing else',
  );
  assert(found.sprint.name === 'Sprint 2' && found.room === null, 'for the sprint asked about');
}

console.log('\n=== In what order, and why ===');
{
  const found = candidates(
    [
      item('EPIC-1', 'epic', { workPriorityId: 'high' }),
      item('EPIC-2', 'epic'),
      item('PLAIN', 'ticket'),
      item('LOW', 'ticket', { workPriorityId: 'low' }),
      item('CRIT', 'ticket', { workPriorityId: 'critical' }),
      item('FROM-EPIC', 'ticket'),
      item('UNBLOCKS', 'ticket'),
      item('PLANNED', 'ticket', { sprintId: 's3' }),
      item('LATER', 'ticket'),
      item('MOVING', 'ticket'),
      item('STARTED', 'ticket', { status: 'in-progress', sprintId: 's1' }),
    ],
    [
      rel('parent-of', 'EPIC-1', 'FROM-EPIC'),
      rel('blocks', 'UNBLOCKS', 'PLANNED'),
      rel('blocks', 'UNBLOCKS', 'LATER'),
      rel('parent-of', 'EPIC-2', 'MOVING'),
      rel('parent-of', 'EPIC-2', 'STARTED'),
    ],
  );
  assert(
    order(found.ready) === 'CRIT,FROM-EPIC,UNBLOCKS,LOW,MOVING,PLAIN',
    `the most urgent first, then what unblocks most, then what carries on an epic (${order(found.ready)})`,
  );
  const reasons = (id: string) =>
    found.ready
      .find((c) => c.item.id === id)!
      .reasons.map((r) => r.label)
      .join();
  assert(
    reasons('CRIT') === 'Critical' && reasons('PLAIN') === '',
    'a priority is a reason; having none is not',
  );
  const inherited = found.ready.find((c) => c.item.id === 'FROM-EPIC')!.reasons[0];
  assert(
    inherited.label === 'High' && inherited.detail === 'Priority: High, from its epic EPIC-1',
    "work with no priority of its own takes its epic's, and says so",
  );
  const unblocks = found.ready.find((c) => c.item.id === 'UNBLOCKS')!.reasons[0];
  assert(
    unblocks.label === 'Unblocks 2' &&
      unblocks.detail === 'Unblocks PLANNED (planned for Sprint 3) and LATER',
    'what it unblocks is named, with where that is planned',
  );
  assert(
    reasons('MOVING') === 'Continues EPIC-2',
    'carrying on an epic that is under way is a reason',
  );
  assert(
    order(found.waiting) === 'LATER' &&
      found.waiting[0].waitingOn.map((b) => b.id).join() === 'UNBLOCKS',
    'work whose blocker is not planned waits, and says on what',
  );
}

console.log('\n=== What has to come first ===');
{
  const blocked = (blocker: Partial<RequirementItem>) =>
    candidates([item('A', 'ticket', blocker), item('B', 'ticket')], [rel('depends-on', 'B', 'A')]);
  assert(order(blocked({}).waiting) === 'B', 'a blocker in no sprint is waited on');
  assert(
    order(blocked({ sprintId: 's1' }).ready) === 'B',
    'one planned to finish before the sprint begins is not',
  );
  const same = blocked({ sprintId: 's2' });
  assert(
    order(same.ready) === 'B' && same.ready[0].reasons.map((r) => r.label).join() === 'After A',
    'one in the same sprint is an order to keep, not a reason to wait',
  );
  assert(order(blocked({ sprintId: 's3' }).waiting) === 'B', 'one planned for later is waited on');
  const done = blocked({ status: 'done' });
  assert(
    order(done.ready) === 'B' && done.ready[0].reasons[0].label === 'Unblocked',
    'work whose blockers are finished is ready, and says it has been unblocked',
  );
}

console.log('\n=== What is set aside ===');
{
  const found = candidates(
    [
      item('EPIC-1', 'epic', { scope: 'deprioritized' }),
      item('A', 'ticket'),
      item('B', 'ticket', { scope: 'kept' }),
      item('C', 'ticket'),
      item('D', 'ticket'),
    ],
    [rel('parent-of', 'EPIC-1', 'A'), rel('parent-of', 'EPIC-1', 'B'), rel('blocks', 'C', 'A')],
  );
  assert(
    order(found.ready) === 'B,C,D' && found.deprioritized === 1,
    `deprioritized work is not offered, and is counted; work kept in scope is (${order(found.ready)})`,
  );
  assert(
    found.ready.find((c) => c.item.id === 'C')!.reasons.length === 0,
    'unblocking something that is set aside is no reason',
  );
}

console.log('\n=== Room ===');
{
  const team: TeamDocument = {
    ...EMPTY_TEAM_DOCUMENT,
    members: [{ id: 'm-1', name: 'Ada', ptoSpans: [] }],
  } as TeamDocument;
  const found = candidates(
    [
      item('IN', 'ticket', { sprintId: 's2', points: 3 }),
      item('SMALL', 'ticket', { points: 1 }),
      item('HUGE', 'ticket', { points: 500 }),
    ],
    [],
    's2',
    team,
  );
  assert(
    found.room !== null && found.room > 0,
    `a team with capacity has room worked out (${found.room})`,
  );
  assert(
    !found.ready.find((c) => c.item.id === 'SMALL')!.overRoom &&
      found.ready.find((c) => c.item.id === 'HUGE')!.overRoom,
    'work bigger than the room left says so',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
