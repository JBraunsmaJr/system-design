/**
 * Checks for feature health: where each epic stands and why. Run with:
 *
 *   npx tsx src/domain/timeline/featureHealth.verify.ts
 */
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import {
  computeFeatureHealth,
  countFeatureStatuses,
  type FeatureHealth,
  type FeatureHealthSources,
  unstartedWorkAtRisk,
  workingDaysLeft,
} from './featureHealth.ts';
import type { Milestone } from './milestones.ts';
import type { ProgramIncrement } from './programIncrements.ts';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from './teamTypes.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

// Three two-week sprints from Monday 2026-03-02: S1 to 03-15, S2 to 03-29,
// S3 to 04-12. "Today" is Wednesday 2026-03-25: S1 has ended, S2 has three
// working days left (Wed, Thu, Fri), S3 is to come.
const TODAY = '2026-03-25';
const pis: ProgramIncrement[] = [
  {
    id: 'pi',
    name: 'PI 1',
    startDate: '2026-03-02',
    sprints: [1, 2, 3].map((n) => ({ id: `s${n}`, name: `Sprint ${n}`, durationDays: 14 })),
  },
];
const team: TeamDocument = {
  members: [
    { id: 'ada', name: 'Ada', ptoSpans: [] },
    { id: 'ben', name: 'Ben', defaultPointsPerDay: 2, ptoSpans: [] },
    {
      id: 'cy',
      name: 'Cy',
      ptoSpans: [
        {
          id: 'p',
          startDate: '2026-03-26',
          endDate: '2026-03-27',
          startHalfDay: 'full',
          endHalfDay: 'full',
        },
      ],
    },
  ],
  settings: { ...EMPTY_TEAM_DOCUMENT.settings, excludeUsHolidays: false },
} as TeamDocument;

const item = (id: string, extra: Partial<RequirementItem> = {}): RequirementItem => ({
  id,
  typeId: id.startsWith('EPIC') ? 'epic' : 'ticket',
  title: id,
  body: '',
  ...extra,
});
const link = (typeId: string, from: string, to: string) => ({
  id: `${typeId}:${from}>${to}`,
  typeId,
  fromItemId: from,
  toItemId: to,
});
function sources(
  items: RequirementItem[],
  parents: [string, string][],
  extra: Partial<FeatureHealthSources> & { blocks?: [string, string][] } = {},
): FeatureHealthSources {
  const requirements: RequirementsDocument = {
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    items,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    relationships: [
      ...parents.map(([from, to]) => link('parent-of', from, to)),
      ...(extra.blocks ?? []).map(([from, to]) => link('blocks', from, to)),
    ],
    nextSequence: {},
  };
  return { requirements, programIncrements: pis, milestones: [], team, today: TODAY, ...extra };
}
const feature = (all: FeatureHealth[], id: string) => all.find((f) => f.epic.id === id)!;
const why = (f: FeatureHealth) => f.reasons.map((r) => r.text).join(' | ');

console.log('\n=== Which epics are features ===');
{
  const all = computeFeatureHealth(
    sources(
      [
        item('EPIC-1', { championIds: ['ada'] }),
        item('EPIC-2'),
        item('EPIC-3', { championIds: ['ben'] }),
        item('EPIC-4'),
        item('TICKET-1', { sprintId: 's3' }),
        item('TICKET-2', { sprintId: 's3', status: 'done', points: 3 }),
        item('TICKET-3', { status: 'in-progress', points: 5 }),
      ],
      [
        ['EPIC-1', 'EPIC-2'],
        ['EPIC-2', 'TICKET-1'],
        ['EPIC-1', 'EPIC-3'],
        ['EPIC-3', 'TICKET-2'],
        ['EPIC-3', 'TICKET-3'],
      ],
    ),
  );
  assert(
    all
      .map((f) => f.epic.id)
      .sort()
      .join() === 'EPIC-1,EPIC-3,EPIC-4',
    'a feature is a top-level epic, or one with champions of its own - not an epic merely beneath another',
  );
  const one = feature(all, 'EPIC-1');
  assert(
    one.total === 3 && one.done === 1 && one.inProgress === 1 && one.todo === 1,
    'it counts the work beneath it at every depth, and not the epics',
  );
  assert(one.points === 8 && one.donePoints === 3, 'with its points');
  assert(one.unscheduled === 1, 'and how much unfinished work is in no sprint');
  assert(
    one.status === 'on-track' && one.reasons.length === 0,
    'work that is merely unscheduled or yet to come is on track',
  );
  assert(
    one.champions?.championIds.join() === 'ada' &&
      feature(all, 'EPIC-3').champions?.championIds.join() === 'ben',
    'each with its own champions',
  );
  const four = feature(all, 'EPIC-4');
  assert(
    four.champions === null && four.status === 'no-work' && four.reasons.length === 0,
    'an epic nobody champions is listed, and having no champion is not a reason for anything',
  );
  assert(
    countFeatureStatuses(all)['on-track'] === 2 && countFeatureStatuses(all)['no-work'] === 1,
    'the statuses are counted for a summary',
  );
}

