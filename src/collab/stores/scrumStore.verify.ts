/**
 * What a workspace keeps of its scrums (scrumStore.ts): two people at once,
 * nothing for undo to take back, and only as much history as is used.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/stores/scrumStore.verify.ts
 */
import * as Y from 'yjs';
import { createYjsScrumStore } from './scrumStore.ts';
import { createUndoController } from './undoManager.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

const round = (date: string) => ({
  date,
  startedAt: `${date}T14:00:00.000Z`,
  order: ['ada', 'bo'],
  gone: ['ada'],
  current: 'bo',
});
const both = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

const mine = new Y.Doc();
const theirs = new Y.Doc();
const undo = createUndoController(mine);
const store = createYjsScrumStore(mine);
const other = createYjsScrumStore(theirs);
let told = 0;
store.subscribe(() => told++);

assert(
  store.getSnapshot().rounds.length === 0 && !store.getSnapshot().shuffle,
  'it starts with nothing',
);
store.setGone('2026-01-22', 'ada', true);
assert(store.getSnapshot().rounds.length === 0, 'marking someone starts no scrum by itself');
store.startRound(round('2026-01-22'));
store.setShuffle(true);
store.addNote('  Ask infra  ');
store.addNote('   ');
both(mine, theirs);
const seen = other.getSnapshot();
assert(
  seen.shuffle &&
    seen.rounds[0].order.join() === 'ada,bo' &&
    seen.rounds[0].gone.join() === 'ada' &&
    seen.rounds[0].current === 'bo' &&
    seen.notes.map((note) => note.text).join() === 'Ask infra',
  'everyone in the workspace has the same',
);
assert(told > 0 && store.getSnapshot() === store.getSnapshot(), 'a change is told, once');

store.setGone('2026-01-22', 'bo', true);
other.setGone('2026-01-22', 'cy', true);
both(mine, theirs);
assert(
  [...store.getSnapshot().rounds[0].gone].sort().join() === 'ada,bo,cy',
  'two people marking different people both count',
);
store.setGone('2026-01-22', 'bo', false);
store.setOrder('2026-01-22', ['bo', 'ada']);
store.setCurrent('2026-01-22', 'wrap-up');
const now = store.getSnapshot().rounds[0];
assert(
  !now.gone.includes('bo') && now.order.join() === 'bo,ada' && now.current === 'wrap-up',
  'a mark can be cleared, and the order and place changed',
);

const [note] = store.getSnapshot().notes;
store.setNoteDone(note.id, true);
assert(store.getSnapshot().notes[0].doneAt !== undefined, 'a note is checked off');
store.setNoteDone(note.id, false);
assert(store.getSnapshot().notes[0].doneAt === undefined, 'and not');
assert(!undo.canUndo(), 'none of it is for undo to take back');

for (let day = 1; day <= 15; day++)
  store.startRound(round(`2026-02-${String(day).padStart(2, '0')}`));
const kept = store.getSnapshot().rounds;
assert(
  kept.length === 10 && kept[9].date === '2026-02-15' && kept[0].date === '2026-02-06',
  'old scrums are let go, and the last ones kept',
);
store.removeNote(note.id);
assert(store.getSnapshot().notes.length === 0, 'a note can be deleted');
store.destroy();
store.destroy();

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
