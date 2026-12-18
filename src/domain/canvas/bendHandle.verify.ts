/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/canvas/bendHandle.verify.ts
 */
import { bendHandleLength, labelClearanceOnLine } from './bendHandle';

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

// === Where an unbent edge's "add a bend" handle goes ===
{
  assert(bendHandleLength(400, 0.5, 0) === 200, 'with no label on the line: the middle');
  assert(
    bendHandleLength(400, 0.5, 60) === 140,
    'with a label centered on the line: just clear of it, toward the source',
  );
  assert(
    bendHandleLength(400, 0.1, 60) === 200,
    'with the label moved well away from the middle: the middle again',
  );
  assert(
    bendHandleLength(400, 0.45, 60) === 120,
    'with the label near the middle: clear of where the label actually is',
  );
  assert(
    bendHandleLength(100, 0.5, 60) === 50,
    'on a line too short to clear the label on either side: the middle, as before',
  );
  // The label sits near the source end but still reaches the middle.
  assert(
    bendHandleLength(200, 0.3, 55) === 115,
    'with no room toward the source: clear of the label toward the target',
  );
}

// === How much of the line a label covers ===
{
  assert(labelClearanceOnLine(undefined, 0, 0) === 0, 'no label covers nothing');
  assert(labelClearanceOnLine('', 0, 0) === 0, 'nor does an empty one');
  assert(
    labelClearanceOnLine('read', 0, 0) === 35,
    'a label on the line covers half its width and a gap',
  );
  assert(labelClearanceOnLine('read', 0, 40) === 0, 'a label dragged off the line covers nothing');
}

if (failures > 0) console.error(`${failures} failure(s)`);