console.log('\n=== Off track ===');
{
  const all = computeFeatureHealth(
    sources(
      [
        item('EPIC-1'),
        item('EPIC-2'),
        item('EPIC-3'),
        item('TICKET-1', { sprintId: 's1', status: 'in-progress' }),
        item('TICKET-2', { sprintId: 's1', status: 'done' }),
        item('TICKET-3', { sprintId: 's3' }),
        item('TICKET-4', { sprintId: 's1', status: 'done' }),
      ],
      [
        ['EPIC-1', 'TICKET-1'],
        ['EPIC-1', 'TICKET-2'],
        ['EPIC-2', 'TICKET-3'],
        ['EPIC-3', 'TICKET-4'],
      ],
      {
        milestones: [
          {
            id: 'm1',
            type: 'release',
            name: 'Beta',
            scheduledAt: '2026-03-20',
            relatedItemIds: ['EPIC-2'],
          },
          {
            id: 'm2',
            type: 'release',
            name: 'Old',
            scheduledAt: '2026-03-10',
            relatedItemIds: ['EPIC-3'],
          },
        ] as Milestone[],
      },
    ),
  );
  const one = feature(all, 'EPIC-1');
  assert(
    one.status === 'off-track' &&
      /TICKET-1 was not finished in Sprint 1, which ended Mar 15/.test(why(one)),
    `work left unfinished in a sprint that has ended puts it off track (${why(one)})`,
  );
  const two = feature(all, 'EPIC-2');
  assert(
    two.status === 'off-track' && /Beta was due Mar 20 with 1 item unfinished/.test(why(two)),
    `and so does a marker whose date passed with work unfinished (${why(two)})`,
  );
  const three = feature(all, 'EPIC-3');
  assert(
    three.status === 'done' && three.reasons.length === 0,
    'a feature whose work is all done is done, whatever dates have passed',
  );
  assert(
    all[0].status === 'off-track' && all[all.length - 1].status === 'done',
    'the worst are listed first',
  );
}

console.log('\n=== At risk: unstarted work that no longer fits ===');
{
  assert(
    workingDaysLeft(TODAY, '2026-03-29', team) === 3,
    'Wednesday to Sunday is three working days',
  );
  assert(
    workingDaysLeft(TODAY, '2026-03-29', team, team.members[2]) === 1,
    "less someone's own time off",
  );
  assert(
    workingDaysLeft(TODAY, '2026-03-29', {
      ...team,
      settings: {
        ...team.settings,
        extraDaysOff: [{ id: 'x', name: 'Offsite', date: '2026-03-26', isHalfDay: true }],
      },
    }) === 2.5,
    "and the team's days off",
  );

  const s = sources(
    [
      item('EPIC-1'),
      item('EPIC-2'),
      // Ada: 1 pt a day, 3 days left. 2 + 2 unstarted does not fit.
      item('TICKET-1', { sprintId: 's2', assigneeId: 'ada', points: 2 }),
      item('TICKET-2', { sprintId: 's2', assigneeId: 'ada', points: 2 }),
      // Ben: 2 pts a day, 6 pts of room. 5 fits.
      item('TICKET-3', { sprintId: 's2', assigneeId: 'ben', points: 5 }),
      // Cy: one day left. 2 does not fit.
      item('TICKET-4', { sprintId: 's2', assigneeId: 'cy', points: 2 }),
      // Nobody: judged alone, at 1 pt a day.
      item('TICKET-5', { sprintId: 's2', points: 3 }),
      item('TICKET-6', { sprintId: 's2', points: 5 }),
      // Not "todo", no points, or not this sprint: not judged.
      item('TICKET-7', { sprintId: 's2', assigneeId: 'cy', points: 8, status: 'in-progress' }),
      item('TICKET-8', { sprintId: 's2', assigneeId: 'cy' }),
      item('TICKET-9', { sprintId: 's3', assigneeId: 'cy', points: 13 }),
    ],
    [
      ['EPIC-1', 'TICKET-1'],
      ['EPIC-2', 'TICKET-2'],
      ['EPIC-2', 'TICKET-3'],
      ['EPIC-2', 'TICKET-9'],
    ],
  );
  const risky = unstartedWorkAtRisk(s);
  assert(
    [...risky.keys()].sort().join() === 'TICKET-1,TICKET-2,TICKET-4,TICKET-6',
    `unstarted work is at risk when its assignee's unstarted points exceed the days left (${[...risky.keys()].sort().join()})`,
  );
  assert(
    /Ada has 4 pts of unstarted work and 3 working days left in Sprint 2/.test(
      risky.get('TICKET-1') ?? '',
    ),
    `saying whose, how much and how long (${risky.get('TICKET-1')})`,
  );
  assert(
    /TICKET-4 \(2 pts\) has not started, and Cy has 1 working day left/.test(
      risky.get('TICKET-4') ?? '',
    ),
    `time off counted (${risky.get('TICKET-4')})`,
  );
  assert(
    /is not assigned/.test(risky.get('TICKET-6') ?? '') && !risky.has('TICKET-5'),
    'work nobody has is judged an item at a time',
  );
  const all = computeFeatureHealth(s);
  const one = feature(all, 'EPIC-1');
  assert(
    one.status === 'at-risk' && one.reasons.length === 1 && one.reasons[0].kind === 'cannot-finish',
    "a feature is at risk for its own work, counted against all its assignee has - another feature's included",
  );
  assert(feature(all, 'EPIC-2').reasons.length === 1, 'and only for its own');
  assert(
    unstartedWorkAtRisk({ ...s, today: '2026-03-16' }).size === 0,
    'early in the sprint there is room for all of it',
  );
}

