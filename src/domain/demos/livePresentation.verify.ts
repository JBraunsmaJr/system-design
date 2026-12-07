/**
 * A presenter's position, as it reaches the people following.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/livePresentation.verify.ts
 */
import { parsePresenceState } from '../../collab/sync/session';
import type { DemoBeat } from './demoBeats';
import {
  beatIndexOf,
  latestBroadcast,
  parseLivePosition,
  parsePresenceBroadcast,
  positionOfBeat,
  presenterNameOf,
  samePosition,
} from './livePresentation';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const beat = (key: string, index: number) => ({ key, index }) as DemoBeat;
const beats = [beat('a:0', 0), beat('a:1', 1), beat('b:0', 2)];

console.log('A position is checked before it is used...');
{
  const good = { demoId: 'demo-1', beatKey: 'a:1', beatIndex: 1 };
  assert(samePosition(parseLivePosition(good), good), 'a position is read as it was sent');
  assert(
    Object.keys(parseLivePosition({ ...good, html: '<script>' }) ?? {}).join() ===
      'demoId,beatKey,beatIndex',
    'and nothing else that came with it is kept',
  );
  for (const [bad, why] of [
    [null, 'nothing'],
    ['demo-1', 'a string'],
    [{ ...good, demoId: '' }, 'an empty demo id'],
    [{ ...good, demoId: 7 }, 'a demo id that is not text'],
    [{ ...good, beatKey: 'x'.repeat(201) }, 'an overlong beat key'],
    [{ ...good, beatIndex: -1 }, 'a negative beat'],
    [{ ...good, beatIndex: 1.5 }, 'a fractional beat'],
    [{ ...good, beatIndex: '1' }, 'a beat that is not a number'],
    [{ ...good, beatIndex: 1e9 }, 'an absurd beat'],
  ] as const) {
    assert(parseLivePosition(bad) === null, `${why} is not a position`);
  }
  assert(
    presenterNameOf('  Dana  ') === 'Dana' &&
      presenterNameOf('') === 'Someone' &&
      presenterNameOf(null) === 'Someone' &&
      presenterNameOf({}) === 'Someone' &&
      presenterNameOf('x'.repeat(500)).length === 80,
    "a presenter's name is trimmed and bounded, and a missing one is 'Someone'",
  );
}

console.log('Finding the beat in this copy of the demo...');
{
  assert(
    samePosition(positionOfBeat('demo-1', beats[1]), {
      demoId: 'demo-1',
      beatKey: 'a:1',
      beatIndex: 1,
    }),
    'a beat is sent as its demo, key and place',
  );
  const at = (beatKey: string, beatIndex: number) => ({ demoId: 'demo-1', beatKey, beatIndex });
  assert(beatIndexOf(beats, at('b:0', 2)) === 2, 'the beat with the key is the one shown');
  assert(
    beatIndexOf(beats, at('b:0', 0)) === 2,
    'by key even when its place differs: a segment was added before it',
  );
  assert(
    beatIndexOf(beats, at('gone', 1)) === 1,
    'a key this copy does not have yet falls back to the place',
  );
  assert(beatIndexOf(beats, at('gone', 50)) === 2, 'and a place past the end to the last beat');
  assert(beatIndexOf([], at('a:0', 0)) === -1, 'a demo with no beats has none to show');
}

console.log('In a session...');
{
  const base = { name: 'Dana', color: 'blue' };
  const position = { demoId: 'demo-1', beatKey: 'a:1', beatIndex: 1, since: 1000 };
  assert(
    parsePresenceState(1, { ...base, presenting: position })?.presenting?.beatIndex === 1,
    "a peer's presence carries the beat they are presenting",
  );
  assert(
    parsePresenceState(1, base)?.presenting === null &&
      parsePresenceState(1, { ...base, presenting: null })?.presenting === null,
    'or says they are not presenting',
  );
  assert(
    parsePresenceState(1, { ...base, presenting: { ...position, beatIndex: -3 } })?.presenting ===
      null &&
      parsePresenceState(1, { ...base, presenting: { ...position, since: 'now' } })?.presenting ===
        null &&
      parsePresenceBroadcast({ ...position, since: Infinity }) === null,
    'a malformed one is treated as not presenting',
  );

  const peer = (clientId: number, since: number) => ({
    clientId,
    presenting: { ...position, since },
  });
  assert(latestBroadcast([]) === null, 'with nobody presenting there is nobody to follow');
  assert(
    latestBroadcast([peer(1, 1000), peer(2, 3000), peer(3, 2000)])?.clientId === 2,
    'of several people presenting, the one who started last is followed',
  );
  assert(
    latestBroadcast([peer(5, 1000), peer(9, 1000)])?.clientId === 9 &&
      latestBroadcast([peer(9, 1000), peer(5, 1000)])?.clientId === 9,
    'and two who started together are settled the same way for everyone',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} check(s) failed`);
if (failures > 0) throw new Error(`${failures} check(s) failed`);
