/**
 * Checks for scrum mode's rules (scrum.ts): who is next and who is skipped,
 * both orders, what a ticket is waiting for, what changed since the last
 * scrum, and the notes that carry over.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/scrum.verify.ts
 */
import {
  type MergeRequestAnswer,
  type MergeRequestStatus,
  mergeRequestIssues,
  mergeRequestState,
} from '../requirements/mergeRequests';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes';
import type { ProgramIncrement } from './programIncrements';
import {
  computeScrumBoard,
  earlierNotes,
  issueTotals,
  lastScrumAt,
  nextPerson,
  notesAsMarkdown,
  openNotes,
  orderForTeam,
  previousPerson,
  previousWorkingDay,
  reorderRemaining,
  type ScrumTicket,
  startingOrder,
  stuckTickets,
  ticketsOf,
  timeInStatus,
  timeOffOn,
  WRAP_UP,
} from './scrum';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument, type TeamMember } from './teamTypes';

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
      { id: 's3', name: 'Sprint 3', durationDays: 14 },
    ],
  },
];
const person = (id: string, extra: Partial<TeamMember> = {}): TeamMember => ({
  id,
  name: id,
  ptoSpans: [],
  ...extra,
});
const team: TeamDocument = {
  ...EMPTY_TEAM_DOCUMENT,
  members: ['ada', 'bo', 'cy', 'di'].map((id) => person(id)),
  settings: { ...EMPTY_TEAM_DOCUMENT.settings, excludeUsHolidays: false },
};
const { members } = team;
const TODAY = '2026-01-22'; // a Thursday, in s2
const at = (iso: string) => new Date(iso).toISOString();
const item = (id: string, extra: Partial<RequirementItem> = {}): RequirementItem =>
  ({
    id,
    typeId: 'ticket',
    title: id,
    body: '',
    status: 'in-progress',
    sprintId: 's2',
    assigneeId: 'ada',
    ...extra,
  }) as RequirementItem;
const documentOf = (
  items: RequirementItem[],
  relationships: { typeId: string; fromItemId: string; toItemId: string }[] = [],
): RequirementsDocument =>
  ({
    items,
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    relationships: relationships.map((rel, index) => ({ id: `r-${index}`, ...rel })),
    nextSequence: {},
  }) as unknown as RequirementsDocument;
const board = (
  requirements: RequirementsDocument,
  extra: Partial<Parameters<typeof computeScrumBoard>[0]> = {},
) =>
  computeScrumBoard({
    requirements,
    programIncrements: pis,
    team,
    today: TODAY,
    now: Date.parse(at(`${TODAY}T09:00:00`)),
    since: Date.parse(at('2026-01-21T09:00:00')),
    ...extra,
  });
const labels = (ticket: ScrumTicket | undefined) =>
  (ticket?.issues ?? []).map((issue) => issue.label).join('; ');

// --- Whose turn -----------------------------------------------------------------
{
  const order = ['ada', 'bo', 'cy', 'di'];
  const none = () => false;
  assert(nextPerson(order, null, new Set(), none) === 'ada', 'it begins with the first');
  assert(nextPerson(order, 'ada', new Set(['ada']), none) === 'bo', 'then goes in order');
  assert(
    nextPerson(order, 'cy', new Set(['cy', 'di']), none) === 'ada',
    'someone passed over by a jump is come back to',
  );
  assert(
    nextPerson(order, 'ada', new Set(['ada']), (id) => id === 'bo') === 'cy',
    'someone who is skipped is passed by',
  );
  assert(
    nextPerson(order, 'di', new Set(['ada', 'bo', 'cy']), none) === null,
    'with nobody left there is no next, whoever is up now not being it',
  );
  assert(nextPerson([], null, new Set(), none) === null, 'nor on an empty team');
  assert(previousPerson(order, 'cy', none) === 'bo', 'back is the one before, gone or not');
  assert(previousPerson(order, 'cy', (id) => id === 'bo') === 'ada', 'past anyone skipped');
  assert(previousPerson(order, 'ada', none) === null, 'and nowhere from the first');
  assert(previousPerson(order, WRAP_UP, none) === 'di', 'from the wrap-up it is the last');
}

