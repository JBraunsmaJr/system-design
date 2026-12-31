/**
 * The last sprints and program increments side by side: that the figures are
 * the retrospective's, and that what is not known is not shown as nothing.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/trend.verify.ts
 */
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import { computeRetrospective } from './retrospective';
import { EMPTY_TEAM_DOCUMENT } from './teamTypes';
import { computeTrend, type TrendEntry } from './trend';

let failures = 0;
function check(condition: boolean, message: string) {
  console.log(`${condition ? '  ok' : 'FAIL'}: ${message}`);
  if (!condition) failures++;
}

// Four PIs of three two-week sprints from January 5, 2026.
const pis = Array.from({ length: 4 }, (_, p) => ({
  id: `p${p + 1}`,
  name: `PI ${p + 1}`,
  startDate: new Date(Date.UTC(2026, 0, 5 + p * 42)).toISOString().slice(0, 10),
  sprints: [1, 2, 3].map((s) => ({
    id: `s${p * 3 + s}`,
    name: `Sprint ${p * 3 + s}`,
    durationDays: 14,
  })),
}));
const day = (n: number) => new Date(2026, 0, 5 + n, 10).toISOString();
let count = 0;
/** Work in a sprint (from 1), finished on a day of it or not at all. */
const work = (
  sprint: number,
  points: number | undefined,
  doneOn: number | null,
  recordedFrom = -10,
): RequirementItem => {
  const start = (sprint - 1) * 14;
  count += 1;
  return {
    id: `T-${count}`,
    typeId: 'ticket',
    title: 'x',
    body: '',
    sprintId: `s${sprint}`,
    points,
    status: doneOn === null ? 'todo' : 'done',
    history: [
      { id: 'a', at: day(recordedFrom), field: 'created' },
      ...(doneOn === null
        ? []
        : [{ id: 'b', at: day(start + doneOn), field: 'status', from: 'todo', to: 'done' }]),
    ],
  } as unknown as RequirementItem;
};
const doc = (items: RequirementItem[]) =>
  ({
    itemTypes: BUILT_IN_ITEM_TYPES,
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    categories: [],
    items,
    relationships: [],
  }) as unknown as RequirementsDocument;
const at = (items: RequirementItem[], today: number) => ({
  requirements: doc(items),
  team: EMPTY_TEAM_DOCUMENT,
  now: Date.parse(day(today)),
});
const names = (entries: readonly TrendEntry[]) => entries.map((e) => e.scope.name).join();

const items = [
  { ...work(1, 8, null), history: undefined } as RequirementItem,
  work(3, 5, 4),
  work(3, 3, null),
  work(4, 8, 9),
  work(5, 2, 2),
  work(5, 6, null),
];
const sources = at(items, 60);
const trend = computeTrend('sprint', pis, sources);
check(
  names(trend.entries) === 'Sprint 1,Sprint 2,Sprint 3,Sprint 4,Sprint 5',
  'the ones that have begun, oldest first',
);
check(
  trend.entries.map((e) => e.known).join() === 'unrecorded,none,yes,yes,yes',
  'one with no record, and one with no work, each say which it is',
);
check(
  trend.entries
    .map((e) => `${e.committed.points}/${e.done.points}`)
    .slice(2)
    .join() === '8/5,8/8,8/2',
  'what was committed to and what was finished',
);
check(
  trend.entries.every((e) => {
    const retro = computeRetrospective(e.scope, sources);
    return retro.done.points === e.done.points && retro.committed.count === e.committed.count;
  }),
  'which is what the retrospective says',
);
check(
  trend.entries[4].state === 'running' &&
    trend.average?.over === 2 &&
    trend.average.done === 6.5 &&
    trend.average.committed === 8,
  'the average is of the finished ones on record, not the one in progress',
);
check(
  names(computeTrend('sprint', pis, sources, 2).entries) === 'Sprint 4,Sprint 5',
  'as many as asked for, the latest ones',
);
const byPi = computeTrend('pi', pis, at(items, 90));
check(
  names(byPi.entries) === 'PI 1,PI 2,PI 3' &&
    byPi.entries[1].done.points === 10 &&
    byPi.entries[2].known === 'none',
  'program increments add their sprints up',
);
check(
  computeTrend('sprint', pis, at([work(1, undefined, 3), work(1, undefined, null)], 20)).unit ===
    'tickets',
  'a team that does not estimate is shown tickets',
);
const late = computeTrend('sprint', pis, at([work(1, 3, null, 30)], 40));
check(
  late.entries[0].known !== 'yes',
  'work first recorded after a sprint ended is no record of it',
);
check(computeTrend('sprint', pis, at([], -30)).entries.length === 0, 'none before the first');

const many = Array.from({ length: 1000 }, (_, i) => work((i % 12) + 1, 3, i % 3 ? 5 : null));
const started = performance.now();
computeTrend('sprint', pis, at(many, 170), 12);
const took = performance.now() - started;
check(took < 1000, `a thousand tickets over twelve sprints take ${Math.round(took)} ms`);

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
