/**
 * The dates of a timeline segment (pure): one entry a line, "2024 OCT:
 * Published prototype MVP".
 *
 * Dates are written the way people write them, so a line is never refused:
 * what is recognized is put in order and gathered under its year, and a line
 * whose date is not stays where it was typed, shown as it was typed.
 */

export interface TimelineEntry {
  /** What the date says beside its year: "OCT", "Q3". Empty for a year on
   * its own, and for a line without a date. */
  when: string;
  /** Null when the line has no date that is recognized. */
  year: number | null;
  /** First and last day, ISO. Empty without a date. */
  start: string;
  end: string;
  text: string;
}

export interface TimelinePage {
  entries: TimelineEntry[];
  /** Which page, from 1, and of how many. */
  page: number;
  pages: number;
}

/** Entries on the stage at once: what can be read across a room. */
export const MAX_TIMELINE_ENTRIES = 6;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?$/i;

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

type Dated = Pick<TimelineEntry, 'when' | 'year' | 'start' | 'end'>;

/** From the first of one month to the end of another, months from 1. */
const months = (when: string, year: number, from: number, to = from): Dated => ({
  when,
  year,
  start: `${year}-${pad(from)}-01`,
  end: `${year}-${pad(to)}-${pad(lastDay(year, to))}`,
});

function day(when: string, year: number, month: number, date: number): Dated | null {
  if (month < 1 || month > 12 || date < 1 || date > lastDay(year, month)) return null;
  const at = `${year}-${pad(month)}-${pad(date)}`;
  return { when, year, start: at, end: at };
}

const monthName = (month: number) => {
  const name = MONTHS[month - 1] ?? '';
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/** One date: a day, a month, a quarter, a half or a year. `yearIfNone` is
 * for the end of a range that gives its year once. */
function parseDate(label: string, yearIfNone?: number): Dated | null {
  const iso = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(label);
  // Month first: American dates.
  const us = /^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/.exec(label);
  if (iso || us) {
    const [year, month, date] = (iso ? [iso[1], iso[2], iso[3]] : [us![3], us![1], us![2]]).map(
      (n) => (n === undefined ? 0 : Number(n)),
    );
    if (month < 1 || month > 12) return null;
    return date
      ? day(`${monthName(month)} ${date}`, year, month, date)
      : months(monthName(month), year, month);
  }
  const found = /(?<![\dA-Za-z])(1[89]|2[01])\d\d(?![\dA-Za-z])/.exec(label);
  if (!found && yearIfNone === undefined) return null;
  const year = found ? Number(found[0]) : yearIfNone!;
  const rest = (
    found ? `${label.slice(0, found.index)} ${label.slice(found.index + found[0].length)}` : label
  )
    .replace(/[\s,]+/g, ' ')
    .trim();
  if (rest === '') return found ? months('', year, 1, 12) : null;

  const part = /^([QH])\s?([1-4])$/i.exec(rest);
  if (part) {
    const size = part[1].toUpperCase() === 'Q' ? 3 : 6;
    const last = Number(part[2]) * size;
    return last > 12 ? null : months(rest, year, last - size + 1, last);
  }
  const words = rest.split(' ');
  const at = words.findIndex((word) => MONTH.test(word));
  if (at === -1 || words.length > 2) return null;
  const month = MONTHS.indexOf(words[at].slice(0, 3).toLowerCase()) + 1;
  if (words.length === 1) return months(rest, year, month);
  const date = /^(\d{1,2})(st|nd|rd|th)?$/i.exec(words[1 - at]);
  return date && day(rest, year, month, Number(date[1]));
}

/** What a line's date says, or null when it is not one: a date, or a range
 * of them ("2024 OCT - DEC"). */
export function parseTimelineDate(label: string): Dated | null {
  const text = label.trim();
  const one = parseDate(text);
  if (one) return one;
  const range = /^(.+?)(?:\s+(?:[-–—]|to)\s+|\s*[–—]\s*|(?<=^\d{4})-(?=\d{4}$))(.+)$/i.exec(text);
  if (!range) return null;
  const last = parseDate(range[2]);
  // "OCT - DEC 2024" gives its year at the end, "2024 OCT - DEC" at the start.
  const first = parseDate(range[1]) ?? (last && parseDate(range[1], last.year!));
  const end = last ?? (first && parseDate(range[2], first.year!));
  if (!first || !end || end.end < first.start) return null;
  const sameYear = first.year === end.year;
  return {
    when: sameYear && first.when && end.when ? `${first.when} – ${end.when}` : text,
    year: first.year,
    start: first.start,
    end: end.end,
  };
}

/** Where a date can end and what happened begin, the likeliest first. */
const SEPARATORS = [/\s*:(?!\d)\s*/, /\s*\t\s*/, /\s+[-–—]\s+/];

function parseLine(line: string): TimelineEntry {
  // A list pasted from a document brings its bullets.
  const text = line.replace(/^\s*[-*•–]\s+/, '').trim();
  for (const separator of SEPARATORS) {
    const at = separator.exec(text);
    const date = at && parseTimelineDate(text.slice(0, at.index));
    if (at && date) return { ...date, text: text.slice(at.index + at[0].length).trim() };
  }
  const date = parseTimelineDate(text);
  if (date) return { ...date, text: '' };
  return { when: '', year: null, start: '', end: '', text };
}

/** A timeline's entries, earliest first. A line with no date keeps its place
 * among them. */
export function parseTimeline(lines: string): TimelineEntry[] {
  const entries = lines
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map(parseLine);
  const dated = entries.filter((entry) => entry.year !== null);
  // Stable: two on the same day stay in the order they were typed.
  dated.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return entries.map((entry) => (entry.year === null ? entry : dated.shift()!));
}

export function timelinePages(entries: readonly TimelineEntry[]): TimelinePage[] {
  const pages = Math.ceil(entries.length / MAX_TIMELINE_ENTRIES);
  return Array.from({ length: pages }, (_, i) => ({
    entries: entries.slice(i * MAX_TIMELINE_ENTRIES, (i + 1) * MAX_TIMELINE_ENTRIES),
    page: i + 1,
    pages,
  }));
}

/** An entry in one line, for a caption: "2024 OCT · Published the MVP". */
export const timelineEntryLabel = (entry: TimelineEntry): string => {
  const { when, year } = entry;
  const date = year === null ? '' : when.includes(String(year)) ? when : `${year} ${when}`.trim();
  return [date, entry.text].filter(Boolean).join(' · ');
};

/** Whether an entry has begun; null without a date. */
export const hasBegun = (entry: TimelineEntry, today: string): boolean | null =>
  entry.year === null ? null : entry.start <= today;

/**
 * Which entry of the whole timeline "today" comes before: the first yet to
 * begin. -1 when it is not between two of them - a timeline that is all
 * behind, or all ahead, is not divided by today.
 */
export function todayBefore(entries: readonly TimelineEntry[], today: string): number {
  const at = entries.findIndex((entry) => hasBegun(entry, today) === false);
  return at > 0 && entries.slice(0, at).some((entry) => entry.year !== null) ? at : -1;
}
