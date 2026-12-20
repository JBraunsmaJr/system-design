/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/planningPoker.verify.ts
 */
import { DEFAULT_WORKFLOW } from '../requirements/workflow';
import {
  ALL_WORK_SCOPE,
  BACKLOG_SCOPE,
  estimationOrder,
  estimationQueue,
  estimationScopes,
  everyoneVoted,
  itemsInScope,
  myVote,
  NO_SESSION,
  parsePoker,
  programIncrementScope,
  type PokerPerson,
  type PokerVote,
  samePoker,
  summarizeVotes,
} from './planningPoker';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry';
import type { RequirementsDocument } from '../requirements/requirementsTypes';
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

const people = (...votes: (PokerVote | null)[]): PokerPerson[] =>
  votes.map((value, index) => ({
    userId: `u${index}`,
    name: `P${index}`,
    me: index === 0,
    host: index === 0,
    voted: value !== null,
    value,
  }));

// === What the store sent ===
{
  assert(parsePoker(null) === null, 'nothing is not a session');
  assert(parsePoker({ live: 'yes', people: [] }) === null, 'nor is something of another shape');
  assert(parsePoker({ live: false, people: [] }) === NO_SESSION, 'no session is the one value');
  const parsed = parsePoker({
    live: true,
    itemId: 'TICKET-1',
    round: 2,
    revealed: false,
    decided: null,
    joined: true,
    hosting: true,
    scopeId: 'pi:1',
    people: [
      { userId: 'a', name: 'Ada', me: true, host: true, voted: true, value: 5 },
      { userId: 'b', name: null, me: false, voted: true, value: null },
      { userId: 'c', name: '  ', me: false, voted: false, value: 'eleven' },
    ],
  });
  assert(
    parsed !== null && parsed.itemId === 'TICKET-1' && parsed.round === 2 && parsed.joined,
    'a session is read',
  );
  assert(parsed!.people[0].value === 5 && myVote(parsed!) === 5, "with this person's own vote");
  assert(
    parsed!.hosting &&
      parsed!.people[0].host &&
      !parsed!.people[1].host &&
      parsed!.scopeId === 'pi:1',
    'who hosts, and which queue the team is going through',
  );
  assert(
    parsed!.people[1].voted && parsed!.people[1].value === null,
    'and that someone else voted, without what',
  );
  assert(
    parsed!.people[1].name === 'Someone' && parsed!.people[2].name === 'Someone',
    'someone with no name is still someone',
  );
  assert(parsed!.people[2].value === null, 'a vote that is not a vote is dropped');
  assert(
    parsePoker({ live: true, people: [{ name: 'No id' }] }) === null,
    'a person with no id makes the whole reply untrustworthy',
  );
  assert(samePoker(parsed, parsePoker(JSON.parse(JSON.stringify(parsed)))), 'equal by content');
  assert(!samePoker(parsed, { ...parsed!, revealed: true }), 'and different when anything differs');
}

// === The spread ===
{
  const none = summarizeVotes(people(null, null));
  assert(none.voted === 0 && none.suggestion === null && none.average === null, 'no votes yet');

  const agreed = summarizeVotes(people(5, 5, 5));
  assert(
    agreed.isConsensus && agreed.suggestion === 5 && agreed.average === 5,
    'everyone on one number is consensus, and that number is offered',
  );
  assert(!summarizeVotes(people(5)).isConsensus, 'one vote is not a consensus');
  assert(
    !summarizeVotes(people(5, 5, '?')).isConsensus,
    'nor is agreement among those who could say, with someone who could not',
  );

  const majority = summarizeVotes(people(3, 5, 5, 13));
  assert(
    majority.suggestion === 5 && majority.low === 3 && majority.high === 13,
    'otherwise the number most people chose is offered',
  );
  assert(majority.average === 6.5, 'the average is to one decimal place');

  const split = summarizeVotes(people(5, 8));
  assert(
    split.suggestion === 8,
    'with no favorite, the card nearest the average - the higher on a tie',
  );
  assert(summarizeVotes(people(1, 2, 13)).suggestion === 5, 'nearest the average: 5.3 is a 5');
  assert(summarizeVotes(people(2, 3)).suggestion === 3, 'and 2.5 rounds up to a 3');

  const unsure = summarizeVotes(people(3, '?', null));
  assert(
    unsure.voted === 2 && unsure.unsure === 1 && unsure.numbers.join() === '3',
    '"?" is a vote but not a number; not voting is neither',
  );
  const allUnsure = summarizeVotes(people('?', '?'));
  assert(allUnsure.suggestion === null && allUnsure.unsure === 2, 'all "?" suggests nothing');
  assert(
    summarizeVotes(people(8, 2, 5)).numbers.join() === '2,5,8',
    'the numbers come back lowest first',
  );
}

// === Who has voted ===
{
  assert(everyoneVoted(people(1, '?')), 'everyone, "?" included');
  assert(!everyoneVoted(people(1, null)), 'not while someone is thinking');
  assert(!everyoneVoted([]), 'and not when nobody is there');
}

