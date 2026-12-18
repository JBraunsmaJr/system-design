/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/boardPeopleFilter.verify.ts
 */
import {
  clearPeopleFilterKey,
  EVERYONE,
  isPeopleFilterActive,
  normalizeBoardPeopleFilter,
  peopleFilteredItemIds,
  togglePeopleFilterValue,
  type BoardPeopleFilter,
} from './boardPeopleFilter';
import { loadPlanBoardPrefs, savePlanBoardPrefs } from './planBoardPrefs';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import { UNASSIGNED_FILTER_VALUE } from '../requirements/requirementsFilter';
import type { RequirementsDocument } from '../requirements/requirementsTypes';
import type { TeamDocument } from './teamTypes';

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

const team: TeamDocument = {
  members: [
    { id: 'm-ana', name: 'Ana', ptoSpans: [] },
    { id: 'm-bo', name: 'Bo', ptoSpans: [] },
  ],
  settings: { defaultPointsPerDay: 1, excludeUsHolidays: false, extraDaysOff: [] },
};

// Ana champions Checkout, Bo champions Refunds, nobody champions Receipts.
const doc: RequirementsDocument = {
  itemTypes: BUILT_IN_ITEM_TYPES,
  categories: [],
  relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
  items: [
    { id: 'EPIC-1', typeId: 'epic', title: 'Checkout', body: '', championIds: ['m-ana'] },
    { id: 'EPIC-2', typeId: 'epic', title: 'Refunds', body: '', championIds: ['m-bo'] },
    { id: 'EPIC-3', typeId: 'epic', title: 'Receipts', body: '' },
    { id: 'TICKET-1', typeId: 'ticket', title: 'Card form', body: '', assigneeId: 'm-ana' },
    { id: 'TICKET-2', typeId: 'ticket', title: 'Refund job', body: '', assigneeId: 'm-ana' },
    { id: 'TICKET-3', typeId: 'ticket', title: 'Receipt email', body: '', assigneeId: 'm-bo' },
    { id: 'TICKET-4', typeId: 'ticket', title: 'Refund email', body: '' },
    // Assigned to someone who has since left the team.
    { id: 'TICKET-5', typeId: 'ticket', title: 'Card vault', body: '', assigneeId: 'm-gone' },
  ],
  relationships: [
    ['EPIC-1', 'TICKET-1'],
    ['EPIC-2', 'TICKET-2'],
    ['EPIC-3', 'TICKET-3'],
    ['EPIC-2', 'TICKET-4'],
    ['EPIC-1', 'TICKET-5'],
  ].map(([fromItemId, toItemId]) => ({
    id: `${fromItemId}>${toItemId}`,
    typeId: 'parent-of',
    fromItemId,
    toItemId,
  })),
  nextSequence: {},
};

const tickets = (filter: Partial<BoardPeopleFilter>) => {
  const ids = peopleFilteredItemIds({ ...EVERYONE, ...filter }, doc, team);
  if (ids === null) return 'all';
  return doc.items
    .filter((i) => i.typeId === 'ticket' && ids.has(i.id))
    .map((i) => i.id.replace('TICKET-', ''))
    .join(',');
};

// === No filter ===
{
  assert(!isPeopleFilterActive(EVERYONE), 'everyone is no filter');
  assert(peopleFilteredItemIds(EVERYONE, doc, team) === null, 'no filter narrows nothing');
  assert(tickets({}) === 'all', 'and is reported as such, not as a set of every id');
}

// === By assignee ===
{
  assert(tickets({ assigneeIds: ['m-ana'] }) === '1,2', "one person's cards");
  assert(tickets({ assigneeIds: ['m-ana', 'm-bo'] }) === '1,2,3', 'any of several people');
  assert(
    tickets({ assigneeIds: [UNASSIGNED_FILTER_VALUE] }) === '4,5',
    'unassigned includes work left with someone no longer on the team',
  );
  assert(
    tickets({ assigneeIds: ['m-gone'] }) === '',
    'someone no longer on the team has no cards, as in the Requirements view',
  );
  assert(tickets({ assigneeIds: ['m-bo', UNASSIGNED_FILTER_VALUE] }) === '3,4,5', 'a mix of both');
}