// --- Both orders ------------------------------------------------------------------
{
  const ids = members.map((member) => member.id);
  assert(
    startingOrder(members, false, TODAY).join() === ids.join(),
    'the team order is the team’s',
  );
  const shuffledToday = startingOrder(members, true, TODAY);
  assert(
    shuffledToday.join() === startingOrder(members, true, TODAY).join() &&
      [...shuffledToday].sort().join() === [...ids].sort().join(),
    'a shuffle is the same for everyone who looks that day, and has everyone in it',
  );
  const days = Array.from(
    { length: 20 },
    (_, day) => `2026-03-${String(day + 1).padStart(2, '0')}`,
  );
  assert(
    new Set(days.map((day) => startingOrder(members, true, day).join())).size > 5,
    'and differs from day to day',
  );
  const partway = reorderRemaining(
    ['cy', 'ada', 'bo', 'di'],
    new Set(['cy', 'ada']),
    members,
    true,
  );
  assert(
    partway.slice(0, 2).join() === 'cy,ada' && partway.slice(2).join() === 'di,bo',
    'shuffling partway moves only people who have not gone, and does move them',
  );
  assert(
    reorderRemaining(['di', 'cy', 'bo', 'ada'], new Set(['di']), members, false).join() ===
      'di,ada,bo,cy',
    'as does going back to the team’s order',
  );
  assert(
    orderForTeam(['di', 'gone-away', 'ada', 'di'], members).join() === 'di,ada,bo,cy',
    'someone who left the team is not in a saved order, and someone who joined comes last',
  );
}

// --- Days -------------------------------------------------------------------------
{
  const span = { id: 'p', startDate: TODAY, endDate: TODAY, endHalfDay: 'full' as const };
  const off = person('x', { ptoSpans: [{ ...span, startHalfDay: 'full' }] });
  const half = person('y', { ptoSpans: [{ ...span, startHalfDay: 'morning' }] });
  assert(
    timeOffOn(off, TODAY) === 1 &&
      timeOffOn(half, TODAY) === 0.5 &&
      timeOffOn(off, '2026-01-23') === 0,
    'a day off, half of one, and none',
  );
  assert(previousWorkingDay('2026-01-26', team) === '2026-01-23', 'before a Monday is a Friday');
  const settings = {
    ...team.settings,
    excludeUsHolidays: true,
    extraDaysOff: [{ id: 'e', name: 'Offsite', date: '2026-01-16' }],
  };
  assert(
    previousWorkingDay('2026-01-20', { ...team, settings }) === '2026-01-15',
    'past a holiday, a weekend and a team day off',
  );
  const round = (date: string) => ({
    date,
    startedAt: at(`${date}T09:15:00`),
    order: [],
    gone: [],
    current: null,
  });
  assert(
    lastScrumAt([round('2026-01-20'), round('2026-01-14'), round(TODAY)], TODAY, team) ===
      Date.parse(at('2026-01-20T09:15:00')),
    'the last scrum is the one before today’s',
  );
  assert(
    lastScrumAt([round(TODAY)], TODAY, team) === new Date(2026, 0, 21).getTime(),
    'and before there was one, the start of the last working day',
  );
}

