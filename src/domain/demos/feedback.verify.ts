/**
 * Feedback on a demo: what an item is, and what is made of one that
 * arrives from outside.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/feedback.verify.ts
 */
import type { DemoBeat } from './demoBeats';
import {
  beatOfFeedback,
  cleanFeedbackText,
  describePlace,
  type FeedbackItem,
  MAX_FEEDBACK_TEXT,
  openCount,
  parseFeedbackItem,
  parseFeedbackItems,
  placeOfBeat,
  requirementFromFeedback,
  requirementTypeForFeedback,
} from './feedback';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const place = {
  demoId: 'demo-1',
  beatKey: 'seg-2:st-1',
  beatIndex: 3,
  demoTitle: 'Sign-in review',
  segmentTitle: 'Login flow',
  beatTitle: 'Validate',
  subject: { kind: 'scenario', scenarioId: 'sc-1', stepId: 'st-1', nodeIds: ['n1'] },
};
const item = {
  id: 'f1',
  text: 'The token step went by too fast.',
  author: { id: 'u1', name: 'Vic' },
  createdAt: '2026-05-01T10:00:00.000Z',
  place,
  status: 'open',
};

console.log('An item is checked before it is used...');
{
  const parsed = parseFeedbackItem({ ...item, mine: true, html: '<b>' });
  assert(
    JSON.stringify(parsed) === JSON.stringify(item),
    'an item is read as it was written, and nothing else that came with it is kept',
  );
  for (const [bad, why] of [
    [null, 'nothing'],
    [{ ...item, id: '' }, 'no id'],
    [{ ...item, text: '   ' }, 'no text'],
    [{ ...item, text: 7 }, 'text that is not text'],
    [{ ...item, place: { ...place, beatIndex: -1 } }, 'a place with a negative beat'],
    [{ ...item, place: null }, 'no place'],
    [{ ...item, createdAt: 'yesterday' }, 'a time that is not one'],
    [{ ...item, author: 'Vic' }, 'an author that is not a person'],
  ] as const) {
    assert(parseFeedbackItem(bad) === null, `${why} is not an item`);
  }
  const loose = parseFeedbackItem({
    ...item,
    text: `  ${'x'.repeat(MAX_FEEDBACK_TEXT + 50)}`,
    author: { name: '' },
    status: 'archived',
    requirementId: 12,
    place: { ...place, beatTitle: 'y'.repeat(999), subject: { kind: 'made-up' } },
  });
  assert(
    loose?.text.length === MAX_FEEDBACK_TEXT &&
      loose.author.name === 'Someone' &&
      !('id' in loose.author) &&
      loose.status === 'open' &&
      !('requirementId' in loose) &&
      loose.place.beatTitle.length === 200 &&
      loose.place.subject === null,
    'what can be made sense of is kept, cut to size; the rest falls back or is dropped',
  );
  assert(
    cleanFeedbackText('  hello \n') === 'hello' && cleanFeedbackText(' \n ') === null,
    'text is trimmed, and nothing but space is not feedback',
  );
  const list = parseFeedbackItems([
    { ...item, id: 'b', createdAt: '2026-05-02T00:00:00.000Z' },
    'junk',
    { ...item, id: 'a', createdAt: '2026-05-02T00:00:00.000Z' },
    { ...item, id: 'c', createdAt: '2026-05-01T00:00:00.000Z', status: 'resolved' },
    { ...item, id: 'a', text: 'again' },
  ]);
  assert(
    list.map((entry) => entry.id).join() === 'c,a,b',
    'a list is oldest first, then by id, without what is malformed or repeated',
  );
  assert(openCount(list) === 2, 'and the open ones are counted');
  assert(parseFeedbackItems({}).length === 0, 'something that is not a list is no feedback');
}

