/**
 * Verification for plan segments: what a demo shows of the plan
 * (planViews.ts) and the beats it becomes (demoBeats.ts).
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/planViews.verify.ts
 */
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import type { Milestone } from '../timeline/milestones';
import type { ProgramIncrement } from '../timeline/programIncrements';
import { EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes';
import { type DemoBeat, planBeatBefore, planDemoBeats, releaseStops } from './demoBeats';
import {
  newReleaseSegment,
  newSegment,
  releaseNextChoice,
  releaseNextFrom,
  releaseNextOptions,
  withReleaseNext,
} from './demoEditing';
import { type Demo, parseDemo, type PlanSegment } from './demoTypes';
import {
  featurePages,
  MAX_FEATURE_ROWS,
  MAX_FLAGGED_ITEMS,
  MAX_GANTT_ITEM_ROWS,
  MAX_GANTT_ROWS,
  MAX_RELEASE_EPICS,
  MAX_RELEASE_PAGE,
  MAX_RETRO_LINES,
  MAX_RETRO_PAGE,
  type PlanFeatures,
  type PlanGantt,
  type PlanPiSummary,
  type PlanRelease,
  type PlanRetro,
  type PlanSources,
  type PlanSprintSummary,
  planSegmentTitle,
  releaseEpicPages,
  type ReleaseNext,
  releaseOverviewPages,
  resolvePlanView,
  retroListPages,
} from './planViews';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// Two PIs of two two-week sprints, back to back: 56 days from January 5.
const pis: ProgramIncrement[] = [
  {
    id: 'pi-1',
    name: 'PI 1',
    startDate: '2026-01-05',
    goal: 'Ship sign-in',
    sprints: [
      { id: 's1', name: 'Sprint 1', durationDays: 14, goal: 'Tokens' },
      { id: 's2', name: 'Sprint 2', durationDays: 14 },
    ],
  },
  {
    id: 'pi-2',
    name: 'PI 2',
    startDate: '2026-02-02',
    sprints: [
      { id: 's3', name: 'Sprint 3', durationDays: 14 },
      { id: 's4', name: 'Sprint 4', durationDays: 14 },
    ],
  },
];
const item = (id: string, typeId: string, extra: Partial<RequirementItem> = {}): RequirementItem =>
  ({ id, typeId, title: `Title of ${id}`, body: '', ...extra }) as RequirementItem;
const items: RequirementItem[] = [
  item('EPIC-1', 'epic'),
  item('EPIC-2', 'epic'),
  item('TICKET-1', 'ticket', { sprintId: 's1', status: 'done', points: 3 }),
  item('TICKET-2', 'ticket', { sprintId: 's2', status: 'in-progress', points: 5 }),
  item('TICKET-3', 'ticket', { sprintId: 's3', points: 2 }),
  item('TICKET-4', 'ticket'),
  item('OBJ-1', 'objective', { objectivePiId: 'pi-1', businessValue: 8 }),
  item('OBJ-2', 'objective', {
    objectivePiId: 'pi-1',
    objectiveCommitment: 'stretch',
    businessValue: 3,
  }),
  item('REQ-1', 'requirement'),
];
const parent = (from: string, to: string) => ({
  id: `${from}-${to}`,
  typeId: 'parent-of',
  fromItemId: from,
  toItemId: to,
});
const requirements = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  categories: [],
  items,
  relationships: [
    parent('EPIC-1', 'TICKET-1'),
    parent('EPIC-1', 'TICKET-2'),
    parent('EPIC-2', 'TICKET-3'),
    parent('EPIC-2', 'TICKET-4'),
  ],
  nextSequence: {},
} as RequirementsDocument;
const milestones = [
  { id: 'm1', type: 'release', name: 'Kickoff', scheduledAt: '2026-01-05' },
  { id: 'm2', type: 'release', name: 'General availability', scheduledAt: '2026-03-01' },
  {
    id: 'm3',
    type: 'release',
    name: 'Later',
    scheduledAt: '2026-03-29',
    relatedItemIds: ['EPIC-1'],
  },
] as Milestone[];
const sources: PlanSources = {
  requirements,
  programIncrements: pis,
  milestones,
  team: EMPTY_TEAM_DOCUMENT,
  today: '2026-01-20',
};
const plan = (extra: Partial<PlanSegment> = {}): PlanSegment => ({
  id: 'seg',
  kind: 'plan',
  title: '',
  view: 'gantt',
  ...extra,
});
const gantt = (extra: Partial<PlanSegment> = {}, from = sources) =>
  resolvePlanView(plan(extra), from) as PlanGantt;

console.log('\n=== The whole plan ===');
{
  const chart = gantt();
  assert(chart.view === 'gantt' && chart.heading === 'Whole plan', 'a chart of the whole plan');
  assert(
    chart.startDate === '2026-01-05' && chart.endDate === '2026-03-29',
    'runs from the first sprint to the last marker, past the last sprint',
  );
  assert(
    chart.sprints.map((s) => s.id).join() === 's1,s2,s3,s4' &&
      chart.sprints.every((s) => near(s.width, 1 / 6)) &&
      near(chart.sprints[2].start, 1 / 3),
    'its sprints share the width by their length',
  );
  assert(
    chart.sprints.map((s) => s.shortName).join() === '1,2,3,4',
    'and have a short name without the word they share',
  );
  assert(
    chart.pis.map((p) => p.name).join() === 'PI 1,PI 2' &&
      near(chart.pis[1].start, 1 / 3) &&
      near(chart.pis[1].width, 1 / 3),
    'each PI spans its sprints',
  );
  assert(
    chart.rowNoun === 'epic' && chart.rows.map((r) => r.id).join() === 'EPIC-1,EPIC-2',
    'the rows are the epics',
  );
  const [one, two] = chart.rows;
  assert(
    near(one.start, 0) && near(one.width, 1 / 3) && one.done === 1 && one.total === 2,
    'an epic spans the sprints its work is in, and says how much is done',
  );
  assert(!one.openEnded && two.openEnded, 'one with unscheduled work has no known end');
  assert(
    chart.markers.map((m) => m.id).join() === 'm1,m2,m3',
    'every marker is on it: a release after the last sprint is still a release',
  );
  assert(
    chart.markers[0].side === 'right' && chart.markers[2].side === 'left',
    'a marker at the far end is named on its left, so the name stays on the chart',
  );
  assert(
    chart.markers.every((m) => m.at > 0 && m.at < 1),
    'markers on the first and last day are within the chart',
  );
  assert(near(chart.today ?? -1, 15.5 / 84), 'today is drawn where it falls');
  assert(
    gantt({}, { ...sources, today: '2027-06-01' }).today === undefined,
    'or not at all, outside the chart',
  );
  assert(
    gantt({}, { ...sources, today: undefined }).today === undefined,
    'or when it is not given',
  );
}

console.log('\n=== One PI, one epic ===');
{
  const chart = gantt({ piId: 'pi-2' });
  assert(
    chart.heading === 'PI 2' && chart.sprints.map((s) => s.id).join() === 's3,s4',
    'a PI is charted over its own sprints',
  );
  assert(chart.rows.map((r) => r.id).join() === 'EPIC-2', 'with the epics that have work in them');
  assert(chart.markers.map((m) => m.id).join() === 'm2', 'and the markers within them');
  const clipped = gantt({ piId: 'pi-1' }).rows[0];
  assert(near(clipped.start, 0) && near(clipped.width, 1), 'an epic is cut to the time shown');

  const epic = gantt({ epicId: 'EPIC-1' });
  assert(
    epic.heading === 'EPIC-1 Title of EPIC-1' && epic.rowNoun === 'item',
    'an epic is charted as its work',
  );
  assert(
    epic.sprints.map((s) => s.id).join() === 's1,s2' &&
      epic.rows.map((r) => `${r.id}:${r.done}`).join() === 'TICKET-1:1,TICKET-2:0',
    'over the sprints that work is in',
  );
  assert(gantt({ epicId: 'EPIC-2' }).unscheduled === 1, 'work in no sprint is counted');
}