console.log('\n=== At risk: blocked, and late for a marker ===');
{
  const all = computeFeatureHealth(
    sources(
      [
        item('EPIC-1'),
        item('EPIC-2'),
        item('EPIC-3'),
        item('TICKET-1', { sprintId: 's3' }),
        item('TICKET-2'),
        item('TICKET-3', { sprintId: 's3' }),
        item('TICKET-4', { sprintId: 's1', status: 'done' }),
        item('TICKET-5', { sprintId: 's3' }),
        item('TICKET-6'),
        item('TICKET-7', { sprintId: 's2', status: 'in-progress' }),
      ],
      [
        ['EPIC-1', 'TICKET-1'],
        ['EPIC-2', 'TICKET-3'],
        ['EPIC-3', 'TICKET-5'],
        ['EPIC-3', 'TICKET-6'],
        ['EPIC-3', 'TICKET-7'],
      ],
      {
        blocks: [
          ['TICKET-2', 'TICKET-1'],
          ['TICKET-4', 'TICKET-3'],
        ],
        milestones: [
          {
            id: 'm1',
            type: 'release',
            name: 'GA',
            scheduledAt: '2026-04-01',
            relatedItemIds: ['EPIC-3'],
          },
          {
            id: 'm2',
            type: 'release',
            name: 'Later',
            scheduledAt: '2026-06-01',
            relatedItemIds: ['TICKET-5'],
          },
        ] as Milestone[],
      },
    ),
  );
  const one = feature(all, 'EPIC-1');
  assert(
    one.status === 'at-risk' &&
      /TICKET-1 is blocked by TICKET-2, which is not in a sprint/.test(why(one)),
    `work blocked by something unscheduled is at risk (${why(one)})`,
  );
  assert(feature(all, 'EPIC-2').status === 'on-track', 'a blocker that is done is no risk');
  const three = feature(all, 'EPIC-3');
  assert(
    three.status === 'at-risk' &&
      /TICKET-5 is scheduled to finish after GA \(Apr 1\)/.test(why(three)) &&
      /TICKET-6 is due for GA \(Apr 1\) and not in a sprint/.test(why(three)),
    `work scheduled past a marker it is due for, or not scheduled, is at risk (${why(three)})`,
  );
  assert(
    !/TICKET-7/.test(why(three)) && !/Later/.test(why(three)),
    'and work that will be finished in time is not mentioned',
  );
  assert(three.nextMarker?.name === 'GA', 'the next marker it is due for is known');
}

