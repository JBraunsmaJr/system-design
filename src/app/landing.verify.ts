/**
 * Where this browser opens.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/app/landing.verify.ts
 */
import { LANDING_KEY, readLanding, writeLanding } from './landing';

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
if (failures > 0) console.error(`${failures} failure(s)`);