console.log('\n=== Markers decide the time shown ===');
{
  const only = gantt({}, { ...sources, programIncrements: [] });
  assert(
    only.view === 'gantt' && only.sprints.length === 0 && only.markers.length === 3,
    'a plan of nothing but markers is charted',
  );
  assert(
    only.startDate === '2025-12-29' && only.endDate === '2026-04-05',
    'with a week either side of them',
  );
  const pi = gantt({ piId: 'pi-1' });
  assert(
    pi.endDate === '2026-02-01' && pi.markers.map((m) => m.id).join() === 'm1',
    'a PI keeps to its own dates and the markers within them',
  );
  const epic = gantt({ epicId: 'EPIC-1' });
  assert(
    epic.endDate === '2026-03-29' && epic.markers.map((m) => m.id).join() === 'm1,m2,m3',
    'an epic reaches to the markers tied to it',
  );
  assert(
    gantt({ epicId: 'EPIC-2' }).endDate === '2026-02-15',
    'and no further than its work otherwise',
  );
}

console.log('\n=== Which rows ===');
{
  // TICKET-9 is under no epic.
  const withLoose: PlanSources = {
    ...sources,
    requirements: {
      ...requirements,
      items: [...items, item('TICKET-9', 'ticket', { sprintId: 's2', status: 'done' })],
    },
  };
  const mixed = gantt({}, withLoose);
  assert(
    mixed.rows.map((r) => `${r.id}:${r.kind}`).join() === 'EPIC-1:epic,TICKET-9:item,EPIC-2:epic',
    'work under no epic has a row of its own beside the epics',
  );
  assert(mixed.rowNoun === 'row', 'and the rows are then not all epics');
  assert(gantt().rowNoun === 'epic', 'as they are when every item is under one');

  const byItem = gantt({ rows: 'items' }, withLoose);
  assert(
    byItem.rowNoun === 'item' &&
      byItem.rows.map((r) => r.id).join() === 'TICKET-1,TICKET-2,TICKET-9,TICKET-3',
    'asked for work items, every scheduled one has a row and no epic does',
  );
  assert(
    gantt({ rows: 'items', piId: 'pi-2' }, withLoose)
      .rows.map((r) => r.id)
      .join() === 'TICKET-3',
    'within a PI, the ones in its sprints',
  );
  const read = parseDemo({
    id: 'd',
    segments: [
      { id: 'a', kind: 'plan', view: 'gantt', rows: 'items' },
      { id: 'b', kind: 'plan', view: 'gantt', rows: 'items', epicId: 'EPIC-1' },
      { id: 'c', kind: 'plan', view: 'pi', rows: 'items' },
    ],
  })!.segments as PlanSegment[];
  assert(
    read.map((s) => s.rows ?? '-').join() === 'items,-,-',
    'the choice is kept only where it means something',
  );
}

console.log('\n=== Bounds ===');
{
  const many: RequirementItem[] = Array.from({ length: 14 }, (_, i) =>
    item(`TICKET-${i + 10}`, 'ticket', { sprintId: i % 2 ? 's1' : 's2' }),
  );
  const chart = gantt(
    {},
    { ...sources, requirements: { ...requirements, items: many, relationships: [] } },
  );
  assert(chart.rowNoun === 'item', 'a plan with no epics charts the work itself');
  assert(
    chart.rows.length === 14 && chart.hiddenRows === 0 && MAX_GANTT_ITEM_ROWS >= 14,
    'which may be more rows than epics are given',
  );
  const epicsOnly = Array.from({ length: 14 }, (_, i) => [
    item(`EPIC-${i + 10}`, 'epic'),
    item(`TICKET-${i + 50}`, 'ticket', { sprintId: 's1' }),
  ]).flat();
  const crowded = gantt(
    {},
    {
      ...sources,
      requirements: {
        ...requirements,
        items: epicsOnly,
        relationships: Array.from({ length: 14 }, (_, i) =>
          parent(`EPIC-${i + 10}`, `TICKET-${i + 50}`),
        ),
      },
    },
  );
  assert(
    crowded.rows.length === MAX_GANTT_ROWS && crowded.hiddenRows === 14 - MAX_GANTT_ROWS,
    'only as many rows as can be read, the rest counted',
  );
  assert(
    chart.rows.every((r, i) => i === 0 || chart.rows[i - 1].start <= r.start),
    'earliest first',
  );
}

console.log('\n=== Nothing to show ===');
{
  const none = (segment: PlanSegment, from = sources) => {
    const view = resolvePlanView(segment, from);
    return view.view === null ? `${view.missing}:${view.message}` : 'shown';
  };
  assert(
    none(plan(), { ...sources, programIncrements: [], milestones: [] }) ===
      'false:The plan has no sprints yet',
    'an empty plan is not a broken reference',
  );
  assert(
    none(plan({ piId: 'gone' })) === 'true:This program increment no longer exists',
    'a deleted PI is',
  );
  assert(
    none(plan({ epicId: 'gone' })) === 'true:This epic no longer exists',
    'and a deleted epic',
  );
  assert(
    none(plan({ epicId: 'EPIC-2' }), {
      ...sources,
      requirements: { ...requirements, items: items.filter((i) => i.id !== 'TICKET-3') },
    }) === 'false:Nothing under this epic is in a sprint yet',
    'an epic with nothing scheduled says so',
  );
  assert(
    none(plan({ view: 'pi' })) === 'false:No program increment chosen yet',
    'a summary with no PI',
  );
  assert(
    none(plan({ view: 'sprint', sprintId: 'gone' })) === 'true:This sprint no longer exists',
    'and one of a deleted sprint',
  );
}

console.log('\n=== Summaries ===');
{
  const pi = resolvePlanView(plan({ view: 'pi', piId: 'pi-1' }), sources) as PlanPiSummary;
  assert(
    pi.view === 'pi' && pi.heading === 'PI 1' && pi.goal === 'Ship sign-in',
    'a PI summary: name and goal',
  );
  assert(pi.dates === 'Jan 5 – Feb 1, 2026', 'its dates');
  assert(
    pi.objectives.map((o) => `${o.id}:${o.note}`).join() ===
      'OBJ-1:Committed · value 8,OBJ-2:Stretch · value 3',
    'its objectives, committed first, with their business value',
  );
  assert(/^Planned 8/.test(pi.objectivesTotal), 'what they add up to');
  assert(
    pi.sprints.map((s) => `${s.name}:${s.planned}:${s.done}`).join() ===
      'Sprint 1:3:3,Sprint 2:5:0',
    'each sprint: points planned and points done',
  );
  assert(
    pi.markers.map((m) => `${m.name}:${m.date}`).join() === 'Kickoff:Jan 5',
    'and its markers',
  );

  const sprint = (today?: string) =>
    resolvePlanView(plan({ view: 'sprint', sprintId: 's2' }), {
      ...sources,
      today,
    }) as PlanSprintSummary;
  const s = sprint('2026-01-20');
  assert(
    s.heading === 'Sprint 2' && s.piName === 'PI 1' && s.total === 1 && s.doneCount === 0,
    'a sprint summary: what was planned and how much is done',
  );
  assert(
    s.remaining.map((l) => `${l.id}:${l.note}`).join() === 'TICKET-2:In Progress · 5 pts' &&
      s.done.length === 0,
    'what is not done, with how far along it is',
  );
  assert(!s.over && sprint('2026-02-02').over, 'after its last day, what is left carries over');
  assert(!sprint(undefined).over, 'which is not claimed without knowing the date');
}

