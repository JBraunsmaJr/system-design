/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/retrospective.verify.ts
 */
import * as Y from 'yjs';
import { createLocalRequirementsStore } from '../../collab/stores/requirementsStore';
import {
  createYjsRequirementsStore,
  seedYjsRequirementsDoc,
} from '../../collab/stores/yjsRequirementsStore';
import {
  appendHistory,
  entriesForChange,
  type ItemHistoryEntry,
  MAX_HISTORY_ENTRIES,
  parseItemHistory,
  setHistoryClock,
  withHistory,
} from '../requirements/itemHistory';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import type { ProgramIncrement } from './programIncrements';
import {
  computeRetrospective,
  defaultRetroScope,
  formatRetroDays,
  retroScopes,
  workDaysBetween,
} from './retrospective';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from './teamTypes';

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

/** A local time in March 2026 (day 0 and below is February), as an instant. */
const march = (day: number, hour = 9) => new Date(2026, 2, day, hour).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
let clock = march(-1);
setHistoryClock(() => iso(clock));
const at = (day: number, hour = 9) => {
  clock = march(day, hour);
};

const team: TeamDocument = {
  members: [],
  settings: {
    ...EMPTY_TEAM_DOCUMENT.settings,
    excludeUsHolidays: false,
    statuses: [
      { id: 'todo', label: 'To do', color: '#888888', category: 'not-started' },
      { id: 'in-progress', label: 'In progress', color: '#f29900', category: 'in-progress' },
      { id: 'in-review', label: 'In review', color: '#9061f9', category: 'in-verification' },
      { id: 'done', label: 'Done', color: '#0fa36b', category: 'done' },
      { id: 'cancelled', label: 'Cancelled', color: '#e5484d', category: 'dropped' },
    ],
  },
};
// Two two-week sprints from Monday 2 March 2026.
const pi: ProgramIncrement = {
  id: 'p1',
  name: 'PI One',
  startDate: '2026-03-02',
  sprints: [
    { id: 's1', name: 'Sprint 1', durationDays: 14 },
    { id: 's2', name: 'Sprint 2', durationDays: 14 },
  ],
};
const EMPTY: RequirementsDocument = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  categories: [],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  items: [],
  relationships: [],
  nextSequence: {},
};

// === What a change records ===
{
  const before = { status: 'todo', sprintId: undefined, points: undefined };
  const entries = entriesForChange(before, { status: 'done', sprintId: 's1', title: 'x' }, 'T');
  assert(
    entries.length === 2 &&
      entries[0].field === 'status' &&
      entries[0].from === 'todo' &&
      entries[0].to === 'done' &&
      entries[1].field === 'sprint' &&
      !('from' in entries[1]) &&
      entries[1].to === 's1',
    'a change to status and sprint is two entries; nothing is recorded for a title',
  );
  assert(
    entriesForChange({ status: 'todo' }, { status: 'todo', points: undefined }, 'T').length === 0,
    'setting a field to what it already is records nothing',
  );
  const item: RequirementItem = {
    id: 'T-1',
    typeId: 'ticket',
    title: '',
    body: '',
    status: 'todo',
  };
  const changed = withHistory(item, { points: 5, history: [] }, 'T');
  assert(
    changed.points === 5 && changed.history?.length === 1 && changed.history[0].to === 5,
    'the change and its entry are one value; a history in the patch is ignored',
  );
  assert(withHistory(item, { title: 'New' }, 'T').history === undefined, 'no entry, no history');

  const many: ItemHistoryEntry[] = [
    { id: 'c', at: 'T', field: 'created' },
    ...Array.from({ length: MAX_HISTORY_ENTRIES + 5 }, (_, i) => ({
      id: `e${i}`,
      at: 'T',
      field: 'status' as const,
    })),
  ];
  const bounded = appendHistory(many, []);
  assert(
    bounded.length === MAX_HISTORY_ENTRIES &&
      bounded[0].field === 'created' &&
      bounded[bounded.length - 1].id === `e${MAX_HISTORY_ENTRIES + 4}`,
    'a very long history loses its oldest entries, but not that it was created',
  );

  const parsed = parseItemHistory([
    { id: 'b', at: '2026-03-02T10:00:00.000Z', field: 'status', from: 'todo', to: 'done' },
    { id: 'a', at: '2026-03-01T10:00:00.000Z', field: 'sprint', to: 's1', reason: 'bug' },
    { id: 'a', at: '2026-03-01T10:00:00.000Z', field: 'sprint' },
    { id: 'x', at: 'never', field: 'status' },
    { id: 'y', at: '2026-03-01T10:00:00.000Z', field: 'mood' },
    { id: 'z', at: '2026-03-03T10:00:00.000Z', field: 'sprint', reason: 'whim' },
    'text',
  ]);
  assert(
    parsed?.map((entry) => entry.id).join() === 'a,b,z',
    'a history from a file is validated and put in the order things happened',
  );
  assert(parsed![0].reason === 'bug' && !('reason' in parsed![2]), 'a reason has to be one');
  assert(parseItemHistory([]) === undefined && parseItemHistory('x') === undefined, 'or nothing');
}

