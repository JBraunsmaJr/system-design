/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/cadenceAdoption.verify.ts
 */
import {
  itemPatchesForAdoption,
  planCadenceAdoption,
  sameCadence,
  type CadenceItemRefs,
} from './cadenceAdoption';
import type { Milestone } from './milestones';
import type { ProgramIncrement } from './programIncrements';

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

// The workspace: two-week sprints from Monday 4 January 2027.
//   w-1  Jan 04 - Jan 17      w-2  Jan 18 - Jan 31      w-3  Feb 01 - Feb 14
//   w-4  Feb 15 - Feb 28  (in a second increment)
const workspace = {
  increments: [
    increment('wpi-1', '2027-01-04', [
      ['w-1', 14],
      ['w-2', 14],
      ['w-3', 14],
    ]),
    increment('wpi-2', '2027-02-15', [['w-4', 14]]),
  ],
  milestones: [milestone('wm-1', 'Release 1', '2027-02-01')],
};

console.log('=== A document with no cadence of its own ===');
{
  const plan = planCadenceAdoption({ increments: [], milestones: [], items: [] }, workspace);
  assert(plan.trivial, 'adopting it changes nothing it names');
  assert(
    plan.sprints.length === 0 && plan.milestonesToAdd.length === 0 && plan.itemsToBacklog === 0,
    'and there is nothing to map, add or send to the backlog',
  );
}

console.log('=== A document whose cadence is already the workspace’s ===');
{
  const plan = planCadenceAdoption(
    {
      // An older copy: fewer sprints, other dates, the same ids.
      increments: [
        increment('wpi-1', '2026-12-01', [
          ['w-1', 7],
          ['w-2', 7],
        ]),
      ],
      milestones: [milestone('wm-1', 'Release one', '2027-01-15')],
      items: [{ id: 'TICKET-1', sprintId: 'w-2', targetMilestoneId: 'wm-1' }],
    },
    workspace,
  );
  assert(plan.trivial, 'the same ids are the same things, whatever the copy says of them');
  assert(
    plan.sprintIds.get('w-2') === 'w-2' && plan.itemsToBacklog === 0,
    'and its items stay where they are',
  );
}