console.log('\n=== Beats ===');
{
  const demo = (segment: PlanSegment): Demo => ({
    id: 'd',
    title: 'Demo',
    createdAt: '2026-01-01T00:00:00.000Z',
    segments: [segment],
  });
  const beats = (segment: PlanSegment, from: PlanSources | undefined = sources) =>
    planDemoBeats(demo(segment), { scenarios: [], media: {}, plan: from });

  const one = beats(plan({ narration: ' Where we are ' }));
  assert(
    one.length === 1 && one[0].kind === 'plan' && one[0].focus === null,
    'a chart is one beat',
  );
  assert(
    one[0].title === 'Whole plan' && one[0].narration === 'Where we are',
    'named for what it shows, with the segment narration',
  );
  assert(beats(plan({ title: 'Roadmap' }))[0].title === 'Roadmap', 'or by its own title');

  const bySprint = beats(plan({ piId: 'pi-1', stepping: 'sprint' }));
  assert(
    bySprint.map((b) => b.key).join() === 'seg,seg:sprint:s1,seg:sprint:s2',
    'stepping through sprints: the whole chart, then a beat for each',
  );
  assert(
    bySprint[1].kind === 'plan' &&
      bySprint[1].focus?.id === 's1' &&
      bySprint[1].title === 'Sprint 1' &&
      bySprint[1].narration === 'Tokens',
    'each picks its sprint out and says its goal',
  );
  const whole = beats(plan({ stepping: 'sprint' }));
  assert(
    whole.map((b) => b.key).join() === 'seg,seg:sprint:s1,seg:sprint:s2,seg:sprint:s3',
    'a sprint with nothing in it has no beat',
  );
  const rowsOf = (b: (typeof whole)[number]) =>
    b.kind === 'plan' && b.plan.view === 'gantt' ? b.plan.rows.map((r) => r.id).join() : '';
  assert(
    rowsOf(whole[0]) === 'EPIC-1,EPIC-2' &&
      rowsOf(whole[1]) === 'EPIC-1' &&
      rowsOf(whole[3]) === 'EPIC-2',
    'a sprint beat shows only the rows with work in that sprint',
  );
  assert(
    whole[3].kind === 'plan' &&
      whole[3].plan.view === 'gantt' &&
      whole[3].plan.sprints.length === 4 &&
      whole[3].plan.startDate === '2026-01-05',
    'on the same time axis as the whole chart',
  );
  {
    // Twenty tickets, eighteen of them in one sprint: more than a chart draws.
    const crowd = Array.from({ length: 20 }, (_, i) =>
      item(`TICKET-${i + 10}`, 'ticket', { sprintId: i < 2 ? 's1' : 's2' }),
    );
    const crowded = beats(plan({ stepping: 'sprint', rows: 'items' }), {
      ...sources,
      requirements: { ...requirements, items: crowd, relationships: [] },
    });
    const first = crowded[1];
    const second = crowded[2];
    assert(
      rowsOf(first) === 'TICKET-10,TICKET-11' &&
        first.kind === 'plan' &&
        first.plan.view === 'gantt' &&
        first.plan.hiddenRows === 0,
      'a sprint beat is not crowded out by the rest of the plan',
    );
    assert(
      second.kind === 'plan' &&
        second.plan.view === 'gantt' &&
        second.plan.rows[0].id === 'TICKET-12' &&
        second.plan.rows.length === 16 &&
        second.plan.hiddenRows === 2,
      'and counts only what is left of its own sprint',
    );
  }
  const byRow = beats(plan({ stepping: 'row' }));
  assert(
    byRow.map((b) => b.title).join() ===
      'Whole plan,EPIC-1 Title of EPIC-1,EPIC-2 Title of EPIC-2' &&
      byRow[1].narration === '1 of 2 done',
    'stepping through rows: a beat for each epic, saying how far along it is',
  );
  assert(
    beats(plan({ view: 'pi', piId: 'pi-1', stepping: 'sprint' })).length === 1,
    'a summary is always one beat',
  );

  const gone = beats(plan({ piId: 'gone' }));
  assert(
    gone.length === 1 && gone[0].kind === 'placeholder' && gone[0].missing,
    'a segment that points at nothing is a placeholder that says so',
  );
  const without = planDemoBeats(demo(plan()), { scenarios: [], media: {} });
  assert(
    without[0].kind === 'placeholder' && !without[0].missing,
    'as is one shown where there is no plan',
  );

  // The plan is looked up when the beats are worked out: nothing is kept.
  const later: PlanSources = {
    ...sources,
    requirements: {
      ...requirements,
      items: items.map((i) => (i.id === 'TICKET-2' ? { ...i, status: 'done' } : i)),
    },
  };
  const before = beats(plan())[0];
  const after = beats(plan(), later)[0];
  assert(
    before.kind === 'plan' &&
      after.kind === 'plan' &&
      before.plan.view === 'gantt' &&
      after.plan.view === 'gantt' &&
      before.plan.rows[0].done === 1 &&
      after.plan.rows[0].done === 2,
    'the same segment shows the plan as it stands now',
  );
}

console.log('\n=== The segment ===');
{
  const made = newSegment('plan', { id: 'p', stateId: 'x' });
  assert(
    JSON.stringify(made) === JSON.stringify({ id: 'p', kind: 'plan', title: '', view: 'gantt' }),
    'a new plan segment charts the whole plan',
  );
  const read = (segment: Record<string, unknown>) =>
    parseDemo({ id: 'd', segments: [{ id: 's', kind: 'plan', ...segment }] })?.segments[0];
  assert(
    JSON.stringify(read({ view: 'gantt', piId: 'pi-1', stepping: 'sprint', narration: 'n' })) ===
      JSON.stringify({
        id: 's',
        title: '',
        kind: 'plan',
        view: 'gantt',
        piId: 'pi-1',
        stepping: 'sprint',
        narration: 'n',
      }),
    'read back from a file as it was written',
  );
  const odd = read({
    view: 'burndown',
    stepping: 'everything',
    sprintId: 's1',
    epicId: 7,
  }) as PlanSegment;
  assert(
    odd.view === 'gantt' &&
      odd.stepping === undefined &&
      odd.sprintId === undefined &&
      odd.epicId === undefined,
    'what this build does not understand falls back to a plain chart',
  );
  const summary = read({
    view: 'sprint',
    sprintId: 's1',
    stepping: 'row',
    epicId: 'EPIC-1',
  }) as PlanSegment;
  assert(
    summary.sprintId === 's1' && summary.stepping === undefined && summary.epicId === undefined,
    'a summary keeps only what a summary uses',
  );
  assert(planSegmentTitle(plan({ piId: 'pi-1' }), sources) === 'PI 1 plan', 'named: a PI chart');
  assert(
    planSegmentTitle(plan({ epicId: 'EPIC-1' }), sources) === 'EPIC-1 schedule',
    'an epic chart',
  );
  assert(
    planSegmentTitle(plan({ view: 'sprint', sprintId: 's3' }), sources) === 'Sprint 3 summary',
    'a sprint summary',
  );
  assert(
    planSegmentTitle(plan({ view: 'pi', piId: 'gone' }), sources) === 'PI summary',
    'and one whose PI is gone',
  );
}