// === By champion ===
{
  assert(
    tickets({ championIds: ['m-ana'] }) === '1,5',
    "a champion's features: everything beneath their epics",
  );
  assert(tickets({ championIds: ['m-bo'] }) === '2,4', 'whoever the work is assigned to');
  assert(tickets({ championIds: ['m-ana', 'm-bo'] }) === '1,2,4,5', 'any of several champions');
  const ids = peopleFilteredItemIds({ ...EVERYONE, championIds: ['m-bo'] }, doc, team)!;
  assert(ids.has('EPIC-2') && !ids.has('EPIC-1'), 'the epics themselves are included');
}

// === Both ===
{
  assert(
    tickets({ assigneeIds: ['m-ana'], championIds: ['m-bo'] }) === '2',
    "an item has to pass both: Ana's work on Bo's feature",
  );
  assert(
    tickets({ assigneeIds: ['m-bo'], championIds: ['m-ana'] }) === '',
    'which can leave nothing',
  );
}

// === No team ===
{
  const ids = peopleFilteredItemIds({ ...EVERYONE, assigneeIds: ['m-ana'] }, doc, undefined);
  assert(ids !== null && ids.size === 0, 'without a team nobody is assigned anything');
}

// === Checking and unchecking ===
{
  let f = togglePeopleFilterValue(EVERYONE, 'assigneeIds', 'm-ana');
  assert(f.assigneeIds.join() === 'm-ana' && f.championIds.length === 0, 'checking adds');
  f = togglePeopleFilterValue(f, 'championIds', 'm-bo');
  f = togglePeopleFilterValue(f, 'assigneeIds', 'm-bo');
  assert(f.assigneeIds.join() === 'm-ana,m-bo', 'a second person joins the first');
  f = togglePeopleFilterValue(f, 'assigneeIds', 'm-ana');
  assert(f.assigneeIds.join() === 'm-bo', 'unchecking removes');
  f = clearPeopleFilterKey(f, 'assigneeIds');
  assert(
    f.assigneeIds.length === 0 && f.championIds.join() === 'm-bo',
    'clearing one list leaves the other',
  );
  assert(EVERYONE.assigneeIds.length === 0, 'the shared "everyone" value is never changed');
}

// === Stored values ===
{
  assert(normalizeBoardPeopleFilter(null) === EVERYONE, 'null is everyone');
  assert(normalizeBoardPeopleFilter('m-ana') === EVERYONE, 'a non-object is everyone');
  assert(
    normalizeBoardPeopleFilter({ assigneeIds: [], championIds: [] }) === EVERYONE,
    'two empty lists are everyone',
  );
  const mixed = normalizeBoardPeopleFilter({ assigneeIds: ['m-ana', 3, '', 'm-ana'] });
  assert(
    mixed.assigneeIds.join() === 'm-ana' && mixed.championIds.length === 0,
    'non-strings, blanks and repeats are dropped; a missing list is empty',
  );
}

// === Saved with the board's other preferences ===
{
  const entries = new Map<string, string>();
  (globalThis as unknown as { localStorage?: Storage }).localStorage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
    clear: () => entries.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  savePlanBoardPrefs('doc-1', { backlogCollapsed: true });
  savePlanBoardPrefs('doc-1', { people: { assigneeIds: ['m-ana'], championIds: ['m-bo'] } });
  const prefs = loadPlanBoardPrefs('doc-1');
  assert(
    prefs.people?.assigneeIds.join() === 'm-ana' && prefs.people.championIds.join() === 'm-bo',
    'the people filter round-trips',
  );
  assert(prefs.backlogCollapsed === true, 'alongside what was already saved');
  assert(loadPlanBoardPrefs('doc-2').people === undefined, 'per document');
  entries.set('system-design-editor:plan-board:bad', JSON.stringify({ people: 'ana' }));
  assert(loadPlanBoardPrefs('bad').people === EVERYONE, 'a malformed one becomes everyone');
}

if (failures > 0) console.error(`${failures} failure(s)`);