// === Working days ===
{
  assert(workDaysBetween(march(2, 0), march(3, 0), team) === 1, 'a whole weekday is one');
  assert(
    Math.abs(workDaysBetween(march(6, 18), march(9, 9), team) - 0.625) < 1e-9,
    'Friday evening to Monday morning is a few hours, not three days',
  );
  assert(workDaysBetween(march(7, 0), march(9, 0), team) === 0, 'a weekend is nothing');
  const withDayOff: TeamDocument = {
    ...team,
    settings: {
      ...team.settings,
      extraDaysOff: [{ id: 'x', date: '2026-03-03', name: 'Retreat', isHalfDay: false }],
    },
  };
  assert(workDaysBetween(march(2, 0), march(5, 0), withDayOff) === 2, 'nor is a team day off');
  const away = {
    id: 'm',
    name: 'M',
    ptoSpans: [
      {
        id: 'p',
        startDate: '2026-03-03',
        endDate: '2026-03-03',
        startHalfDay: 'full' as const,
        endHalfDay: 'full' as const,
      },
    ],
  };
  assert(
    workDaysBetween(march(2, 0), march(5, 0), team, away) === 2,
    "a person's time off is not counted against them",
  );
  assert(workDaysBetween(march(5), march(4), team) === 0, 'backward is nothing');
  assert(
    formatRetroDays(0) === '0' &&
      formatRetroDays(0.1) === '< 0.5' &&
      formatRetroDays(1.3) === '1.5' &&
      formatRetroDays(2) === '2',
    'days are shown to the half day',
  );
}

// === A sprint, as it happened ===
function play(store: ReturnType<typeof createLocalRequirementsStore>) {
  const ticket = (points?: number) => {
    const id = store.addItem('ticket');
    if (points !== undefined) store.updateItem(id, { points });
    return id;
  };
  // Planned the week before.
  at(-1);
  const t1 = ticket(3);
  const t2 = ticket(3);
  const t3 = ticket(3);
  store.updateItems([t1, t2, t3].map((id) => ({ id, patch: { sprintId: 's1' } })));
  // T2 is picked up before the sprint starts.
  at(-1, 14);
  store.updateItem(t2, { status: 'in-progress' });
  // The first day: one more is added during planning. It is committed to.
  at(2, 10);
  const t4 = ticket(2);
  store.updateItem(t4, { sprintId: 's1' });
  // T1 through the workflow, with one trip back.
  at(2, 11);
  store.updateItem(t1, { status: 'in-progress' });
  at(4, 11);
  store.updateItem(t1, { status: 'in-review' });
  at(5, 11);
  store.updateItem(t1, { status: 'in-progress' });
  at(6, 11);
  store.updateItem(t1, { status: 'done' });
  // A bug arrives mid-sprint, and is fixed within it.
  at(5, 15);
  const t5 = ticket(1);
  store.updateItem(t5, { sprintId: 's1' });
  const added = store.getSnapshot().items.find((i) => i.id === t5)!.history!;
  store.setItemHistoryReason(t5, added[added.length - 1].id, 'bug');
  at(9, 9);
  store.updateItem(t5, { status: 'in-progress' });
  at(10, 9);
  store.updateItem(t5, { status: 'done' });
  // T2 turns out to be bigger.
  at(6, 12);
  store.updateItem(t2, { points: 8 });
  // T3 is pushed to the next sprint.
  at(9, 10);
  store.updateItem(t3, { sprintId: 's2' });
  // Something else is slipped in, and nobody says why.
  at(10, 10);
  const t6 = ticket();
  store.updateItem(t6, { sprintId: 's1' });
  // And one is cancelled.
  at(11, 10);
  const t7 = ticket(5);
  store.updateItem(t7, { sprintId: 's1' });
  store.updateItem(t7, { status: 'cancelled' });
  return { t1, t2, t3, t4, t5, t6, t7 };
}