console.log('\n=== Feature status ===');
{
  // On 2026-01-20 Sprint 1 has ended and Sprint 2 is under way.
  const team = {
    ...EMPTY_TEAM_DOCUMENT,
    members: [
      { id: 'ada', name: 'Ada', ptoSpans: [] },
      { id: 'ben', name: 'Ben', ptoSpans: [] },
      { id: 'cy', name: 'Cy', ptoSpans: [] },
    ],
  };
  const from: PlanSources = {
    ...sources,
    team,
    requirements: {
      ...requirements,
      items: [
        // Its ticket was left over from Sprint 1.
        item('EPIC-1', 'epic', { championIds: ['ada', 'ben'] }),
        // On track by the plan; its champion says otherwise.
        item('EPIC-2', 'epic', {
          championIds: ['ben'],
          featureStatus: 'at-risk',
          featureStatusNote: 'Waiting on the vendor',
        }),
        item('EPIC-3', 'epic'),
        item('TICKET-1', 'ticket', { sprintId: 's1' }),
        item('TICKET-2', 'ticket', { sprintId: 's1', status: 'done' }),
        item('TICKET-3', 'ticket', { sprintId: 's3' }),
        item('TICKET-4', 'ticket', { sprintId: 's3', status: 'done' }),
      ],
      relationships: [
        parent('EPIC-1', 'TICKET-1'),
        parent('EPIC-1', 'TICKET-2'),
        parent('EPIC-2', 'TICKET-3'),
        parent('EPIC-3', 'TICKET-4'),
      ],
    },
  };
  const features = (extra: Partial<PlanSegment> = {}, of = from) =>
    resolvePlanView(plan({ view: 'features', ...extra }), of) as PlanFeatures;

  const all = features();
  assert(
    all.view === 'features' && all.rows.map((r) => r.id).join() === 'EPIC-1,EPIC-2,EPIC-3',
    'every feature is listed, the worst first',
  );
  assert(all.heading === 'Feature status' && all.detail === 'As of Jan 20', 'as of the day');
  assert(
    all.counts.map((c) => `${c.count} ${c.label}`).join(', ') ===
      '1 off track, 1 at risk, 0 on track, 1 done',
    `with how many are at each status (${all.counts.map((c) => `${c.count} ${c.label}`).join(', ')})`,
  );
  const [one, two, three] = all.rows;
  assert(
    one.statusLabel === 'Off track' &&
      one.champions.join() === 'Ada,Ben' &&
      one.done === 1 &&
      one.total === 2 &&
      one.why === '1 item: Left over from Sprint 1' &&
      one.marker === 'Later · Mar 29',
    `a feature has its status, champions, progress, the marker it is due for and a line saying why (${one.why})`,
  );
  assert(
    two.status === 'at-risk' &&
      two.stated &&
      two.why === 'Waiting on the vendor' &&
      two.calculated === 'The plan works out to on track',
    "a stated status is shown with its champion's note, and what the plan works out to",
  );
  assert(three.champions.length === 0 && three.status === 'done', 'champions are optional');
  assert(
    one.isFlagged &&
      one.flagged.map((f) => `${f.id}: ${f.label} (${f.severity})`).join() ===
        'TICKET-1: Left over from Sprint 1 (off-track)' &&
      one.flagged[0].title === 'Title of TICKET-1' &&
      one.flagged[0].facts.join() === 'Backlog,Unassigned,Sprint 1' &&
      two.isFlagged &&
      two.flagged.length === 0 &&
      !three.isFlagged,
    `a feature at risk or off track is flagged, with the work the plan flags beneath it (${one.flagged.map((f) => f.label).join()})`,
  );

  const bens = features({ championId: 'ben' });
  assert(
    bens.rows.map((r) => r.id).join() === 'EPIC-1,EPIC-2' &&
      bens.heading === 'Features championed by Ben' &&
      bens.counts.find((c) => c.status === 'done')?.count === 0,
    "one champion's features, counted alone",
  );
  const none = resolvePlanView(plan({ view: 'features', championId: 'cy' }), from);
  assert(
    none.view === null && !none.missing && none.message === 'Cy champions no feature yet',
    'someone who champions nothing has nothing to show yet',
  );
  const gone = resolvePlanView(plan({ view: 'features', championId: 'dee' }), from);
  assert(gone.view === null && gone.missing, 'and someone no longer on the team is a broken link');
  const empty = resolvePlanView(plan({ view: 'features' }), {
    ...from,
    requirements: { ...from.requirements, items: [], relationships: [] },
  });
  assert(empty.view === null && !empty.missing, 'a plan without epics has no features');

  const crowded: PlanSources = {
    ...from,
    requirements: {
      ...from.requirements,
      items: Array.from({ length: MAX_FEATURE_ROWS + 2 }, (_, i) => item(`EPIC-${i + 1}`, 'epic')),
      relationships: [],
    },
  };
  const many = features({}, crowded);
  const pages = featurePages(many);
  assert(
    many.pages === 2 && many.page === 1 && many.everyRow.length === MAX_FEATURE_ROWS + 2,
    'more features than can be read at once take a second page',
  );
  assert(
    pages.map((p) => `${p.page}/${p.pages}:${p.rows.length}`).join() === '1/2:4,2/2:4' &&
      pages.flatMap((p) => p.rows.map((r) => r.id)).join() ===
        many.everyRow.map((r) => r.id).join() &&
      many.rows.map((r) => r.id).join() === pages[0].rows.map((r) => r.id).join(),
    'the pages share them out evenly, in order, and leave none out',
  );
  assert(
    featurePages(all).length === 1 && featurePages(all)[0].rows.length === 3,
    'a list that fits is one page',
  );

  const demo = (segment: PlanSegment): Demo => ({
    id: 'd',
    title: 'Demo',
    createdAt: '2026-01-01T00:00:00.000Z',
    segments: [segment],
  });
  const beats = (extra: Partial<PlanSegment>, of = from) =>
    planDemoBeats(demo(plan({ view: 'features', ...extra })), {
      scenarios: [],
      media: {},
      plan: of,
    });
  const shows = (b: DemoBeat) =>
    b.kind === 'plan' && b.plan.view === 'features' ? b.plan.rows.map((r) => r.id).join('+') : '';
  const focusOf = (b: DemoBeat) => (b.kind === 'plan' && b.focus ? b.focus.id : '');
  assert(beats({}).length === 1 && beats({})[0].kind === 'plan', 'the list is one beat');
  const spilled = beats({ narration: 'Where we stand' }, crowded);
  assert(
    spilled.length === 2 &&
      shows(spilled[0]) === 'EPIC-1+EPIC-2+EPIC-3+EPIC-4' &&
      shows(spilled[1]) === 'EPIC-5+EPIC-6+EPIC-7+EPIC-8',
    `a list that runs over continues on the next beat (${spilled.map(shows).join(' | ')})`,
  );
  assert(
    spilled[0].title === 'Feature status (1 of 2)' &&
      spilled[1].title === 'Feature status (2 of 2)' &&
      spilled[0].narration === 'Where we stand' &&
      spilled[1].narration === '' &&
      spilled[0].key !== spilled[1].key,
    'each page says which it is, and the narration is said once',
  );
  const spilledRows = beats({ stepping: 'row' }, crowded);
  assert(
    spilledRows.length === 10 &&
      spilledRows.map(focusOf).join() ===
        ',EPIC-1,EPIC-2,EPIC-3,EPIC-4,,EPIC-5,EPIC-6,EPIC-7,EPIC-8',
    'stepping follows each page with the features on it',
  );

  const flagged = beats({ stepping: 'flagged' });
  assert(
    flagged.length === 3 &&
      flagged.map(focusOf).join() === ',EPIC-1,EPIC-2' &&
      flagged.slice(1).every((b) => b.kind === 'plan' && b.focus?.type === 'flagged') &&
      flagged.every((b) => shows(b) === 'EPIC-1+EPIC-2+EPIC-3'),
    'stepping through the flagged features opens each where it is listed, and passes the rest',
  );
  assert(
    flagged[1].narration === 'Off track. 1 of 2 done' &&
      flagged[2].narration === 'Waiting on the vendor' &&
      new Set(flagged.map((b) => b.key)).size === 3,
    'a flagged feature says where it stands, as a feature of its own does',
  );
  assert(
    planBeatBefore(flagged, 0, 1) === flagged[0] &&
      planBeatBefore(flagged, 1, 2) === flagged[1] &&
      planBeatBefore(flagged, 2, 1) === flagged[2] &&
      planBeatBefore(flagged, null, 1) === null,
    'opening, closing and moving between flagged features are animated from the beat before',
  );
  {
    // Ten tickets left over beneath one epic: more than opens at once.
    const tickets = Array.from({ length: MAX_FLAGGED_ITEMS + 2 }, (_, i) => `TICKET-${i + 1}`);
    const heavy: PlanSources = {
      ...from,
      requirements: {
        ...from.requirements,
        items: [
          item('EPIC-1', 'epic'),
          ...tickets.map((id) => item(id, 'ticket', { sprintId: 's1' })),
        ],
        relationships: tickets.map((id) => parent('EPIC-1', id)),
      },
    };
    const parts = beats({ stepping: 'flagged' }, heavy);
    assert(
      parts.length === 3 &&
        parts
          .slice(1)
          .map((b) => (b.kind === 'plan' ? `${b.focus?.id}:${b.focus?.part}` : ''))
          .join() === 'EPIC-1:0,EPIC-1:1' &&
        parts[2].title === 'EPIC-1 Title of EPIC-1 (2 of 2)' &&
        new Set(parts.map((b) => b.key)).size === 3,
      'flagged work that does not fit beneath a feature continues on the next beat too',
    );
  }

  const each = beats({ champions: 'each' });
  assert(
    each.map((b) => `${b.title}: ${shows(b)}`).join(' | ') ===
      'Features championed by Ada: EPIC-1 | Features championed by Ben: EPIC-1+EPIC-2 | Features without a champion: EPIC-3',
    `every champion in turn has a list of their own, then the features nobody champions (${each.map((b) => `${b.title}: ${shows(b)}`).join(' | ')})`,
  );
  assert(
    each.every(
      (b, i) =>
        b.kind === 'plan' &&
        b.plan.view === 'features' &&
        b.plan.heading === b.title &&
        b.plan.group === ['ada', 'ben', 'none'][i],
    ) &&
      each[1].kind === 'plan' &&
      each[1].plan.view === 'features' &&
      each[1].plan.counts.map((c) => c.count).join() === '1,1,0,0',
    "each list is headed and counted as that champion's",
  );
  const eachStepped = beats({ champions: 'each', stepping: 'flagged' });
  assert(
    eachStepped.map(focusOf).join() === ',EPIC-1,,EPIC-1,EPIC-2,' &&
      new Set(eachStepped.map((b) => b.key)).size === 6,
    'a feature with two champions is stepped through in both lists, each beat with its own key',
  );
  assert(
    planBeatBefore(eachStepped, 1, 2) === null && planBeatBefore(eachStepped, 2, 3) !== null,
    'moving on to the next champion is not animated; opening a feature of theirs is',
  );
  assert(
    planSegmentTitle(plan({ view: 'features', champions: 'each' }), from) ===
      'Feature status by champion',
    'and the segment is named for it',
  );

  const stepped = beats({ stepping: 'row' });
  assert(
    stepped.length === 4 &&
      stepped
        .slice(1)
        .map((b) => (b.kind === 'plan' ? b.focus?.id : ''))
        .join() === 'EPIC-1,EPIC-2,EPIC-3' &&
      planBeatBefore(stepped, 0, 1) === null,
    'stepping gives each feature a beat of its own after it',
  );
  assert(
    stepped[1].title === 'EPIC-1 Title of EPIC-1' &&
      stepped[1].narration === 'Off track. 1 of 2 done' &&
      stepped[2].narration === 'Waiting on the vendor',
    "a feature's beat says where it stands, in its champion's words when there are some",
  );
  assert(new Set(stepped.map((b) => b.key)).size === 4, 'each beat has its own key');
  assert(
    planSegmentTitle(plan({ view: 'features' }), from) === 'Feature status' &&
      planSegmentTitle(plan({ view: 'features', championId: 'ada' }), from) ===
        'Features championed by Ada',
    'the segment is named for what it shows',
  );

  const read = (segment: Record<string, unknown>) =>
    parseDemo({ id: 'd', segments: [{ id: 's', kind: 'plan', ...segment }] })?.segments[0];
  assert(
    JSON.stringify(
      read({
        view: 'features',
        championId: 'ada',
        stepping: 'row',
        piId: 'pi-1',
        epicId: 'EPIC-1',
        rows: 'items',
      }),
    ) ===
      JSON.stringify({
        id: 's',
        title: '',
        kind: 'plan',
        view: 'features',
        championId: 'ada',
        stepping: 'row',
      }),
    'a feature status segment is read back with its champion and stepping, and nothing it cannot use',
  );
  assert(
    JSON.stringify(read({ view: 'features', stepping: 'sprint' })) ===
      JSON.stringify({ id: 's', title: '', kind: 'plan', view: 'features' }) &&
      !('championId' in (read({ view: 'gantt', championId: 'ada' }) ?? {})),
    'features do not step by sprint, and no other view has a champion',
  );
  assert(
    JSON.stringify(read({ view: 'features', champions: 'each', stepping: 'flagged' })) ===
      JSON.stringify({
        id: 's',
        title: '',
        kind: 'plan',
        view: 'features',
        champions: 'each',
        stepping: 'flagged',
      }) &&
      !('champions' in (read({ view: 'features', championId: 'ada', champions: 'each' }) ?? {})) &&
      !('champions' in (read({ view: 'gantt', champions: 'each' }) ?? {})) &&
      !('stepping' in (read({ view: 'gantt', stepping: 'flagged' }) ?? {})),
    'every champion in turn and the flagged features are read back, for feature status only',
  );
}