// --- Whose tickets ----------------------------------------------------------------
{
  const shown = board(
    documentOf([
      item('T-1'),
      item('T-2', { status: 'done' }),
      item('T-3', { sprintId: 's1' }),
      item('T-4', { sprintId: 's1', status: 'done' }),
      item('T-5', { sprintId: 's3' }),
      item('T-6', { sprintId: undefined }),
      item('T-7', { assigneeId: undefined }),
      item('T-8', { assigneeId: 'left-the-team' }),
      item('T-9', { assigneeId: undefined, status: 'done' }),
      item('T-10', { sprintId: 's1', scope: 'deprioritized' }),
      item('T-11', { scope: 'deprioritized' }),
    ]),
  );
  const mine = ticketsOf(shown, 'ada');
  assert(
    mine.map((ticket) => ticket.item.id).join() === 'T-1,T-2,T-3,T-11',
    'someone has their tickets of the sprint, and those unfinished from an earlier one',
  );
  assert(
    mine[2].leftOverFrom === 'Sprint 1' && labels(mine[2]) === 'Left over from Sprint 1',
    'which say where they are from',
  );
  assert(
    mine[3].deprioritized && mine[3].issues.length === 0,
    'deprioritized work is shown as that and waits for nothing',
  );
  assert(
    shown.unassigned.map((ticket) => ticket.item.id).join() === 'T-7,T-8',
    'open tickets of nobody on the team are kept for the wrap-up',
  );
  assert(ticketsOf(shown, 'bo').length === 0, 'and someone with none has none');
  assert(shown.sprints.map((sprint) => sprint.id).join() === 's2', 'the sprint is the running one');
}
{
  const second = {
    ...pis[0],
    id: 'pi-2',
    sprints: [{ id: 'z1', name: 'Other', durationDays: 40 }],
  };
  const both = board(documentOf([item('T-1'), item('T-2', { sprintId: 'z1' })]), {
    programIncrements: [...pis, second],
  });
  assert(
    both.sprints.length === 2 && ticketsOf(both, 'ada').length === 2,
    'with two sprints running, both are shown',
  );
  const early = board(documentOf([item('T-1', { sprintId: 's1' }), item('T-2')]), {
    today: '2026-01-02',
  });
  assert(
    early.sprints.length === 0 &&
      early.upcoming?.id === 's1' &&
      ticketsOf(early, 'ada').length === 1,
    'with none running, the next one is',
  );
  const over = board(documentOf([item('T-1')]), { today: '2026-06-01' });
  assert(
    over.upcoming === null && ticketsOf(over, 'ada')[0]?.leftOverFrom === 'Sprint 2',
    'and after the last, what it left unfinished',
  );
}

// --- What a ticket is waiting for ---------------------------------------------------
const calm: MergeRequestStatus = {
  state: 'opened',
  draft: false,
  pipeline: 'passed',
  conflicts: false,
  mergeable: true,
  unresolvedThreads: 0,
  changesRequestedBy: [],
  approvalsLeft: 0,
};
{
  const say = (status: Partial<MergeRequestStatus>) =>
    mergeRequestIssues({ ...calm, ...status })
      .map((issue) => issue.label)
      .join('; ');
  assert(say({}) === '' && mergeRequestState(calm) === 'Ready to merge', 'nothing: ready to merge');
  assert(
    say({
      approvalsLeft: 2,
      unresolvedThreads: 1,
      changesRequestedBy: ['Sam', 'Jo', 'Al'],
      conflicts: true,
      pipeline: 'failed',
    }) ===
      'Pipeline failed; Merge conflicts; Changes requested by Sam and 2 others; 1 unresolved thread; Needs 2 more approvals',
    'everything, worst first',
  );
  assert(say({ draft: true, approvalsLeft: 1 }) === '', 'a draft is not waiting for approval');
  assert(say({ approvalsLeft: null }) === '', 'nor is one GitLab says nothing about');
  assert(
    say({ state: 'merged', unresolvedThreads: 3 }) === '',
    'and a merged one waits for nothing',
  );
  assert(
    mergeRequestState({ ...calm, mergeable: false }) === 'Open',
    'one GitLab would not merge is not called ready',
  );
}
{
  const url = (n: number) => `https://gitlab.example/a/b/-/merge_requests/${n}`;
  const links = (...ns: number[]) => ns.map((n) => ({ id: `l-${n}`, url: url(n) }));
  const answers = new Map<string, MergeRequestAnswer>(
    (
      [
        [1, { ...calm, pipeline: 'failed', unresolvedThreads: 2 }],
        [2, { ...calm, state: 'merged' }],
        [3, calm],
        [4, { ...calm, unresolvedThreads: 3 }],
      ] as [number, MergeRequestStatus][]
    ).map(([n, status]) => [url(n), { url: url(n), status }]),
  );
  answers.set(url(5), { url: url(5), status: null, problem: 'unreachable' });
  const shown = board(
    documentOf(
      [
        item('T-1', { links: links(4) }),
        item('T-2', { links: links(1) }),
        item('T-3', { links: links(2) }),
        item('T-4', { links: links(2, 3) }),
        item('T-5', { links: links(2), status: 'done' }),
        item('T-6', { links: links(5) }),
        item('T-7'),
        item('T-8', { assigneeId: 'bo' }),
        item('T-9', { assigneeId: 'bo', status: 'done' }),
      ],
      [
        { typeId: 'blocks', fromItemId: 'T-8', toItemId: 'T-7' },
        { typeId: 'blocks', fromItemId: 'T-9', toItemId: 'T-6' },
      ],
    ),
    { mergeRequests: answers },
  );
  const mine = ticketsOf(shown, 'ada');
  const by = (id: string) => labels(mine.find((ticket) => ticket.item.id === id));
  assert(by('T-3') === 'Merged, but the ticket is still open', 'merged but still open is said');
  assert(by('T-4') === '', 'not while another merge request is open');
  assert(by('T-5') === '', 'nor once the ticket is done');
  assert(by('T-6') === '', 'no answer, and a finished blocker, are not reasons');
  assert(by('T-7') === 'Blocked by T-8', 'an unfinished blocker is, in the same sprint too');
  assert(
    stuckTickets(mine)
      .map((ticket) => ticket.item.id)
      .join() === 'T-2,T-7,T-1,T-3',
    'what is stuck comes with what cannot go on first, and leaves out what is fine',
  );
  assert(
    issueTotals(mine)
      .map((total) => `${total.label} ${total.count}`)
      .join('; ') ===
      'Blocked 1; Pipelines failed 1; Unresolved threads 5; Merged but still open 1',
    'the totals add the threads up and count the rest',
  );
}

