/**
 * A timeline's lines: which dates are recognized, and the order they end up in.
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/timelineEntries.verify.ts
 */
import {
  MAX_TIMELINE_ENTRIES,
  parseTimeline,
  timelineEntryLabel,
  timelinePages,
  todayBefore,
} from './timelineEntries.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  console.log(`${condition ? '  ok' : 'FAIL'}: ${message}`);
  if (!condition) failures++;
}

/** "year|when|start|end|text" of one line. */
const read = (line: string) => {
  const { year, when, start, end, text } = parseTimeline(line)[0];
  return [year, when, start, end, text].join('|');
};

console.log('Dates');
for (const [line, expected] of [
  ['2024 OCT: Published prototype MVP', '2024|OCT|2024-10-01|2024-10-31|Published prototype MVP'],
  ['October 2024 - Beta', '2024|October|2024-10-01|2024-10-31|Beta'],
  ['Q3 2025: Pilot', '2025|Q3|2025-07-01|2025-09-30|Pilot'],
  ['2025 H2: Pilot', '2025|H2|2025-07-01|2025-12-31|Pilot'],
  ['2026: Release', '2026||2026-01-01|2026-12-31|Release'],
  ['Oct 5th, 2024: Demo', '2024|Oct 5th|2024-10-05|2024-10-05|Demo'],
  ['2024-02-29: Leap', '2024|Feb 29|2024-02-29|2024-02-29|Leap'],
  ['10/15/2024\tFrom a spreadsheet', '2024|Oct 15|2024-10-15|2024-10-15|From a spreadsheet'],
  ['2024 OCT - DEC: Trial', '2024|OCT – DEC|2024-10-01|2024-12-31|Trial'],
  ['2024 NOV - 2025 JAN: Trial', '2024|2024 NOV - 2025 JAN|2024-11-01|2025-01-31|Trial'],
  ['2024-2025: Research', '2024|2024-2025|2024-01-01|2025-12-31|Research'],
  ['• May 2024: Release: the big one', '2024|May|2024-05-01|2024-05-31|Release: the big one'],
] as const) {
  check(read(line) === expected, `${JSON.stringify(line)} (${read(line)})`);
}

console.log('Lines with no date');
for (const line of [
  'Phase 2: kick off',
  'FY2025 Q2: Fiscal years start when they like',
  '2024 Feb 30: Not a day',
  'Standup at 10:30',
  '12024: A number',
]) {
  check(read(line) === `||||${line}`, `${JSON.stringify(line)} is shown as it was typed`);
}

console.log('Order');
const order = (text: string) =>
  parseTimeline(text)
    .map((entry) => entry.text)
    .join(' ');
check(
  order('2025 JAN: c\n\n2024 OCT: a\r\n2024 DEC: b\n') === 'a b c',
  'earliest first, whatever order they were typed in; blank lines are nothing',
);
check(
  order('2025: c\nLater\n2024: a\n2024 JAN: b') === 'a Later b c',
  'a line with no date keeps its place, and two on one day their order',
);

console.log('Pages');
const many = parseTimeline(
  Array.from({ length: 20 }, (_, i) => `${2000 + i}: Year ${i}`).join('\n'),
);
const pages = timelinePages(many);
check(
  pages.length === 4 &&
    pages.every((page) => page.entries.length <= MAX_TIMELINE_ENTRIES && page.pages === 4) &&
    pages.flatMap((page) => page.entries).length === 20,
  'twenty entries are four pages, and all of them are on one',
);
check(timelinePages([]).length === 0, 'none is no page');

console.log('Today');
check(todayBefore(many, '2005-06-01') === 6, 'comes before the first entry yet to begin');
check(
  todayBefore(many, '1999-01-01') === -1 && todayBefore(many, '2030-01-01') === -1,
  'and is not shown when everything is ahead, or behind',
);

console.log('Captions');
const label = (line: string) => timelineEntryLabel(parseTimeline(line)[0]);
check(
  label('2024 OCT: MVP') === '2024 OCT · MVP' &&
    label('2026: GA') === '2026 · GA' &&
    label('2024 NOV - 2025 JAN: Trial') === '2024 NOV - 2025 JAN · Trial' &&
    label('Phase 2') === 'Phase 2',
  'an entry in one line has its year once',
);

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