console.log('\n=== A retrospective ===');
{
  // Sprint 1 runs January 5 to 18. Times are local, as the retro reads them.
  const at = (day: number, hour = 10) => new Date(2026, 0, day, hour).toISOString();
  let entry = 0;
  const made = (day: number) => ({ id: `h${++entry}`, at: at(day), field: 'created' as const });
  const moved = (
    day: number,
    from: string | undefined,
    to: string | undefined,
    reason?: string,
  ) => ({
    id: `h${++entry}`,
    at: at(day),
    field: 'sprint' as const,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(reason ? { reason } : {}),
  });
  const status = (day: number, from: string, to: string) => ({
    id: `h${++entry}`,
    at: at(day),
    field: 'status' as const,
    from,
    to,
  });
  const late = Array.from({ length: 8 }, (_, i) =>
    item(`LATE-${i + 1}`, 'ticket', {
      sprintId: 's1',
      points: 1,
      history: [made(2), moved(8, undefined, 's1')],
    } as Partial<RequirementItem>),
  );
  const retroItems = [
    item('R-1', 'ticket', {
      sprintId: 's1',
      status: 'done',
      points: 3,
      history: [made(2), moved(2, undefined, 's1'), status(10, 'in-progress', 'done')],
    } as Partial<RequirementItem>),
    item('R-2', 'ticket', {
      sprintId: 's1',
      status: 'in-progress',
      points: 5,
      history: [made(2), moved(2, undefined, 's1'), status(6, 'todo', 'in-progress')],
    } as Partial<RequirementItem>),
    item('R-3', 'ticket', {
      sprintId: 's1',
      status: 'done',
      points: 2,
      history: [made(2), moved(9, undefined, 's1', 'bug'), status(12, 'todo', 'done')],
    } as Partial<RequirementItem>),
    item('R-4', 'ticket', {
      sprintId: 's2',
      points: 2,
      history: [made(2), moved(2, undefined, 's1'), moved(12, 's1', 's2')],
    } as Partial<RequirementItem>),
    ...late,
  ];
  const from: PlanSources = {
    ...sources,
    requirements: { ...requirements, items: retroItems, relationships: [] },
  };
  const retro = (extra: Partial<PlanSegment> = {}, of = from) =>
    resolvePlanView(plan({ view: 'retro', ...extra }), of) as PlanRetro;

  const sprint = retro({ sprintId: 's1' });
  assert(
    sprint.view === 'retro' &&
      sprint.heading === 'Sprint 1 retrospective' &&
      sprint.detail === 'PI 1 · Jan 5 – Jan 18, 2026 · Finished' &&
      sprint.goal === 'Tokens',
    'a retrospective says which sprint it is of, when it ran, that it is over, and its goal',
  );
  const tiles = Object.fromEntries(sprint.tiles.map((t) => [t.id, t]));
  assert(
    sprint.tiles.map((t) => t.id).join() === 'committed,added,removed,done,open' &&
      tiles.committed.count === 3 &&
      tiles.added.count === 9 &&
      tiles.removed.count === 1 &&
      tiles.done.count === 2 &&
      tiles.open.count === 9 &&
      tiles.open.label === 'Carried over',
    'its figures are what was committed, added, removed, done and carried over; nothing dropped is not shown',
  );
  assert(
    tiles.added.tone === 'watch' && tiles.done.tone === 'good' && tiles.done.points === 5,
    'late additions are marked to watch, what is done as good, each with its points',
  );
  assert(
    sprint.facts.startsWith('10 pts at the start, ') && sprint.facts.includes('at the end'),
    'it says the points at the start against the points at the end',
  );
  assert(
    sprint.good === '1 ticket added and finished within the sprint' &&
      sprint.reasons === 'Why work was added: No reason given 8 · Bug 1',
    'the good signs are said as such, and why work was added is counted by reason',
  );
  const [added, open, removed] = sprint.lists;
  assert(
    sprint.lists.map((l) => l.id).join() === 'added,open,removed' &&
      added.lines.length === 9 &&
      open.lines.length === 9 &&
      removed.lines.map((l) => l.id).join() === 'R-4',
    'it lists every ticket added after the start, carried over, and removed',
  );
  const bug = added.lines.find((l) => l.id === 'R-3')!;
  assert(
    bug.note === 'Bug' && bug.detail === 'Bug · added Jan 9 · 2 pts · Done',
    'a late addition says why it was added, when, its points and how it ended up',
  );
  assert(
    open.lines[0].id === 'R-2' &&
      open.lines[0].detail.endsWith(' · 5 pts') &&
      open.lines[0].note === open.lines[0].detail &&
      open.lines.find((l) => l.id === 'LATE-1')!.detail.endsWith('added after the start'),
    'what carried over says where it stood, and whether it had come in late',
  );
  assert(
    retroListPages(added).length === 2 && retroListPages(added)[0].length === MAX_RETRO_PAGE,
    'a long list takes as many pages as show all of it',
  );
  assert(
    MAX_RETRO_LINES < MAX_RETRO_PAGE,
    'beside the figures a list is shorter than when it is alone',
  );

  assert(
    sprint.time.length === 0 && retro({ sprintId: 's1', time: true }).time.length > 0,
    'time in each status is shown only when asked for',
  );
  const shares = retro({ sprintId: 's1', time: true }).time.reduce((sum, t) => sum + t.share, 0);
  assert(near(shares, 1), 'and is shared out over the whole of the time counted');

  // Nothing chosen: the sprint in progress, else the last one finished.
  assert(
    retro().heading === 'Sprint 2 retrospective' &&
      retro().detail.endsWith('In progress') &&
      retro({}, { ...from, today: '2026-04-20' }).heading === 'Sprint 4 retrospective',
    'with nothing chosen it is of the sprint in progress, or the last one finished',
  );
  assert(
    retro().tiles.find((t) => t.id === 'open')!.label === 'Still open',
    'a sprint still running has work still open, not carried over',
  );
  const whole = retro({ piId: 'pi-1' });
  assert(
    whole.heading === 'PI 1 retrospective' &&
      whole.goal === 'Ship sign-in' &&
      !whole.detail.startsWith('PI 1'),
    'a program increment can be looked back over as a whole',
  );
  const bare = retro({ sprintId: 's1' }, { ...from, requirements });
  assert(
    bare.note.startsWith('Nothing was recorded') && bare.tiles[0].count === 1,
    'with no history it says so, and shows the sprint as it stands',
  );
  assert(
    retro({ sprintId: 's4' }).empty === 'No work was planned into this sprint',
    'a sprint with no work says so',
  );
  const gone = resolvePlanView(plan({ view: 'retro', sprintId: 'gone' }), from);
  const nonePlanned = resolvePlanView(plan({ view: 'retro' }), { ...from, programIncrements: [] });
  assert(
    gone.view === null && gone.missing && nonePlanned.view === null && !nonePlanned.missing,
    'a deleted sprint is a missing reference; a plan with no sprints is only not there yet',
  );

  assert(
    planSegmentTitle(plan({ view: 'retro' }), from) === 'Sprint 2 retrospective' &&
      planSegmentTitle(plan({ view: 'retro', piId: 'pi-2' }), from) === 'PI 2 retrospective' &&
      planSegmentTitle(plan({ view: 'retro' }), undefined) === 'Retrospective',
    'the segment is named for what it looks back over',
  );

  const beats = (extra: Partial<PlanSegment>) =>
    planDemoBeats(
      {
        id: 'd',
        title: 'D',
        createdAt: '2026-01-01T00:00:00.000Z',
        segments: [plan({ view: 'retro', sprintId: 's1', ...extra })],
      },
      { scenarios: [], media: {}, plan: from },
    );
  assert(beats({}).length === 1, 'a retrospective is one beat');
  const stepped = beats({ stepping: 'changes', narration: 'How it went' });
  assert(
    stepped.length === 6 &&
      stepped[0].narration === 'How it went' &&
      stepped.slice(1).every((b) => b.kind === 'plan' && b.focus?.type === 'list') &&
      stepped
        .map((b) => b.title)
        .slice(1)
        .join('|') ===
        'Added after the start (1 of 2)|Added after the start (2 of 2)|Carried over (1 of 2)|Carried over (2 of 2)|Removed',
    'stepping follows the figures with each list in turn, a page at a time',
  );
  assert(
    new Set(stepped.map((b) => b.key)).size === stepped.length &&
      stepped[1].narration === sprint.reasons &&
      stepped[2].narration === '',
    'each beat has its own key, and a list says what it comes to once',
  );

  const read = (segment: Record<string, unknown>) =>
    parseDemo({ id: 'd', segments: [{ id: 's', kind: 'plan', ...segment }] })
      ?.segments[0] as PlanSegment;
  const kept = read({
    view: 'retro',
    sprintId: 's1',
    piId: 'pi-1',
    stepping: 'changes',
    time: true,
    epicId: 'EPIC-1',
  });
  assert(
    kept.view === 'retro' &&
      kept.sprintId === 's1' &&
      kept.piId === undefined &&
      kept.epicId === undefined &&
      kept.stepping === 'changes' &&
      kept.time === true,
    'a retrospective is read back with its sprint, its stepping and whether time is shown',
  );
  assert(
    read({ view: 'retro', piId: 'pi-1', stepping: 'sprint' }).piId === 'pi-1' &&
      read({ view: 'retro', piId: 'pi-1', stepping: 'sprint' }).stepping === undefined &&
      read({ view: 'sprint', sprintId: 's1', time: true, stepping: 'changes' }).time ===
        undefined &&
      read({ view: 'sprint', sprintId: 's1', time: true, stepping: 'changes' }).stepping ===
        undefined,
    'or its program increment; and no other view steps through changes or shows time',
  );
}