console.log('Where it was raised...');
{
  const demo = { id: 'demo-1', title: 'Sign-in review' };
  const base = { index: 3, segmentId: 'seg-2', segmentIndex: 1, narration: '' };
  const step = {
    ...base,
    kind: 'scenario',
    key: 'seg-2:st-1',
    segmentTitle: 'Login flow',
    title: 'Validate',
    scenario: { id: 'sc-1' },
    step: { id: 'st-1', focusNodeIds: ['n1', 'n2'] },
  } as unknown as DemoBeat;
  const at = placeOfBeat(demo, step);
  assert(
    at.demoId === 'demo-1' && at.beatKey === 'seg-2:st-1' && at.beatIndex === 3,
    'feedback is pinned to the demo and the beat, by id',
  );
  assert(
    at.subject?.kind === 'scenario' &&
      at.subject.stepId === 'st-1' &&
      at.subject.nodeIds.join() === 'n1,n2',
    'and to what the beat showed: the scenario step and the nodes it highlighted',
  );
  assert(
    describePlace(at) === 'Sign-in review › Login flow › Validate',
    'and remembers what things were called',
  );
  const slide = {
    ...base,
    kind: 'slide',
    segment: { id: 'seg-2' },
    key: 'seg-1',
    segmentTitle: 'Welcome',
    title: 'Welcome',
  } as unknown as DemoBeat;
  assert(
    describePlace(placeOfBeat({ id: 'd', title: '' }, slide)) === 'Untitled demo › Welcome',
    'without saying a name twice, and with a name for a demo that has none',
  );
  const code = {
    ...base,
    kind: 'code',
    segment: { id: 'seg-2' },
    key: 'seg-3:s2',
    segmentTitle: 'Token check',
    title: 'Validate it',
    state: { id: 's2' },
  } as unknown as DemoBeat;
  const codeSubject = placeOfBeat(demo, code).subject;
  assert(
    codeSubject?.kind === 'code' && codeSubject.stateId === 's2',
    'a code beat is pinned to its state',
  );

  assert(
    placeOfBeat(demo, code, '  recieve  ').quote === 'recieve' &&
      !('quote' in placeOfBeat(demo, code, '   ')) &&
      placeOfBeat(demo, code, 'q'.repeat(900)).quote?.length === 500,
    'selected text is kept as what the feedback is about, trimmed and cut to size',
  );
  assert(
    parseFeedbackItem({ ...item, place: { ...place, quote: 'recieve' } })?.place.quote ===
      'recieve' &&
      !('quote' in parseFeedbackItem({ ...item, place: { ...place, quote: 7 } })!.place),
    'and read back with the item; one that is not text is dropped',
  );

  const kept = parseFeedbackItem(item) as FeedbackItem;
  assert(beatOfFeedback([slide, step], kept) === 1, 'the beat is found again by its key');
  assert(
    beatOfFeedback([slide], kept) === -1,
    'and a beat that has gone is not guessed at from its place',
  );
}

console.log('Making a requirement of it...');
{
  const kept = parseFeedbackItem({
    ...item,
    text: 'Show the token expiry.\nPeople asked twice what happens after an hour.',
  }) as FeedbackItem;
  const made = requirementFromFeedback(kept);
  assert(made.title === 'Show the token expiry.', 'the first line is the title');
  assert(
    made.body.includes('People asked twice') &&
      made.body.endsWith('From feedback by Vic on Sign-in review › Login flow › Validate.'),
    'the body is everything that was said, with who said it and where',
  );
  assert(
    requirementFromFeedback({
      ...kept,
      place: { ...kept.place, quote: 'recieve' },
    }).body.startsWith('About “recieve”:'),
    'starting with the text it was about, when there is some',
  );
  const long = requirementFromFeedback({ ...kept, text: 'z'.repeat(300) });
  assert(long.title.length === 100 && long.title.endsWith('…'), 'a long first line is cut short');

  const goal = { id: 'goal', prefix: 'GOAL' };
  const builtIn = { id: 'requirement', prefix: 'REQ' };
  const own = { id: 'type-req', prefix: 'req' };
  assert(
    requirementTypeForFeedback([goal, builtIn]) === builtIn,
    'the requirement it makes is a Requirement, whatever type the document lists first',
  );
  assert(
    requirementTypeForFeedback([goal, own]) === own,
    "or the document's own requirement type, known by its prefix",
  );
  assert(
    requirementTypeForFeedback([goal]) === goal && requirementTypeForFeedback([]) === null,
    'and only without either is it the first type there is, or none',
  );
}

console.log(failures === 0 ? 'ALL PASSED' : `${failures} check(s) failed`);
if (failures > 0) throw new Error(`${failures} check(s) failed`);
