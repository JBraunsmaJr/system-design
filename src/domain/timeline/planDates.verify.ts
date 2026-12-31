/**
 * Checks for how the plan's days are written.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/timeline/planDates.verify.ts
 */
import {
  formatIfPlanDate,
  formatPlanDate,
  formatPlanDateInFull,
  formatPlanDateRange,
} from './planDates';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

assert(formatPlanDate('2026-01-05') === 'Jan 5', 'a day');
assert(formatPlanDateInFull('2026-12-31') === 'Dec 31, 2026', 'with its year');
assert(
  formatPlanDateRange('2026-12-12', '2026-12-25') === 'Dec 12 – Dec 25, 2026',
  'two days of one year say it once',
);
assert(
  formatPlanDateRange('2026-12-26', '2027-01-08') === 'Dec 26, 2026 – Jan 8, 2027',
  'and of two years, both',
);
assert(formatIfPlanDate('2026-10-01') === 'Oct 1, 2026', 'a date in a text box is written out');
assert(
  formatIfPlanDate('Autumn 2026') === 'Autumn 2026' &&
    formatIfPlanDate('2026-13-45') === '2026-13-45',
  'and anything else is left as it was typed',
);
assert(formatIfPlanDate(undefined) === undefined, 'none stays none');

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