// === What there is to estimate, and in what order ===
{
  const ticket = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    typeId: 'ticket',
    title: id,
    body: '',
    ...extra,
  });
  const parentOf = (fromItemId: string, toItemId: string) => ({
    id: `${fromItemId}>${toItemId}`,
    typeId: 'parent-of',
    fromItemId,
    toItemId,
  });
  const blocks = (fromItemId: string, toItemId: string) => ({
    id: `${fromItemId}!${toItemId}`,
    typeId: 'blocks',
    fromItemId,
    toItemId,
  });
  const doc: RequirementsDocument = {
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    items: [
      ticket('T-1', { sprintId: 's1' }),
      ticket('T-2', { sprintId: 's1' }),
      { id: 'EPIC-A', typeId: 'epic', title: 'A', body: '' },
      ticket('T-3', { sprintId: 's2' }),
      { id: 'EPIC-B', typeId: 'epic', title: 'B', body: '' },
      ticket('T-4', { sprintId: 's1', points: 5 }),
      ticket('T-5', { sprintId: 's1', status: 'done' }),
      ticket('T-6'),
      ticket('T-7', { sprintId: 'other' }),
      { id: 'REQ-1', typeId: 'requirement', title: 'Not work', body: '' },
    ],
    relationships: [
      parentOf('EPIC-B', 'T-1'),
      parentOf('EPIC-A', 'T-2'),
      parentOf('EPIC-A', 'T-3'),
      parentOf('EPIC-B', 'T-4'),
      // T-3 has to be done before T-2, though T-2 comes first in the epic.
      blocks('T-3', 'T-2'),
    ],
    nextSequence: {},
  };
  const pi: ProgramIncrement = {
    id: 'p1',
    name: 'PI One',
    startDate: '2026-07-13',
    sprints: [
      { id: 's1', name: 'S1', durationDays: 14 },
      { id: 's2', name: 'S2', durationDays: 14 },
    ],
  };
  const ids = (items: { id: string }[]) => items.map((item) => item.id).join();

  const scopes = estimationScopes([pi]);
  assert(
    ids(scopes) === `${programIncrementScope('p1')},${BACKLOG_SCOPE},${ALL_WORK_SCOPE}` &&
      scopes[0].label === 'PI One',
    'there is a queue for each program increment, for the backlog, and for everything',
  );

  const inPi = itemsInScope(doc, [pi], programIncrementScope('p1'), DEFAULT_WORKFLOW);
  assert(
    ids(inPi) === 'T-3,T-2,T-1,T-4',
    `a program increment's open work, an epic's together and a blocker before what it blocks (${ids(inPi)})`,
  );
  assert(
    ids(itemsInScope(doc, [pi], BACKLOG_SCOPE, DEFAULT_WORKFLOW)) === 'T-6',
    'the backlog is what is in no sprint',
  );
  assert(
    ids(itemsInScope(doc, [pi], ALL_WORK_SCOPE, DEFAULT_WORKFLOW)) === 'T-3,T-2,T-1,T-4,T-6,T-7',
    'everything: the epics in order, then work under no epic; never finished work or non-work',
  );
  assert(
    ids(itemsInScope(doc, [pi], 'pi:deleted', DEFAULT_WORKFLOW)) ===
      ids(itemsInScope(doc, [pi], ALL_WORK_SCOPE, DEFAULT_WORKFLOW)),
    'a program increment that is gone falls back to everything',
  );

  const looped = {
    ...doc,
    relationships: [...doc.relationships, blocks('T-2', 'T-3')],
  };
  assert(
    ids(estimationOrder(looped, inPi)) === 'T-3,T-2,T-1,T-4',
    'items that block each other in a circle are still all there, once each',
  );

  // Stepping through.
  const start = estimationQueue(inPi, null, DEFAULT_WORKFLOW);
  assert(
    start.next?.id === 'T-3' && start.previous === null && start.remaining === 3,
    'with nothing on the table, next is the first item with no estimate',
  );
  const middle = estimationQueue(inPi, 'T-2', DEFAULT_WORKFLOW);
  assert(
    middle.previous?.id === 'T-3' && middle.next?.id === 'T-1',
    'from an item, back and on are its neighbors',
  );
  const last = estimationQueue(inPi, 'T-1', DEFAULT_WORKFLOW);
  assert(last.next === null && last.remaining === 3, 'on skips what already has an estimate');
  assert(estimationQueue(inPi, 'T-4', DEFAULT_WORKFLOW).previous?.id === 'T-1', 'back does not');
  // T-2 has just been given points.
  const pointed = inPi.map((item) => (item.id === 'T-2' ? { ...item, points: 3 } : item));
  const after = estimationQueue(pointed, 'T-2', DEFAULT_WORKFLOW);
  assert(
    after.next?.id === 'T-1' && after.remaining === 2,
    'once the item on the table has its points, next is still the one after it',
  );
  assert(
    estimationQueue(pointed, 'T-1', DEFAULT_WORKFLOW).previous?.id === 'T-2' &&
      estimationQueue(pointed, 'T-3', DEFAULT_WORKFLOW).next?.id === 'T-1',
    'it can be stepped back to, and is passed over going on',
  );
  assert(
    estimationQueue(inPi, 'ELSEWHERE', DEFAULT_WORKFLOW).next?.id === 'T-3',
    'an item from outside the queue leads to its start',
  );
}

if (failures > 0) console.error(`${failures} failure(s)`);