// --- A release -------------------------------------------------------------------
{
  const under = (parent: string, child: string) => ({
    id: `${parent}>${child}`,
    typeId: 'parent-of',
    fromItemId: parent,
    toItemId: child,
  });
  const many = Array.from({ length: MAX_RELEASE_PAGE + 2 }, (_, i) =>
    item(`T-${i}`, 'ticket', { status: 'done', points: 2, releaseId: 'r1' }),
  );
  const work = [
    item('E-1', 'epic'),
    item('E-2', 'epic'),
    item('E-3', 'epic'),
    ...many,
    item('SLIPPED', 'ticket', { status: 'in-progress', releaseId: 'r1' }),
    item('BACKLOG', 'ticket', { status: 'todo' }),
    item('LATER', 'ticket', { status: 'todo', releaseId: 'r2' }),
    item('SOON', 'ticket', { status: 'todo', releaseId: 'r3' }),
    item('BUG-9', 'bug', { status: 'done', releaseId: 'r1' }),
    item('OPEN-3', 'ticket', { status: 'todo', releaseId: 'r1' }),
  ];
  const markers: Milestone[] = [
    {
      id: 'r1',
      type: 'release',
      name: 'Beta',
      version: '1.4',
      scheduledAt: '2026-02-01',
      shippedAt: '2026-02-03',
      demoNotes: { 'E-1': { note: 'Say why', demoId: 'other' }, __other: { demoId: 'host' } },
    },
    { id: 'r2', type: 'release', name: 'GA', version: '2.0', scheduledAt: '2026-03-01' },
    { id: 'r3', type: 'release', name: 'Point', version: '1.5', scheduledAt: '2026-09-01' },
    { id: 'm1', type: 'code-freeze', name: 'Freeze', scheduledAt: '2026-03-01' },
  ];
  const plan: PlanSources = {
    requirements: {
      itemTypes: BUILT_IN_ITEM_TYPES,
      relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
      items: work,
      relationships: [
        ...many.map((t) => under('E-1', t.id)),
        under('E-2', 'SLIPPED'),
        under('E-1', 'BACKLOG'),
        under('E-1', 'LATER'),
        under('E-1', 'SOON'),
        under('E-3', 'OPEN-3'),
      ],
    } as RequirementsDocument,
    programIncrements: [],
    milestones: markers,
    team: EMPTY_TEAM_DOCUMENT,
  };
  const segment = newReleaseSegment('seg', 'r1', { next: true });
  const view = resolvePlanView(segment, plan) as PlanRelease;
  assert(
    view.heading === 'Beta 1.4' &&
      view.detail.startsWith('Shipped') &&
      view.tiles[0].count === many.length + 1 &&
      view.tiles[0].points === many.length * 2,
    'a release says what it is, that it shipped and what was delivered',
  );
  assert(
    view.epics.map((e) => e.key).join() === 'E-1,__other' && view.epics[1].title === 'Other work',
    'it lists the epics with something delivered, then the work under none',
  );
  const nextOf = (next: ReleaseNext) =>
    (resolvePlanView(newReleaseSegment('s', 'r1', next), plan) as PlanRelease).next;
  assert(
    view.next?.heading === 'Point 1.5' &&
      view.next.detail.startsWith('Planned for') &&
      view.next.lines.map((line) => line.id).join() === 'SOON' &&
      view.next.lines[0].detail === 'E-1 · To Do',
    'next is what is in the next version up, and nothing from the backlog',
  );
  assert(
    nextOf({ next: true, nextReleaseId: 'r2' })
      ?.lines.map((line) => line.id)
      .join() === 'LATER' &&
      nextOf({ next: true, nextReleaseId: 'gone' })?.heading === 'Point 1.5' &&
      nextOf({ next: true, nextReleaseId: 'r1' })?.heading === 'Point 1.5' &&
      nextOf({}) === undefined,
    'or in the release chosen; one that is gone, or is this one, leaves the next version',
  );
  const options = releaseNextOptions(markers, 'r1');
  assert(
    options.map((option) => option.id).join() === 'following,r2,r3,none' &&
      options[0].label === 'Next release (Point 1.5)' &&
      options.every(
        ({ id }) =>
          releaseNextChoice(withReleaseNext(segment, releaseNextFrom(id)), options) === id,
      ) &&
      releaseNextChoice({ next: true, nextReleaseId: 'gone' }, options) === 'following',
    'every other release can be chosen, or none, and the choice is kept',
  );
  const wide: PlanRelease = {
    ...view,
    epics: Array.from({ length: MAX_RELEASE_EPICS + 1 }, (_, i) => ({
      ...view.epics[1],
      key: `W-${i}`,
    })),
    next: { ...view.next!, lines: Array(MAX_RELEASE_PAGE * 2 + 1).fill(view.next!.lines[0]) },
  };
  const stops = releaseStops(wide, 'Beta');
  assert(
    stops[0].title === 'Beta (1 of 2)' &&
      stops[1].key === 'overview:1' &&
      stops[1].title === 'Beta (2 of 2)' &&
      releaseOverviewPages(wide).flat().length === wide.epics.length,
    'an overview with more epics than fit goes on to the next beat',
  );
  assert(
    stops
      .slice(-3)
      .map((stop) => stop.key)
      .join() === 'next,next:1,next:2' &&
      releaseStops({ ...wide, next: { ...view.next!, lines: [] } }, 'Beta').at(-1)!.key === 'next',
    'and so does what is next, which has a beat even with nothing in it yet',
  );
  const demo = (id: string, segments: Demo['segments']): Demo => ({
    id,
    title: id,
    createdAt: '2026-01-01T00:00:00.000Z',
    segments,
  });
  const slide = newSegment('slide', { id: 'slide', stateId: 'x' });
  const host = demo('host', [segment]);
  const beatsWith = (demos: Demo[], shown: PlanSegment = segment) =>
    planDemoBeats(demo('host', [shown]), { scenarios: [], media: {}, plan, demos });
  const plain = beatsWith([]);
  assert(
    plain.map((beat) => beat.key).join() ===
      'seg,seg:epic:E-1,seg:epic:E-1:1,seg:epic:__other,seg:next',
    'a release is an overview, every epic a page at a time, and what is next',
  );
  const pages = releaseEpicPages(view.epics[0]);
  assert(
    pages.length === 2 && pages.flat().length === many.length,
    'everything delivered of an epic is shown, over as many pages as it takes',
  );
  assert(
    plain[1].narration === 'Say why' && plain[2].narration === '',
    'the note on an epic is said once, when it comes on',
  );
  const nested = beatsWith([host, demo('other', [slide, newReleaseSegment('inner', 'r1', {})])]);
  assert(
    nested[3].kind === 'slide' &&
      nested[3].segmentId === 'seg' &&
      nested[2].key === 'seg:epic:E-1:1' &&
      nested.at(-1)!.key === 'seg:next',
    'the demo an epic names plays after its last page, as part of the release',
  );
  assert(
    new Set(nested.map((beat) => beat.key)).size === nested.length &&
      nested.filter((beat) => beat.kind === 'slide').length === 1,
    'a demo never plays itself, and one played for an epic plays no others',
  );
  assert(
    beatsWith([], newReleaseSegment('seg', 'r1', {})).every((beat) => beat.key !== 'seg:next'),
    'without what is next, it ends on the last epic',
  );
  const missing = (releaseId: string) =>
    resolvePlanView(newReleaseSegment('s', releaseId, { next: true }), plan);
  assert(
    missing('gone').view === null &&
      missing('m1').view === null &&
      (missing('r2') as PlanRelease).empty !== '' &&
      (missing('r2') as PlanRelease).tiles[0].label === 'Done so far',
    'a deleted release, or a marker that is none, is missing; one with nothing done says so',
  );
  const kept = parseDemo(JSON.parse(JSON.stringify(demo('d', [segment]))))!.segments[0];
  assert(
    kept.kind === 'plan' &&
      kept.view === 'release' &&
      kept.releaseId === 'r1' &&
      kept.next === true &&
      planSegmentTitle(segment, plan) === 'Beta 1.4',
    'a release segment is read back as it was, and is named for its release',
  );
}