{
  const store = createLocalRequirementsStore(EMPTY);
  const ids = play(store);
  const requirements = store.getSnapshot();
  const scopes = retroScopes([pi]);
  assert(
    scopes.map((s) => `${s.kind}:${s.id}`).join() === 'pi:p1,sprint:s1,sprint:s2',
    'there is a retrospective for each program increment and each sprint',
  );
  const s1 = scopes[1];
  assert(s1.startDate === '2026-03-02' && s1.endDate === '2026-03-15', 'with its dates');
  assert(
    defaultRetroScope(scopes, '2026-03-05')?.id === 's1' &&
      defaultRetroScope(scopes, '2026-04-20')?.id === 's2' &&
      defaultRetroScope(scopes, '2026-01-01')?.id === 's1',
    'the one shown first is the sprint in progress, else the last finished, else the first',
  );

  const retro = computeRetrospective(s1, { requirements, team, now: march(20) });
  const of = (id: string) => retro.tickets.find((t) => t.item.id === id)!;
  assert(retro.state === 'finished' && retro.hasHistory, 'a finished sprint, with a history');
  assert(
    retro.committed.count === 4 && retro.pointsAtStart === 11,
    `committed: what was in by the end of the first day (${retro.committed.count}, ${retro.pointsAtStart} pts)`,
  );
  assert(of(ids.t4).committed && of(ids.t4).addedAt === undefined, 'the first day included');
  assert(
    retro.added.count === 3 && of(ids.t5).addedAt !== undefined && of(ids.t5).reason === 'bug',
    'added: what came in after it, with why',
  );
  assert(
    retro.reasons.map((r) => `${r.reason}:${r.count}`).join() === 'undefined:2,bug:1',
    'the reasons are counted, "no reason given" among them',
  );
  assert(
    of(ids.t6).addedEntryId !== undefined && of(ids.t6).reason === undefined,
    'an addition with no reason says which entry a reason would go on',
  );
  assert(
    retro.removed.count === 1 && of(ids.t3).removedAt !== undefined && !of(ids.t3).carriedOver,
    'removed: what was taken out before the end',
  );
  assert(
    retro.done.count === 2 && retro.done.points === 4,
    `done: what was finished (${retro.done.count}, ${retro.done.points} pts)`,
  );
  assert(retro.dropped.count === 1 && of(ids.t7).outcome === 'dropped', 'dropped is not done');
  assert(
    retro.carriedOver.count === 3 &&
      of(ids.t2).carriedOver &&
      of(ids.t4).carriedOver &&
      of(ids.t6).carriedOver,
    'carried over: what was still open in it when it ended',
  );
  assert(
    retro.addedAndDone.count === 1 && retro.addedAndDone.points === 1,
    'added and finished within the sprint is its own, good, number',
  );
  assert(retro.startedEarly.count === 1 && of(ids.t2).startedEarly, 'so is work started early');
  assert(
    retro.reestimated === 1 && of(ids.t2).pointsAtStart === 3 && of(ids.t2).pointsAtEnd === 8,
    'an estimate that changed after the start is counted',
  );
  assert(
    retro.pointsAtEnd === 14,
    `points at the end: what stayed and was not dropped (${retro.pointsAtEnd})`,
  );

  const time = (id: string) =>
    of(id)
      .time.map((t) => `${t.status.id}:${t.days}`)
      .join();
  assert(
    time(ids.t1) === 'in-progress:3,in-review:1' && of(ids.t1).returns === 1,
    `time in each status, and the trip back (${time(ids.t1)})`,
  );
  assert(time(ids.t5) === 'in-progress:1', 'a weekend in between is not counted');
  assert(
    time(ids.t2) === 'in-progress:10',
    `work under way all sprint is the sprint's working days (${time(ids.t2)})`,
  );
  assert(time(ids.t4) === '' && time(ids.t3) === '', 'no time for what was never started');
  assert(
    retro.timeByStatus.map((t) => `${t.status.id}:${t.days}`).join() ===
      'in-progress:14,in-review:1' && retro.returns === 1,
    'totaled for the sprint, in workflow order',
  );

  // Part-way through.
  const midway = computeRetrospective(s1, { requirements, team, now: march(5, 12) });
  assert(
    midway.state === 'running' &&
      midway.carriedOver.count === 0 &&
      midway.added.count === 0 &&
      midway.done.count === 0,
    'a running sprint is measured as far as now, and nothing is carried over yet',
  );
  assert(
    midway.tickets.find((t) => t.item.id === ids.t1)?.statusAtEnd.id === 'in-progress',
    'with each item where it was then',
  );
  const before = computeRetrospective(s1, { requirements, team, now: march(-3) });
  assert(before.state === 'upcoming', 'a sprint that has not begun says so');

  // The next sprint, and the program increment.
  const s2 = computeRetrospective(scopes[2], { requirements, team, now: march(40) });
  assert(
    s2.committed.count === 1 && s2.tickets[0].item.id === ids.t3,
    'work moved to the next sprint before it starts is committed there',
  );
  const whole = computeRetrospective(scopes[0], { requirements, team, now: march(40) });
  assert(
    whole.removed.count === 0 && whole.committed.count === 4 && whole.added.count === 3,
    'for the program increment, a move between its sprints is neither in nor out',
  );

  // Before anything was recorded.
  const unrecorded: RequirementsDocument = {
    ...EMPTY,
    items: [
      {
        id: 'T-1',
        typeId: 'ticket',
        title: 'Old',
        body: '',
        sprintId: 's1',
        status: 'in-progress',
      },
      {
        id: 'T-2',
        typeId: 'ticket',
        title: 'Done',
        body: '',
        sprintId: 's1',
        status: 'done',
        points: 2,
      },
      { id: 'REQ-1', typeId: 'requirement', title: 'Not work', body: '', sprintId: 's1' },
    ],
  };
  const old = computeRetrospective(s1, { requirements: unrecorded, team, now: march(20) });
  assert(
    !old.hasHistory && old.committed.count === 2 && old.added.count === 0 && old.done.count === 1,
    'with no history, what is in the sprint was committed, and is as it stands',
  );
  assert(old.timeByStatus.length === 0, 'and no time is claimed for what was not seen');
}

