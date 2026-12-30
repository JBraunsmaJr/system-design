/**
 * Checks for moving a merged member's work. Run with:
 *
 *   npx tsx src/domain/requirements/mergedMembers.verify.ts
 */
import { memberAfterMerges, mergedMemberUpdates } from './mergedMembers.ts';
import type { RequirementItem } from './requirementsTypes.ts';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error('FAIL:', msg);
    failures++;
  } else {
    console.log('ok:', msg);
  }
}

const item = (id: string, extra: Partial<RequirementItem>) =>
  ({ id, typeId: 'ticket', title: id, body: '', ...extra }) as RequirementItem;
const merged = new Map([
  ['old', 'new'],
  ['older', 'old'],
]);
const updates = mergedMemberUpdates(
  [
    item('A', { assigneeId: 'old' }),
    item('B', { ownerId: 'older', assigneeId: 'else' }),
    item('C', { championIds: ['new', 'old', 'else'] }),
    item('D', { assigneeId: 'new', ownerId: 'else', championIds: ['else'] }),
    item('E', {}),
  ],
  merged,
);
assert(
  JSON.stringify(updates) ===
    JSON.stringify([
      { id: 'A', patch: { assigneeId: 'new' } },
      { id: 'B', patch: { ownerId: 'new' } },
      { id: 'C', patch: { championIds: ['new', 'else'] } },
    ]),
  'what a merged member was assigned, owned or championed goes to who they are now, once each',
);
assert(
  mergedMemberUpdates([item('A', { assigneeId: 'old' })], new Map()).length === 0,
  'with nobody merged nothing changes',
);
assert(
  ['a', 'b'].includes(
    memberAfterMerges(
      'a',
      new Map([
        ['a', 'b'],
        ['b', 'a'],
      ]),
    ),
  ),
  'members merged into each other do not hang it',
);

if (failures > 0) console.error(`\n${failures} check(s) failed.`);
else console.log('\nAll merged member checks passed.');
