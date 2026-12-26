/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/breakdown.verify.ts
 */
import { chainOf, computeBreakdown, type BreakdownGroup } from './breakdown';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import { DEFAULT_WORKFLOW, type Workflow } from '../requirements/workflow';
import type { ProgramIncrement } from './programIncrements';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

const sprints = (pi: string) =>
  [1, 2, 3].map((n) => ({ id: `${pi}-s${n}`, name: `Sprint ${pi}.${n}`, durationDays: 14 }));
const PIS: ProgramIncrement[] = [
  { id: 'A', name: 'PI A', startDate: '2026-01-05', sprints: sprints('A') },
  { id: 'B', name: 'PI B', startDate: '2026-02-16', sprints: sprints('B') },
];
const typeOf = (id: string) =>
  id.startsWith('OBJ')
    ? 'objective'
    : id.startsWith('EPIC')
      ? 'epic'
      : id.startsWith('REQ')
        ? 'requirement'
        : 'ticket';
function document(
  items: (Partial<RequirementItem> & { id: string })[],
  parents: [string, string][] = [],
  blocks: [string, string][] = [],
): RequirementsDocument {
  const link =
    (typeId: string) =>
    ([fromItemId, toItemId]: [string, string], i: number) => ({
      id: `${typeId}-${i}`,
      typeId,
      fromItemId,
      toItemId,
    });
  return {
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    nextSequence: {},
    items: items.map((item) => ({
      typeId: typeOf(item.id),
      title: item.id,
      body: '',
      ...(typeOf(item.id) === 'ticket' ? { status: 'todo', points: 1 } : {}),
      ...item,
    })) as RequirementItem[],
    relationships: [...parents.map(link('parent-of')), ...blocks.map(link('blocks'))],
  } as unknown as RequirementsDocument;
}
const WORKFLOW: Workflow = [
  ...DEFAULT_WORKFLOW,
  { id: 'dropped', label: 'Dropped', color: '#E5484D', category: 'dropped' },
];
const look = (doc: RequirementsDocument, more = {}) =>
  computeBreakdown({
    requirements: doc,
    programIncrements: PIS,
    piId: 'B',
    workflow: WORKFLOW,
    ...more,
  });
const ids = (group: BreakdownGroup | undefined) => [
  ...(group?.ordered ?? []).map((t) => t.item.id),
  ...(group?.anyOrder ?? []).map((t) => t.item.id),
];
const here = { sprintId: 'B-s1' };

// === Down: objective, epic, work ===
{
  const doc = document(
    [
      { id: 'OBJ-2', objectivePiId: 'B', objectiveCommitment: 'stretch' },
      { id: 'OBJ-1', objectivePiId: 'B' },
      { id: 'OBJ-9', objectivePiId: 'A' },
      { id: 'EPIC-1' },
      { id: 'EPIC-2' },
      { id: 'EPIC-3' },
      { id: 'EPIC-4' },
      { id: 'EPIC-5' },
      { id: 'REQ-1' },
      { id: 'T-1', ...here, status: 'done', points: 3 },
      { id: 'T-2', sprintId: 'A-s1', status: 'done', points: 8 },
      { id: 'T-3', ...here, points: 5 },
      { id: 'T-4', ...here },
      { id: 'T-5', ...here },
      { id: 'T-6', ...here },
      { id: 'T-7' },
      { id: 'T-8', ...here },
      { id: 'T-9', ...here, status: 'dropped' },
    ],
    [
      ['OBJ-1', 'EPIC-1'],
      ['OBJ-2', 'EPIC-1'],
      ['OBJ-2', 'T-4'],
      ['OBJ-9', 'EPIC-3'],
      ['EPIC-1', 'T-1'],
      ['EPIC-1', 'T-2'],
      ['EPIC-1', 'EPIC-2'],
      ['EPIC-2', 'REQ-1'],
      ['REQ-1', 'T-3'],
      ['EPIC-3', 'T-5'],
      ['EPIC-4', 'T-6'],
      ['EPIC-5', 'T-7'],
    ],
  );
  const { objectives, untied } = look(doc);
  assert(
    objectives.map((o) => o.objective.id).join() === 'OBJ-1,OBJ-2',
    "only the increment's objectives, committed before stretch",
  );
  const [one, two] = objectives;
  assert(
    one.groups.map((g) => `${g.epic?.id}:${g.depth}`).join() === 'EPIC-1:0,EPIC-2:1',
    'an epic is under its objective, with its sub-epic after it',
  );
  assert(ids(one.groups[1]).join() === 'T-3', 'work under a requirement belongs to its epic');
  assert(
    JSON.stringify(one.groups[0].progress) ===
      JSON.stringify({ total: 2, done: 1, points: 8, donePoints: 3 }),
    'progress counts this increment only, sub-epics included',
  );
  assert(
    JSON.stringify(one.progress) === JSON.stringify(one.groups[0].progress),
    'and an objective counts each ticket once',
  );
  const old = one.groups[0].anyOrder.find((t) => t.item.id === 'T-2');
  assert(
    old?.here === false && old.when === 'PI A · Sprint A.1',
    'work of another increment is shown, marked as being elsewhere',
  );
  assert(
    two.elsewhere.map((s) => `${s.item.id}@${s.underId}`).join() === 'EPIC-1@OBJ-1' &&
      two.groups.length === 1 &&
      two.groups[0].epic === null &&
      ids(two.groups[0]).join() === 'T-4',
    'a second objective says where a shared epic is, and has work linked to it directly',
  );
  assert(
    untied.map((g) => g.key).join() === 'EPIC-3,EPIC-4,loose',
    'epics under no objective here are apart, and only those with work here',
  );
  assert(
    untied[0].otherObjectives.map((o) => o.id).join() === 'OBJ-9' &&
      untied[1].otherObjectives.length === 0,
    "one under another increment's objective says so",
  );
  assert(ids(untied[2]).join() === 'T-8', 'so is work under no epic; dropped work is left out');
  const all = look(doc, { piId: null });
  assert(
    all.objectives.map((o) => o.objective.id).join() === 'OBJ-9,OBJ-1,OBJ-2' &&
      all.untied.map((g) => g.key).join() === 'EPIC-4,EPIC-5,loose' &&
      all.objectives[0].groups[0].anyOrder[0].here,
    'every increment at once: all objectives, and all work counts',
  );
}

