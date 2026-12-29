/**
 * Checks for the limit on reads held open (heldReads.ts), and that the store
 * client keeps to it.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/trusted/heldReads.verify.ts
 */
import { createHeldReads, MAX_HELD_READS } from './heldReads.ts';
import { createTrustedStoreClient } from './trustedStoreClient.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

{
  const reads = createHeldReads(2, 40);
  const log: string[] = [];
  const ends = new Map<string, () => void>();
  const ask = (name: string, signal?: AbortSignal) =>
    reads.run((held) => {
      log.push(`${name}:${held ? 'held' : 'asked'}`);
      return held ? new Promise<void>((end) => ends.set(name, end)) : Promise.resolve();
    }, signal);

  const a = ask('a');
  const b = ask('b');
  const c = ask('c');
  await sleep(5);
  assert(log.join() === 'a:held,b:held', 'as many as allowed are held, and no more');
  await c;
  assert(log.join() === 'a:held,b:held,c:asked', 'one with no place asks without being held');

  const d = ask('d');
  const e = ask('e');
  ends.get('a')!();
  await a;
  await sleep(5);
  assert(
    log[3] === 'd:held' && log.length === 4,
    'a place that comes free goes to who waited longest',
  );

  const leaving = new AbortController();
  const f = ask('f', leaving.signal);
  leaving.abort();
  await f;
  assert(log.includes('f:asked'), 'one given up on stops waiting at once');
  await e;

  const failing = reads.run((held) => (held ? Promise.reject(new Error('no')) : Promise.resolve()));
  ends.get('b')!();
  await b;
  await failing.catch(() => {});
  const g = ask('g');
  await sleep(5);
  assert(log[log.length - 1] === 'g:held', 'one that fails gives its place back');
  ends.get('d')!();
  ends.get('g')!();
  await Promise.all([d, g]);
}

{
  const sent: string[] = [];
  const fetch = ((input: string, init?: RequestInit) => {
    sent.push(String(input));
    if (!/wait=/.test(String(input))) {
      return Promise.resolve(new Response('{"poker":{"version":1}}'));
    }
    return new Promise((_, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
    );
  }) as unknown as typeof globalThis.fetch;
  // Two clients, as the page has several, of one store.
  const clients = [0, 1].map(() => createTrustedStoreClient({ baseUrl: 'https://s.test/', fetch }));
  const stop = new AbortController();
  const all = Array.from({ length: 6 }, (_, index) =>
    clients[index % 2]
      .poker({ docId: `d-${index}` }, { since: 1, waitSeconds: 20, signal: stop.signal })
      .catch(() => null),
  );
  await sleep(20);
  assert(sent.length === MAX_HELD_READS, 'every client of a store counts toward the one limit');
  await clients[0].endPoker({ docId: 'd-0' });
  assert(sent.length === MAX_HELD_READS + 1, 'and what is not held goes straight through');
  await sleep(2100);
  const rest = sent.slice(MAX_HELD_READS + 1);
  assert(
    rest.length === 3 && rest.every((url) => !/wait=/.test(url) && /since=1/.test(url)),
    'the others ask the same thing without being held',
  );
  stop.abort();
  await Promise.all(all);
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