console.log('\n=== What a sprint delivered ===');
{
  // Local times, as the record is read. Sprint 1 is January 5 to 18.
  const at = (month: number, day: number) => new Date(2026, month - 1, day, 10).toISOString();
  const worked = (id: string, sprintId: string, done: string | null, points: number) =>
    item(id, 'ticket', {
      sprintId,
      points,
      status: done ? 'done' : 'in-progress',
      history: [
        { id: 'a', at: at(1, 2), field: 'created' },
        ...(done ? [{ id: 'b', at: done, field: 'status', from: 'todo', to: 'done' }] : []),
      ],
    } as Partial<RequirementItem>);
  const moved = {
    ...worked('TICKET-2', 's2', null, 5),
    history: [
      { id: 'a', at: at(1, 2), field: 'created' },
      { id: 'c', at: at(1, 19), field: 'sprint', from: 's1', to: 's2' },
    ],
  } as RequirementItem;
  const from: PlanSources = {
    ...sources,
    today: '2026-01-20',
    requirements: {
      ...requirements,
      items: [
        item('EPIC-1', 'epic'),
        item('EPIC-2', 'epic'),
        worked('TICKET-1', 's1', at(1, 12), 3),
        moved,
        worked('TICKET-3', 's1', at(1, 14), 2),
        worked('TICKET-4', 's2', null, 1),
        worked('TICKET-9', 's1', at(1, 15), 1),
      ],
    },
  };
  const delivered = (extra: Partial<PlanSegment> = {}, of = from) =>
    resolvePlanView(plan({ view: 'delivered', ...extra }), of) as PlanRelease;
  const first = delivered({ next: true });
  assert(
    first.heading === 'What we delivered in Sprint 1' &&
      first.goal === 'Tokens' &&
      /PI 1 .* Finished/.test(first.detail),
    `just after a sprint, the latest is the one that ended (${first.heading}, ${first.detail})`,
  );
  assert(
    delivered({}, { ...from, today: '2026-01-26' }).heading === 'What we delivered in Sprint 2' &&
      delivered({}, { ...from, today: '2026-01-25' }).heading === 'What we delivered in Sprint 1',
    'and the one in progress once it is past its middle',
  );
  assert(
    delivered({}, { ...from, today: '2026-01-06' }).heading === 'What we delivered in Sprint 1',
    'the first sprint is shown from its start: there is none before it',
  );
  assert(
    first.epics.map((e) => `${e.id}:${e.lines.map((l) => l.id)}`).join(' ') ===
      'EPIC-1:TICKET-1 EPIC-2:TICKET-3 :TICKET-9' && first.epics[2].title === 'Other work',
    'each epic has what was finished of it, and work under none comes last',
  );
  const looked = resolvePlanView(plan({ view: 'retro', sprintId: 's1' }), from) as PlanRetro;
  assert(
    first.tiles[0].count === 3 &&
      first.tiles[0].points === 6 &&
      looked.tiles.find((t) => t.id === 'done')?.count === first.tiles[0].count &&
      looked.tiles.find((t) => t.id === 'open')?.count ===
        first.tiles.find((t) => t.id === 'open')?.count,
    'the figures are the ones the retrospective has',
  );
  assert(
    first.next?.heading === 'Sprint 2' &&
      first.next.lines.map((l) => l.id).join() === 'TICKET-2,TICKET-4' &&
      delivered().next === undefined,
    'it ends on the next sprint, when that is asked for',
  );
  const whole = delivered({ piId: 'pi-1', next: true }, { ...from, today: '2026-02-10' });
  assert(
    whole.heading === 'What we delivered in PI 1' && whole.next?.heading === 'PI 2',
    'a program increment works the same way',
  );
  const noted = {
    s1: { 'EPIC-1': { note: 'Try it', demoId: 'other' } },
    s2: { 'EPIC-1': { note: 'Not yet' } },
  };
  assert(
    delivered({ notes: noted }).epics[0].note === 'Try it' &&
      delivered({ notes: noted, sprintId: 's2' }, { ...from, today: '2026-01-26' }).empty !== '',
    'a note is said for the sprint it was written for',
  );
  const demo: Demo = {
    id: 'd',
    title: 'Review',
    createdAt: '',
    segments: [plan({ view: 'delivered', next: true, notes: noted })],
  };
  const other: Demo = {
    id: 'other',
    title: 'Tokens',
    createdAt: '',
    segments: [{ id: 'x', kind: 'slide', title: 'Live', layout: 'content', body: '' }],
  };
  const stops = planDemoBeats(demo, {
    scenarios: [],
    media: {},
    plan: from,
    demos: [demo, other],
  });
  assert(
    stops.map((b) => b.title).join(' | ') ===
      'What we delivered in Sprint 1 | Title of EPIC-1 | Live | Title of EPIC-2 | Other work | What’s next: Sprint 2',
    `the figures, a beat an epic with its demo right after, and what is next (${stops
      .map((b) => b.title)
      .join(' | ')})`,
  );
  const read = (segment: object) =>
    parseDemo({ id: 'd', title: '', createdAt: '', segments: [segment] })!.segments[0];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  assert(
    same(read(read(demo.segments[0])), read(demo.segments[0])) &&
      same((read(demo.segments[0]) as PlanSegment).notes, noted) &&
      same((read({ ...demo.segments[0], view: 'gantt' }) as PlanSegment).notes, noted),
    'it is read back as it was, and its notes outlast showing something else',
  );
  assert(
    same(
      ['trendOf', 'last'].map(
        (key) => (read(plan({ view: 'trend', trendOf: 'pi', last: 8 })) as never)[key],
      ),
      ['pi', 8],
    ) && !('last' in read({ ...plan({ view: 'trend' }), last: 5000 })),
    'so is a trend, within the lengths there are',
  );
  const trend = resolvePlanView(plan({ view: 'trend' }), from);
  assert(
    trend.view === 'trend' &&
      trend.trend.entries.length === 2 &&
      planSegmentTitle(plan({ view: 'trend', trendOf: 'pi' }), from) === 'Program increment trend',
    'a trend shows the sprints that have begun',
  );
  assert(
    resolvePlanView(plan({ view: 'trend' }), { ...from, programIncrements: [] }).view === null,
    'and says so when none has',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