// === Across: the order, and what is wrong with it ===
{
  const doc = document(
    [
      { id: 'EPIC-1' },
      { id: 'EPIC-2' },
      { id: 'T-1', ...here, status: 'in-progress' },
      { id: 'T-2', ...here, status: 'in-progress' },
      { id: 'T-3', sprintId: 'B-s2' },
      { id: 'T-4', ...here },
      { id: 'T-5', ...here },
      { id: 'T-6', ...here },
      { id: 'T-7', sprintId: 'B-s3' },
      { id: 'T-8', sprintId: 'B-s2' },
      { id: 'T-9', ...here, status: 'done' },
      { id: 'T-10', ...here },
    ],
    [
      ...['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-9'].map((id): [string, string] => [
        'EPIC-1',
        id,
      ]),
      ...['T-7', 'T-8', 'T-10'].map((id): [string, string] => ['EPIC-2', id]),
    ],
    [
      ['T-1', 'T-2'],
      ['T-2', 'T-3'],
      ['T-4', 'T-5'],
      ['T-7', 'T-8'],
      ['T-9', 'T-10'],
    ],
  );
  const { untied, edges } = look(doc);
  const at = new Map(untied.flatMap((g) => g.ordered).map((t) => [t.item.id, t]));
  const place = (id: string) => `${at.get(id)?.column},${at.get(id)?.row}`;
  assert(
    place('T-1') === '0,0' && place('T-2') === '1,0' && place('T-3') === '2,0',
    'a chain reads straight across',
  );
  assert(
    place('T-10') === '1,1' && place('T-9') === '0,2',
    'work waiting on another epic is in a later column too',
  );
  assert(place('T-4') === '0,1' && place('T-5') === '1,1', 'and another has a row of its own');
  assert(
    untied[0].anyOrder.map((t) => t.item.id).join() === 'T-6',
    'work with no blocking links is in any order',
  );
  assert(
    at.get('T-2')?.problem?.kind === 'started-early' &&
      at.get('T-8')?.problem?.kind === 'planned-early' &&
      /T-7, not finished until 2026-03-29/.test(at.get('T-8')!.problem!.text),
    'started before its blocker is finished, or planned before it, is a problem',
  );
  assert(
    at.get('T-3')?.state === 'blocked' && at.get('T-3')?.problem === null,
    'waiting its turn is not',
  );
  assert(at.get('T-5')?.problem === null, 'nor is a blocker in the same sprint');
  const kind = (id: string) => edges.find((e) => e.blockedId === id);
  assert(
    kind('T-2')?.kind === 'problem' &&
      kind('T-3')?.kind === 'waiting' &&
      kind('T-10')?.kind === 'done',
    'and the lines say which',
  );
  assert(
    kind('T-10')?.crosses === true && kind('T-2')?.crosses === false,
    'and which leave their epic',
  );
  assert(
    untied[0].blocked === 3 && untied[0].problems === 1 && untied[1].problems === 1,
    'each epic counts its own',
  );
  assert([...chainOf('T-2', edges)].sort().join() === 'T-1,T-2,T-3', 'a chain runs both ways');

  const blocked = look(doc, { onlyBlocked: true });
  assert(
    blocked.untied.flatMap(ids).sort().join() === 'T-1,T-2,T-3,T-4,T-5,T-7,T-8',
    'only what is blocked, with what it waits on',
  );
  const open = look(doc, { hideDone: true });
  assert(
    !open.untied.flatMap(ids).includes('T-9') && open.untied[0].progress.done === 1,
    'finished work can be hidden, and still counts',
  );
}

// === Circles in the data ===
{
  const doc = document(
    [{ id: 'EPIC-1' }, { id: 'EPIC-2' }, { id: 'T-1', ...here }, { id: 'T-2', ...here }],
    [
      ['EPIC-1', 'EPIC-2'],
      ['EPIC-2', 'EPIC-1'],
      ['EPIC-1', 'T-1'],
      ['EPIC-2', 'T-2'],
    ],
    [
      ['T-1', 'T-2'],
      ['T-2', 'T-1'],
    ],
  );
  const { untied, inCycle } = look(doc);
  assert(
    untied.flatMap(ids).sort().join() === 'T-1,T-2' && inCycle.join() === 'T-1,T-2',
    'a circle of epics or of blockers loses nothing, and is reported',
  );
}

if (failures > 0) console.error(`${failures} failure(s)`);
