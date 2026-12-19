/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/planningPoker.verify.ts
 */
import {
  everyoneVoted,
  itemsToEstimate,
  myVote,
  NO_SESSION,
  parsePoker,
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
    people: [
      { userId: 'a', name: 'Ada', me: true, voted: true, value: 5 },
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

// === What there is to estimate ===
{
  const doc: RequirementsDocument = {
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    items: [
      { id: 'TICKET-1', typeId: 'ticket', title: 'Estimated', body: '', points: 3 },
      { id: 'REQ-1', typeId: 'requirement', title: 'Not work', body: '' },
      { id: 'TICKET-2', typeId: 'ticket', title: 'Open', body: '' },
      { id: 'TICKET-3', typeId: 'ticket', title: 'Finished', body: '', status: 'done' },
      { id: 'TICKET-4', typeId: 'ticket', title: 'Also open', body: '', status: 'in-progress' },
    ],
    relationships: [],
    nextSequence: {},
  };
  assert(
    itemsToEstimate(doc)
      .map((item) => item.id)
      .join() === 'TICKET-2,TICKET-4,TICKET-1',
    'workable items that are not done, the ones with no estimate first',
  );
}

if (failures > 0) console.error(`${failures} failure(s)`);