// --- Since the last scrum -------------------------------------------------------------
{
  const move = (when: string, from: string, to: string) => ({
    id: `h-${when}`,
    at: at(when),
    field: 'status' as const,
    from,
    to,
  });
  const changes = (extra: Partial<RequirementItem>) =>
    ticketsOf(board(documentOf([item('T-1', extra)])), 'ada')[0].changes.join('; ');
  assert(changes({}) === '', 'nothing recorded, nothing changed');
  assert(
    changes({
      status: 'in-review',
      history: [
        move('2026-01-20T10:00:00', 'backlog', 'todo'),
        move('2026-01-21T10:00:00', 'todo', 'in-progress'),
        move('2026-01-21T15:00:00', 'in-progress', 'in-review'),
      ],
    }) === 'To Do → In Review',
    'several moves are one, from the first to the last, and older ones are left out',
  );
  assert(
    changes({
      history: [
        move('2026-01-21T10:00:00', 'in-progress', 'in-review'),
        move('2026-01-21T11:00:00', 'in-review', 'in-progress'),
      ],
    }) === '',
    'there and back is no change',
  );
  const added = { id: 'h-s', at: at('2026-01-21T12:00:00'), field: 'sprint' as const };
  assert(
    changes({ history: [{ ...added, from: 's1', to: 's2' }] }) === 'Added to the sprint',
    'one moved into the sprint says so',
  );
  assert(
    changes({
      history: [{ id: 'h-c', at: at('2026-01-21T12:00:00'), field: 'created' as const }],
    }) === 'Added to the sprint',
    'as does one made in it',
  );
  assert(
    changes({
      history: [
        { ...added, from: 's2' },
        { ...added, id: 'h-t', at: at('2026-01-21T13:00:00'), to: 's2' },
      ],
    }) === '',
    'and one taken out and put back does not',
  );
  const since = (when: string) =>
    timeInStatus(
      ticketsOf(
        board(documentOf([item('T-1', { history: [move(when, 'todo', 'in-progress')] })])),
        'ada',
      )[0],
    );
  assert(
    since('2026-01-16T09:00:00') === 'In Progress for 4 days',
    'time in a status is in working days: a Friday to a Thursday is four',
  );
  assert(since(`${TODAY}T08:00:00`) === 'In Progress for less than a day', 'and can be short');
}

// --- Notes ----------------------------------------------------------------------------
{
  const notes = [
    { id: 'a', text: 'Ask infra', createdAt: at('2026-01-19T09:00:00') },
    {
      id: 'b',
      text: 'Book a room',
      createdAt: at('2026-01-20T09:00:00'),
      doneAt: at('2026-01-21T09:00:00'),
    },
    { id: 'c', text: 'Two\n lines', createdAt: at('2026-01-21T09:00:00') },
  ];
  assert(
    openNotes(notes)
      .map((note) => note.id)
      .join() === 'c,a',
    'open notes carry over until checked off, newest first',
  );
  const earlier = earlierNotes(notes, (iso) => iso.slice(0, 10));
  assert(
    earlier.length === 1 && earlier[0].notes[0].id === 'b',
    'the checked-off ones are kept by day',
  );
  assert(
    notesAsMarkdown(openNotes(notes)) === '- [ ] Two lines\n- [ ] Ask infra',
    'and copied as a checklist',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
