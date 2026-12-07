/**
 * Following and giving a presentation through the store, against a store
 * that answers when the test says so.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/presentationChannel.verify.ts
 */
import { StoreClientError } from '../access/storeErrors';
import { createPresentationChannel, HEARTBEAT_MS } from './presentationChannel';
import type { TrustedPresentation } from './trustedStoreClient';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

interface Pending<T> {
  args: unknown[];
  resolve(value: T): void;
  reject(error: unknown): void;
  signal?: AbortSignal;
}

function harness() {
  const reads: Pending<TrustedPresentation>[] = [];
  const writes: Pending<TrustedPresentation>[] = [];
  const ends: Pending<TrustedPresentation>[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  const pending =
    <T>(list: Pending<T>[]) =>
    (...args: unknown[]) =>
      new Promise<T>((resolve, reject) => {
        const signal = (args[1] as { signal?: AbortSignal } | undefined)?.signal;
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
        list.push({ args, resolve, reject, signal });
      });
  const channel = createPresentationChannel({
    client: {
      presentation: pending(reads) as never,
      present: pending(writes) as never,
      endPresentation: pending(ends) as never,
    },
    docId: 'doc-1',
    setTimeout: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (handle) => {
      (handle as { cancelled: boolean }).cancelled = true;
    },
  });
  let notified = 0;
  channel.subscribe(() => notified++);
  return {
    channel,
    reads,
    writes,
    ends,
    timers,
    notified: () => notified,
    live: (timer: number) => timers.filter((t) => !t.cancelled && t.ms === timer),
  };
}

const at = (beatIndex: number, demoId = 'demo-1') => ({
  demoId,
  beatKey: `segment:${beatIndex}`,
  beatIndex,
});
const reply = (
  version: number,
  position: unknown,
  who: { name?: string | null; mine?: boolean } = {},
): TrustedPresentation => ({
  docId: 'doc-1',
  version,
  live: position !== null,
  position,
  presenter: position === null ? null : { userId: 'u', name: who.name ?? 'Dana' },
  mine: who.mine ?? false,
  updatedAt: null,
});

console.log('Following...');
{
  const h = harness();
  assert(h.reads.length === 0, 'nothing is read until someone is watching');
  h.channel.setWatching(true);
  assert(
    h.reads.length === 1 &&
      (h.reads[0].args[1] as { waitSeconds?: number }).waitSeconds === undefined,
    'the first read is not held: it asks how things stand',
  );
  h.reads[0].resolve(reply(3, at(2)));
  await settle();
  const first = h.channel.getState();
  assert(
    first?.position.beatIndex === 2 && first.presenterName === 'Dana' && !first.mine,
    'a presentation in progress is reported, with who is giving it',
  );
  const held = h.reads[1].args[1] as { since?: number; waitSeconds?: number };
  assert(
    h.reads.length === 2 && held.since === 3 && (held.waitSeconds ?? 0) > 0,
    'then a read is held open from the version just seen',
  );
  const before = h.notified();
  h.reads[1].resolve(reply(3, at(2)));
  await settle();
  assert(h.notified() === before, 'a wait that ran out with no move tells nobody anything');
  h.reads[2].resolve(reply(4, at(3)));
  await settle();
  assert(h.channel.getState()?.position.beatIndex === 3, 'a move arrives when the store answers');
  h.reads[3].resolve(reply(5, null));
  await settle();
  assert(h.channel.getState() === null, 'and so does the presentation ending');

  h.reads[4].resolve(reply(6, { demoId: '', beatKey: 7, beatIndex: -1 }));
  await settle();
  assert(h.channel.getState() === null, 'a position that is not one is treated as none');

  h.channel.setWatching(false);
  assert(h.reads[5].signal?.aborted === true, 'a page nobody is looking at gives up its held read');
  await settle();
  assert(h.reads.length === 6 && h.timers.length === 0, 'and does not start another');
  h.channel.setWatching(true);
  assert(h.reads.length === 7, 'until it is looked at again');
  h.channel.dispose();
}

console.log('When the store cannot be reached, or refuses...');
{
  const h = harness();
  h.channel.setWatching(true);
  h.reads[0].reject(new StoreClientError('down', 'offline'));
  await settle();
  assert(
    h.reads.length === 1 && h.timers.length === 1,
    'an unreachable store is tried again later',
  );
  h.timers[0].run();
  assert(h.reads.length === 2, 'and it is');
  h.reads[1].reject(new StoreClientError('down', 'offline'));
  await settle();
  assert(h.timers[1].ms > h.timers[0].ms, 'waiting longer each time');
  h.timers[1].run();
  h.reads[2].reject(new StoreClientError('no', 'not-found', 404));
  await settle();
  assert(
    h.timers.length === 2 && h.reads.length === 3,
    'a store that says there is no such document for this person is not asked again',
  );
  h.channel.present(at(0));
  assert(h.writes.length === 0, 'and presenting is not attempted there');
  h.channel.dispose();
}

console.log('Presenting...');
{
  const h = harness();
  h.channel.setWatching(true);
  h.reads[0].resolve(reply(0, null));
  await settle();
  h.channel.present(at(0));
  assert(
    h.channel.getState()?.mine === true && h.writes.length === 1,
    'presenting shows at once and is sent to the store',
  );
  assert(h.live(HEARTBEAT_MS).length === 1, 'and a heartbeat is started');

  // A read that was already held answers late, with how things were.
  h.reads[1].resolve(reply(0, null));
  await settle();
  assert(h.channel.getState()?.mine === true, 'a read from before it started does not end it');

  h.channel.present(at(1));
  h.channel.present(at(2));
  h.channel.present(at(3));
  assert(h.writes.length === 1, 'moves made while a write is on its way wait for it');
  h.writes[0].resolve(reply(1, at(0), { mine: true, name: 'Ed' }));
  await settle();
  assert(
    h.writes.length === 2 && (h.writes[1].args[1] as { beatIndex: number }).beatIndex === 3,
    'then only the newest is sent',
  );
  assert(
    h.channel.getState()?.position.beatIndex === 3 && h.channel.getState()?.presenterName === 'Ed',
    'the beat on screen stays the one chosen, not the echo of an earlier one',
  );
  h.writes[1].resolve(reply(2, at(3), { mine: true, name: 'Ed' }));
  await settle();

  h.live(HEARTBEAT_MS)[0].run();
  assert(
    h.writes.length === 3 && (h.writes[2].args[1] as { beatIndex: number }).beatIndex === 3,
    'the heartbeat writes the same position again',
  );
  assert(h.live(HEARTBEAT_MS).length === 2, 'and sets the next one');
  h.writes[2].resolve(reply(3, at(3), { mine: true, name: 'Ed' }));
  await settle();

  // Someone else takes over.
  const reading = h.reads[h.reads.length - 1];
  reading.resolve(reply(4, at(7, 'demo-2'), { name: 'Mo' }));
  await settle();
  const taken = h.channel.getState();
  assert(
    taken?.mine === false && taken.presenterName === 'Mo' && taken.position.demoId === 'demo-2',
    'someone taking over is followed',
  );
  assert(
    h.timers.filter((t) => t.ms === HEARTBEAT_MS && !t.cancelled).length === 1,
    'and this browser stops saying it is presenting',
  );
  h.channel.stop();
  assert(h.ends.length === 0, 'stopping then ends nothing: it is not this browser’s to end');
  h.channel.dispose();
}

console.log('Stopping...');
{
  const h = harness();
  h.channel.setWatching(true);
  h.reads[0].resolve(reply(0, null));
  await settle();
  h.channel.present(at(4));
  h.writes[0].resolve(reply(1, at(4), { mine: true }));
  await settle();
  h.channel.stop();
  assert(
    h.channel.getState() === null && h.ends.length === 1,
    'stopping shows at once and is sent',
  );
  assert(h.live(HEARTBEAT_MS).length === 0, 'the heartbeat stops');
  // The held read answers with the write from before the stop.
  h.reads[h.reads.length - 1].resolve(reply(1, at(4), { mine: true }));
  await settle();
  assert(h.channel.getState() === null, 'a read still on its way does not bring it back');
  h.ends[0].resolve(reply(2, null));
  await settle();
  assert(h.channel.getState() === null, 'and the store confirms it');

  // The same person presenting from another window.
  h.reads[h.reads.length - 1].resolve(reply(3, at(1), { mine: true, name: 'Ed' }));
  await settle();
  assert(
    h.channel.getState()?.mine === false,
    'their own presentation in another window is one this window can follow',
  );

  h.channel.present(at(0));
  h.channel.dispose();
  const closing = h.ends[1]?.args[1] as { keepalive?: boolean } | undefined;
  assert(
    closing?.keepalive === true,
    'closing while presenting ends it, sent so it survives the page',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} check(s) failed`);
if (failures > 0) throw new Error(`${failures} check(s) failed`);
