/**
 * Where this browser opens.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/app/landing.verify.ts
 */
import { LANDING_KEY, noteOpening, readLanding, takeOpening, writeLanding } from './landing';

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

const kept = new Map<string, string>();
const storage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
};

assert(
  readLanding(storage) === null,
  'with nothing chosen, the browser opens on its last document',
);
writeLanding({ workspaceId: 'w1', name: 'Platform Team' }, storage);
assert(
  readLanding(storage)?.workspaceId === 'w1' && readLanding(storage)?.name === 'Platform Team',
  'a workspace chosen to open on is remembered',
);
writeLanding(null, storage);
assert(readLanding(storage) === null && !kept.has(LANDING_KEY), 'and forgotten when unchosen');
for (const bad of ['', 'not json', 'null', '{}', '{"workspaceId":7}', '{"workspaceId":""}']) {
  kept.set(LANDING_KEY, bad);
  assert(readLanding(storage) === null, `what is not a choice is none: ${JSON.stringify(bad)}`);
}
kept.set(LANDING_KEY, '{"workspaceId":"w2"}');
assert(readLanding(storage)?.name === '', 'a name is not needed');
const broken = {
  getItem: () => {
    throw new Error('off');
  },
  setItem: () => {
    throw new Error('full');
  },
  removeItem: () => {},
};
writeLanding({ workspaceId: 'w1', name: '' }, broken);
assert(readLanding(broken) === null, 'storage that fails is as if nothing were chosen');
assert(readLanding(null) === null, 'as is none at all');

assert(!takeOpening('d1', storage), 'starting the notebook is not opening a document');
noteOpening('d1', storage);
assert(takeOpening('d1', storage), 'a document someone chose is what the page opens on');
assert(!takeOpening('d1', storage), 'once: loaded again, the page starts as usual');
noteOpening('d1', storage);
assert(
  !takeOpening('d2', storage) && !takeOpening('d1', storage),
  'and it says nothing of another document',
);
noteOpening('d1', broken);
assert(!takeOpening('d1', broken) && !takeOpening('d1', null), 'nor without storage');
if (failures > 0) console.error(`${failures} failure(s)`);
