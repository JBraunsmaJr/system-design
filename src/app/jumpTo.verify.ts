/**
 * What Ctrl+K finds, and in what order.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/app/jumpTo.verify.ts
 */
import { findJumps, type JumpEntry } from './jumpTo.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const entry = (key: string, rest: Partial<JumpEntry>): JumpEntry => ({
  key,
  kind: 'item',
  title: '',
  go: () => {},
  ...rest,
});
const entries: JumpEntry[] = [
  entry('board', { kind: 'page', title: 'Board', detail: 'Plan' }),
  entry('t1', { code: 'PLAT-1', title: 'Checkout page', formerCodes: ['TICKET-7'] }),
  entry('t12', { code: 'PLAT-12', title: 'Retry payments', detail: 'Ticket' }),
  entry('t112', { code: 'PLAT-112', title: 'Old payments page', closed: true }),
  entry('t13', {
    code: 'PLAT-13',
    title: 'Rate limits',
    textIncludes: (word) => 'protects the payments api'.includes(word),
  }),
  entry('r12', { code: 'REQ-12', title: 'Audit log' }),
  entry('node', { kind: 'component', title: 'Payments\nservice', detail: 'Component in Orders' }),
  entry('doc', { kind: 'document', title: 'Payments platform' }),
];
const find = (query: string, limit?: number) =>
  findJumps(entries, query, limit)
    .map((found) => found.key)
    .join(' ');

assert(find('') === 'board' && find('  ') === 'board', 'with nothing typed, the pages');
assert(find('plat-1').startsWith('t1 '), 'an id is found first by all of it');
assert(find('PLAT-1') === find('plat-1'), 'in either case');
assert(find('ticket-7') === 't1', 'and by one it had before');
assert(find('12') === 't12 r12 t112', 'by its number alone, before one that only contains it');
assert(
  find('payments') === 'node doc t12 t112 t13',
  'titles that start with it, then have it, open before closed, then the text',
);
assert(find('pay ret') === 't12', 'words match in any order, by their beginnings');
assert(find('payments service') === 'node', 'a label on two lines is one title');
assert(find('orders') === 'node', 'where something is finds it too');
assert(find('api payments') === 't13', 'and so does what is written in it');
assert(find('checkout payments') === '', 'every word has to be there');
{
  const cve = entry('cve', { kind: 'vulnerability', code: 'CVE-2026-0012', title: 'A flaw' });
  const gone = entry('gone', { ...cve, key: 'gone', code: 'CVE-2026-0011', closed: true });
  const all = [...entries, gone, cve];
  const keys = (query: string) => findJumps(all, query).map((found) => found.key);
  assert(
    keys('cve-2026-0011')[0] === 'gone' && keys('CVE-2026').join() === 'cve,gone',
    'a vulnerability is found by its id, one that is still there first',
  );
  assert(keys('').join() === 'board', 'and not listed before anything is typed');
}
assert(find('zzz') === '', 'nothing is found where nothing matches');
assert(find('payments', 2) === 'node doc', 'the list stops at its limit');
assert(find('(+[') === '', 'and what is typed is not a pattern');

if (failures > 0) console.error(`${failures} failure(s)`);
