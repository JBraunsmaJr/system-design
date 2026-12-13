/**
 * An official item's history, in words.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/requirements/itemHistory.verify.ts
 */
import { describeChange, readableHistory, type ItemChange } from './itemHistory.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}
const change = (field: string, from?: unknown, to?: unknown): ItemChange => ({
  at: '2027-01-04T10:00:00.000Z',
  userId: 'u1',
  field,
  from,
  to,
});
const names = {
  sprint: (id: string) => ({ s1: 'Sprint 1', s2: 'Sprint 2' })[id],
  member: (id: string) => ({ m1: 'Ada', m2: 'Ed' })[id],
  item: (number: number) => `ENG-${number}`,
};

console.log('=== One change ===');
check(
  describeChange(change('created')) === 'Made official',
  'the first entry says it was made official',
);
check(
  describeChange(change('status', 'todo', 'in-progress')) === 'Status: To do → In progress' &&
    describeChange(change('status', 'done', 'canceled')) === 'Status: Done → Canceled',
  'a status is given by its name',
);
check(
  describeChange(change('sprintId', 's1', 's2'), names) === 'Sprint: Sprint 1 → Sprint 2' &&
    describeChange(change('sprintId', undefined, 's1'), names) === 'Sprint: none → Sprint 1' &&
    describeChange(change('sprintId', 's1', null), names) === 'Sprint: Sprint 1 → none',
  'a sprint is named, and having none is said',
);
check(
  describeChange(change('sprintId', 's1', 'gone'), names) === 'Sprint: Sprint 1 → something else' &&
    describeChange(change('assigneeId', 'm1', 'm9')) ===
      'Assignee: something else → something else',
  'an id nobody can name is never shown as an id',
);
check(
  describeChange(change('championIds', ['m1'], ['m1', 'm2']), names) ===
    'Champions: Ada → Ada, Ed' &&
    describeChange(change('tags', [], ['api', 'ux'])) === 'Tags: none → api, ux' &&
    describeChange(change('points', 3, 5)) === 'Points: 3 → 5',
  'lists and numbers read plainly',
);
check(
  describeChange(change('body', 'a', 'b')) === 'Description changed' &&
    describeChange(change('title', 'Cart', 'Basket')) === 'Title: Cart → Basket',
  'a description is said to have changed, not printed twice',
);
check(
  describeChange(change('parent-of', undefined, 4), names) === 'Became the parent of ENG-4' &&
    describeChange(change('blocks', 4, undefined), names) === 'No longer blocks ENG-4' &&
    describeChange(change('blocks', undefined, 7)) === 'Now blocks item 7',
  'a link names the other item',
);

console.log('\n=== A history ===');
const shown = readableHistory(
  [
    change('created'),
    change('featureStatus', undefined, 'at-risk'),
    change('featureStatusSetAt', undefined, 'x'),
    change('status', 'todo', 'done'),
  ],
  names,
);
check(
  shown.map((entry) => entry.text).join(' | ') ===
    'Status: To do → Done | Stated status: none → At risk | Made official',
  'is read newest first, without the entries that say nothing to a person',
);

if (failures > 0) console.error(`\n${failures} failure(s)`);
else console.log('\nAll item history checks passed.');