// === The same, kept collaboratively ===
{
  const doc = new Y.Doc();
  seedYjsRequirementsDoc(doc, EMPTY);
  const store = createYjsRequirementsStore(doc);
  const ids = play(store);
  const retro = computeRetrospective(retroScopes([pi])[1], {
    requirements: store.getSnapshot(),
    team,
    now: march(20),
  });
  assert(
    retro.committed.count === 4 &&
      retro.added.count === 3 &&
      retro.removed.count === 1 &&
      retro.done.count === 2 &&
      retro.carriedOver.count === 3 &&
      retro.tickets.find((t) => t.item.id === ids.t5)?.reason === 'bug',
    'a collaborative document records the same history',
  );

  // Two people changing one ticket at the same moment both leave a trace.
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  const theirs = createYjsRequirementsStore(other);
  at(12, 9);
  store.updateItem(ids.t4, { status: 'in-progress' });
  theirs.updateItem(ids.t4, { points: 13 });
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
  const merged = store.getSnapshot().items.find((i) => i.id === ids.t4)!;
  const fields = merged.history!.map((entry) => entry.field);
  assert(
    merged.status === 'in-progress' &&
      merged.points === 13 &&
      fields.filter((f) => f === 'status').length === 1 &&
      fields.filter((f) => f === 'points').length === 2,
    'two people changing one ticket at once each add their entry',
  );

  // Undoing a change takes its entry back.
  const undo = new Y.UndoManager([doc.getMap('items')]);
  const count = () => store.getSnapshot().items.find((i) => i.id === ids.t6)!.history!.length;
  const beforeChange = count();
  store.updateItem(ids.t6, { status: 'done' });
  const afterChange = count();
  undo.undo();
  assert(
    afterChange === beforeChange + 1 && count() === beforeChange,
    'undoing a change takes its entry back',
  );
}