console.log('\n=== At risk: reserved capacity is not room for planned work ===');
{
  const reserving = (reservations: ProgramIncrement['reservations']): ProgramIncrement[] => [
    { ...pis[0], reservations },
  ];
  const items = [
    item('EPIC-1'),
    // Ben: 2 pts a day and 3 days left is 6 pts of room, with nothing reserved.
    item('TICKET-1', { sprintId: 's2', assigneeId: 'ben', points: 5 }),
    // Nobody: 3 pts of room at the team's pace.
    item('TICKET-2', { sprintId: 's2', points: 3 }),
  ];
  const parents: [string, string][] = [
    ['EPIC-1', 'TICKET-1'],
    ['EPIC-1', 'TICKET-2'],
  ];
  assert(unstartedWorkAtRisk(sources(items, parents)).size === 0, 'with nothing reserved, it fits');

  // A fifth of the sprint: Ben's room is 4.8 pts, the team's pace gives 2.4.
  const fifth = unstartedWorkAtRisk(
    sources(items, parents, {
      programIncrements: reserving([{ id: 'r', name: 'Bugs', unit: 'percentage', value: 20 }]),
    }),
  );
  assert(
    fifth.has('TICKET-1') && fifth.has('TICKET-2'),
    'with a fifth of the sprint reserved, the same work no longer does',
  );
  assert(
    /Ben has 3 working days left in Sprint 2 \(room for 4\.8 pts after reserved capacity\)/.test(
      fifth.get('TICKET-1') ?? '',
    ),
    `and the sentence says what room is left (${fifth.get('TICKET-1')})`,
  );

  // Points are shared out by capacity, as the capacity matrix does: of 38
  // pts gross (Ada 10, Ben 20, Cy 8), Ben carries 2.6 of the 5, rounded up
  // to 3 - 15% of his 20, leaving 5.1 pts of room in three days.
  const points = (value: number) =>
    unstartedWorkAtRisk(
      sources(
        [item('EPIC-1'), item('TICKET-1', { sprintId: 's2', assigneeId: 'ben', points: value })],
        [],
        {
          programIncrements: reserving([{ id: 'r', name: 'Support', unit: 'points', value: 5 }]),
        },
      ),
    );
  assert(
    points(5).size === 0 && points(6).has('TICKET-1'),
    "a reservation in points takes each person's share of it",
  );
  assert(
    unstartedWorkAtRisk(
      sources(items, parents, {
        programIncrements: reserving([
          { id: 'r', name: 'Hardening', unit: 'percentage', value: 50, sprintId: 's3' },
        ]),
      }),
    ).size === 0,
    "another sprint's reservation takes nothing from this one",
  );
}

console.log('\n=== A status stated by hand ===');
{
  const all = computeFeatureHealth(
    sources(
      [
        // Off track by the plan; said to be on track.
        item('EPIC-1', {
          featureStatus: 'on-track',
          featureStatusNote: ' Carried over on purpose ',
          featureStatusSetAt: '2026-03-24',
        }),
        item('TICKET-1', { sprintId: 's1' }),
        // On track by the plan; said to be at risk.
        item('EPIC-2', { featureStatus: 'at-risk' }),
        item('TICKET-2', { sprintId: 's3' }),
        // Finished: what was said before it finished no longer matters.
        item('EPIC-3', { featureStatus: 'off-track' }),
        item('TICKET-3', { sprintId: 's1', status: 'done' }),
        // Not a status: read as nothing stated.
        item('EPIC-4', { featureStatus: 'green' as never }),
        item('TICKET-4', { sprintId: 's3' }),
      ],
      [
        ['EPIC-1', 'TICKET-1'],
        ['EPIC-2', 'TICKET-2'],
        ['EPIC-3', 'TICKET-3'],
        ['EPIC-4', 'TICKET-4'],
      ],
    ),
  );
  const one = feature(all, 'EPIC-1');
  assert(
    one.status === 'on-track' && one.calculated === 'off-track' && one.reasons.length === 1,
    'the stated status is where the feature stands; what the plan works out to, and why, is kept beside it',
  );
  assert(
    one.stated?.note === 'Carried over on purpose' && one.stated.setAt === '2026-03-24',
    'with its note and the day it was said',
  );
  const two = feature(all, 'EPIC-2');
  assert(
    two.status === 'at-risk' && two.calculated === 'on-track' && two.stated?.note === '',
    'a champion can say a feature is worse off than the plan shows',
  );
  assert(
    feature(all, 'EPIC-3').status === 'done' && feature(all, 'EPIC-3').stated === null,
    'a finished feature is done, whatever was said before',
  );
  assert(
    feature(all, 'EPIC-4').stated === null && feature(all, 'EPIC-4').status === 'on-track',
    'anything that is not a status is ignored',
  );
  assert(
    all.map((f) => f.epic.id).join() === 'EPIC-2,EPIC-1,EPIC-4,EPIC-3',
    `features are ordered, and counted, by where they stand (${all.map((f) => f.epic.id).join()})`,
  );
  assert(
    countFeatureStatuses(all)['at-risk'] === 1 && countFeatureStatuses(all)['off-track'] === 0,
    'so the counts follow what was stated',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} check(s) failed`);
if (failures > 0) throw new Error(`${failures} check(s) failed`);