console.log('=== A document with its own sprints ===');
{
  // d-1  Jan 11 - Jan 24: 7 days in w-1, 7 in w-2 - a tie, so the earlier.
  // d-2  Jan 25 - Feb 07: 7 days in w-2, 7 in w-3 - a tie, so the earlier.
  // d-3  Feb 08 - Feb 21: 7 in w-3, 7 in w-4 - a tie, so the earlier.
  // e-1  Feb 20 - Mar 05: 9 days in w-4.
  // e-2  Mar 06 - Mar 19: after everything the workspace has.
  const items: CadenceItemRefs[] = [
    { id: 'TICKET-1', sprintId: 'd-1' },
    { id: 'TICKET-2', sprintId: 'd-1' },
    { id: 'TICKET-3', sprintId: 'e-1' },
    { id: 'TICKET-4', sprintId: 'e-2' },
    { id: 'TICKET-5', sprintId: 'e-2' },
    { id: 'TICKET-6' },
    { id: 'TICKET-7', sprintId: 'not-a-sprint-of-this-document' },
    { id: 'OBJ-1', objectivePiId: 'dpi-1' },
    { id: 'OBJ-2', objectivePiId: 'dpi-2' },
    { id: 'OBJ-3', objectivePiId: 'dpi-3' },
    { id: 'EPIC-1', targetMilestoneId: 'dm-1' },
    { id: 'EPIC-2', targetMilestoneId: 'dm-2' },
  ];
  const document = {
    increments: [
      increment('dpi-1', '2027-01-11', [
        ['d-1', 14],
        ['d-2', 14],
        ['d-3', 14],
      ]),
      increment('dpi-2', '2027-02-20', [
        ['e-1', 14],
        ['e-2', 14],
      ]),
      increment('dpi-3', '2028-01-01', [['f-1', 14]]),
    ],
    milestones: [
      milestone('dm-1', ' release 1 ', '2027-02-01'),
      milestone('dm-2', 'Release 1', '2027-03-01'),
    ],
    items,
  };
  const plan = planCadenceAdoption(document, workspace);
  assert(!plan.trivial, 'adopting it changes what its items name, so it is not trivial');
  assert(
    plan.sprintIds.get('d-1') === 'w-1' &&
      plan.sprintIds.get('d-2') === 'w-2' &&
      plan.sprintIds.get('d-3') === 'w-3',
    'a sprint goes to the workspace sprint it shares the most days with; of two that tie, the earlier',
  );
  assert(plan.sprintIds.get('e-1') === 'w-4', 'across increments too');
  assert(
    plan.sprintIds.get('e-2') === null && plan.sprintIds.get('f-1') === null,
    'a sprint that shares no day with any has no match',
  );
  assert(plan.itemsToBacklog === 2, 'and its items are counted for the backlog');
  const first = plan.sprints[0];
  assert(
    first.label === 'DPI-1 · d-1' &&
      first.startDate === '2027-01-11' &&
      first.endDate === '2027-01-24' &&
      first.items === 2 &&
      first.to?.label === 'WPI-1 · w-1' &&
      first.to.startDate === '2027-01-04',
    'each sprint is described for the person deciding: its name, days, items, and where it goes',
  );
  assert(
    plan.sprints.map((s) => s.sprintId).join() === 'd-1,d-2,d-3,e-1,e-2,f-1',
    'in the document’s own order',
  );
  assert(
    plan.incrementIds.get('dpi-1') === 'wpi-1' && plan.incrementIds.get('dpi-2') === 'wpi-2',
    'a program increment goes where most of its sprints went',
  );
  assert(plan.incrementIds.get('dpi-3') === null, 'and nowhere when none of them went anywhere');
  assert(
    plan.milestoneIds.get('dm-1') === 'wm-1' && !plan.milestones[0].added,
    'a milestone the workspace has - the same name, however typed, on the same day - is that one',
  );
  assert(
    plan.milestoneIds.get('dm-2') === 'dm-2' &&
      plan.milestones[1].added &&
      plan.milestonesToAdd.map((m) => m.id).join() === 'dm-2',
    'one with the same name on another day is not, and is added to the workspace under its own id',
  );

  const patches = new Map(itemPatchesForAdoption(items, plan).map((p) => [p.id, p.patch]));
  assert(
    patches.get('TICKET-1')?.sprintId === 'w-1' && patches.get('TICKET-3')?.sprintId === 'w-4',
    'items in a matched sprint are moved to the workspace’s',
  );
  assert(
    patches.has('TICKET-4') &&
      'sprintId' in patches.get('TICKET-4')! &&
      patches.get('TICKET-4')!.sprintId === undefined,
    'items in an unmatched sprint have it cleared: the backlog',
  );
  assert(
    !patches.has('TICKET-6') && !patches.has('TICKET-7'),
    'an item in no sprint, or in one the plan does not know, is left alone',
  );
  assert(
    patches.get('OBJ-1')?.objectivePiId === 'wpi-1' &&
      patches.get('OBJ-2')?.objectivePiId === 'wpi-2' &&
      'objectivePiId' in patches.get('OBJ-3')! &&
      patches.get('OBJ-3')!.objectivePiId === undefined,
    'an objective follows its program increment, or loses it',
  );
  assert(
    patches.get('EPIC-1')?.targetMilestoneId === 'wm-1' && !patches.has('EPIC-2'),
    'an item follows its milestone; one whose milestone keeps its id is left alone',
  );
}

console.log('=== Whether two cadences say the same ===');
{
  const a = {
    increments: [
      {
        ...increment('pi-1', '2027-01-04', [['s-1', 14]]),
        goal: 'Ship',
        reservations: [
          { id: 'r-2', name: 'B', unit: 'points' as const, value: 1 },
          { id: 'r-1', name: 'A', unit: 'percentage' as const, value: 20, sprintId: '' },
        ],
      },
    ],
    milestones: [
      {
        ...milestone('m-1', 'Release', '2027-02-01'),
        relatedItemIds: ['TICKET-1'],
        createdAt: 'x',
      },
    ],
  };
  const b = {
    increments: [
      {
        id: 'pi-1',
        notes: '',
        goal: 'Ship',
        startDate: '2027-01-04',
        name: 'PI-1',
        reservations: [
          { id: 'r-1', name: 'A', unit: 'percentage' as const, value: 20 },
          { id: 'r-2', name: 'B', unit: 'points' as const, value: 1 },
        ],
        sprints: [{ durationDays: 14, name: 's-1', id: 's-1' }],
      },
    ],
    milestones: [milestone('m-1', 'Release', '2027-02-01')],
  };
  assert(
    sameCadence(a, b),
    'key order, reservation order, empty text and what a milestone is for do not make them differ',
  );
  assert(
    !sameCadence(a, {
      ...b,
      increments: [{ ...b.increments[0], sprints: [{ id: 's-1', name: 's-1', durationDays: 7 }] }],
    }),
    'a sprint of another length does',
  );
  assert(
    !sameCadence(a, { ...b, milestones: [milestone('m-1', 'Release', '2027-02-02')] }),
    'and so does a milestone on another day',
  );
}

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll cadence adoption checks passed.');