// === What was deprioritized ===
{
  const entry = (id: string, day: number, field: string, change: Record<string, unknown>) => ({
    id,
    at: iso(march(day)),
    field,
    ...change,
  });
  const ticket = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    typeId: 'ticket',
    title: id,
    body: '',
    sprintId: 's1',
    points: 2,
    ...extra,
  });
  const requirements = {
    ...EMPTY,
    items: [
      {
        id: 'D-EPIC',
        typeId: 'epic',
        title: 'Set aside',
        body: '',
        scope: 'deprioritized',
        history: [entry('a', 6, 'scope', { to: 'deprioritized' })],
      },
      // Follows the epic, and is still in the sprint.
      ticket('D-1'),
      // Marked, but nobody recorded when.
      ticket('D-2', { scope: 'deprioritized' }),
      // Marked after the sprint was over.
      ticket('D-3', {
        scope: 'deprioritized',
        history: [entry('a', 25, 'scope', { to: 'deprioritized' })],
      }),
      // Follows the epic, and was moved out for it.
      ticket('D-4', {
        sprintId: undefined,
        history: [
          entry('a', -2, 'created', {}),
          entry('b', -2, 'sprint', { to: 's1' }),
          entry('c', 8, 'sprint', { from: 's1' }),
        ],
      }),
      ticket('D-5'),
    ],
    relationships: [
      { id: 'r1', typeId: 'parent-of', fromItemId: 'D-EPIC', toItemId: 'D-1' },
      { id: 'r2', typeId: 'parent-of', fromItemId: 'D-EPIC', toItemId: 'D-4' },
    ],
  } as RequirementsDocument;
  const s1 = retroScopes([pi])[1];
  const after = computeRetrospective(s1, { requirements, team, now: march(20) });
  const marked = (retro: typeof after) =>
    retro.tickets
      .filter((t) => t.deprioritized)
      .map((t) => t.item.id)
      .join();
  assert(
    marked(after) === 'D-1,D-4' && after.deprioritized.count === 2,
    `work set aside during the sprint is counted, moved out or not; a mark made after it ended is not (${marked(after)})`,
  );
  const followed = after.tickets.find((t) => t.item.id === 'D-1')!.deprioritized!;
  assert(
    followed.label === 'Deprioritized with D-EPIC' && followed.at === iso(march(6)),
    'a ticket that follows its epic says so, and when the epic was marked',
  );
  assert(
    after.tickets.find((t) => t.item.id === 'D-4')!.removedAt !== undefined,
    'one moved out for it is still shown as removed',
  );
  const during = computeRetrospective(s1, { requirements, team, now: march(10) });
  assert(
    marked(during) === 'D-1,D-2,D-4',
    `while the sprint runs, a mark with no time recorded counts as it stands (${marked(during)})`,
  );
}

setHistoryClock();
if (failures > 0) console.error(`${failures} failure(s)`);
