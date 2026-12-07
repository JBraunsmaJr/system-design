/**
 * Marks: stretches of a code state's text that are emphasized, smaller than
 * a line - a call, an argument, a value (pure).
 *
 * A mark is a pair of character offsets into the state's code. Offsets are
 * what a text selection gives, and they survive the code being edited
 * because every edit is carried through them (remapMarks).
 */
import { marksByLine, parseEmphasis, splitLines } from './codeMorph.ts';

export { marksByLine };

export interface CodeMark {
  /** Offset of the first marked character. */
  from: number;
  /** Offset just past the last one. */
  to: number;
}

const normalizeNewlines = (code: string) => code.replace(/\r\n?/g, '\n');

/**
 * Marks in order, inside `length`, with empty ones dropped and any that
 * overlap or touch joined into one.
 */
export function normalizeMarks(marks: readonly CodeMark[] | undefined, length: number): CodeMark[] {
  const clipped = (marks ?? [])
    .map((m) => ({
      from: Math.max(0, Math.min(length, Math.trunc(m.from))),
      to: Math.max(0, Math.min(length, Math.trunc(m.to))),
    }))
    .filter((m) => m.to > m.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: CodeMark[] = [];
  for (const mark of clipped) {
    const last = merged[merged.length - 1];
    if (last && mark.from <= last.to) last.to = Math.max(last.to, mark.to);
    else merged.push({ ...mark });
  }
  return merged;
}

/** Whether every character of [from, to) is marked. */
export function isMarked(marks: readonly CodeMark[], from: number, to: number): boolean {
  return to > from && marks.some((m) => m.from <= from && m.to >= to);
}

/**
 * Marks [from, to), or unmarks it when all of it is marked already - what
 * pressing "emphasize" on a selection does.
 */
export function toggleMark(
  marks: readonly CodeMark[] | undefined,
  from: number,
  to: number,
  length: number,
): CodeMark[] {
  const current = normalizeMarks(marks, length);
  if (to <= from) return current;
  if (!isMarked(current, from, to)) return normalizeMarks([...current, { from, to }], length);
  return normalizeMarks(
    current.flatMap((m) => {
      if (m.to <= from || m.from >= to) return [m];
      return [
        { from: m.from, to: Math.min(m.to, from) },
        { from: Math.max(m.from, to), to: m.to },
      ];
    }),
    length,
  );
}

/**
 * The marks after the code is edited from `before` to `after`.
 *
 * The edit is taken to be one replaced stretch (what typing, pasting and
 * deleting are): everything before it stays put, everything after it shifts,
 * and a mark the edit reaches into keeps the part that survives. Text typed
 * inside a mark joins it; text typed at either edge does not.
 */
export function remapMarks(
  marks: readonly CodeMark[] | undefined,
  before: string,
  after: string,
): CodeMark[] {
  if (!marks || marks.length === 0) return [];
  if (before === after) return normalizeMarks(marks, after.length);
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  // The replaced stretch is [prefix, removedEnd) in `before`.
  const removedEnd = before.length - suffix;
  const delta = after.length - before.length;
  const move = (offset: number, edge: 'start' | 'end'): number => {
    if (offset < prefix || (offset === prefix && edge === 'end')) return offset;
    if (offset > removedEnd || (offset === removedEnd && edge === 'start')) return offset + delta;
    // Inside what was replaced: a start falls to after it, an end to before.
    return edge === 'start' ? removedEnd + delta : prefix;
  };
  return normalizeMarks(
    marks.map((m) => ({ from: move(m.from, 'start'), to: move(m.to, 'end') })),
    after.length,
  );
}

/** The 1-based lines that [from, to) touches. A caret counts as its line. */
export function linesOfRange(code: string, from: number, to: number): number[] {
  const text = normalizeNewlines(code);
  const lineAt = (offset: number) => {
    let line = 1;
    const stop = Math.max(0, Math.min(text.length, offset));
    for (let i = 0; i < stop; i++) if (text[i] === '\n') line++;
    return line;
  };
  const first = lineAt(from);
  // A selection that ends at the very start of a line does not include it.
  const last = to > from && text[to - 1] === '\n' ? lineAt(to - 1) : lineAt(to);
  const lines: number[] = [];
  for (let n = first; n <= Math.max(first, last); n++) lines.push(n);
  return lines;
}

/** Line numbers as the text people type: "2-4, 7". */
export function formatLineRanges(lines: Iterable<number>): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}-${sorted[j]}`);
    i = j;
  }
  return parts.join(', ');
}

/**
 * Emphasis as the text people read and type (see parseEmphasis): lines as
 * "2-4", parts of lines as "3:54-64", in the order they come in the code.
 */
export function formatEmphasis(
  lines: Iterable<number>,
  marks: readonly CodeMark[],
  code: string,
): string {
  const entries: { line: number; order: number; text: string }[] = [];
  const lineText = formatLineRanges(lines);
  if (lineText) {
    for (const text of lineText.split(', '))
      entries.push({ line: parseInt(text, 10), order: 0, text });
  }
  marksByLine(code, marks).forEach((row, index) => {
    for (const mark of row) {
      const columns = mark.to - mark.from === 1 ? `${mark.to}` : `${mark.from + 1}-${mark.to}`;
      entries.push({ line: index + 1, order: 1 + mark.from, text: `${index + 1}:${columns}` });
    }
  });
  return entries
    .sort((a, b) => a.line - b.line || a.order - b.order)
    .map((e) => e.text)
    .join(', ');
}

/**
 * The emphasis with the text at [from, to) added as a part-of-a-line entry,
 * or with it taken out when all of it is emphasized that way already.
 */
export function toggleEmphasisRange(
  emphasis: string | undefined,
  code: string,
  from: number,
  to: number,
): string {
  const { lines, marks } = parseEmphasis(emphasis, code);
  return formatEmphasis(lines, toggleMark(marks, from, to, code.length), code);
}

/**
 * The emphasis with whole `lines` added - or taken away when every one of
 * them is emphasized already.
 */
export function toggleEmphasisLines(
  emphasis: string | undefined,
  code: string,
  lines: readonly number[],
): string {
  const current = parseEmphasis(emphasis, code);
  const lineCount = splitLines(code).length;
  const lit = current.lines;
  const wanted = lines.filter((n) => n >= 1 && n <= lineCount);
  if (wanted.length > 0 && wanted.every((n) => lit.has(n))) for (const n of wanted) lit.delete(n);
  else for (const n of wanted) lit.add(n);
  return formatEmphasis(lit, current.marks, code);
}

/** The one stretch that differs between two versions of a text. */
function editBetween(before: string, after: string) {
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  return {
    /** [prefix, removedEnd) of `before` was replaced ... */
    prefix,
    removedEnd: before.length - suffix,
    /** ... by this. */
    inserted: after.slice(prefix, after.length - suffix),
  };
}

const countNewlines = (text: string) => text.split('\n').length - 1;

/**
 * Emphasized line numbers after the code is edited: lines above the edit
 * keep their number, lines below it move with the lines added or removed,
 * and a line that was deleted is no longer emphasized.
 */
function remapLines(lines: ReadonlySet<number>, before: string, after: string): Set<number> {
  if (lines.size === 0 || before === after) return new Set(lines);
  const { prefix, removedEnd, inserted } = editBetween(before, after);
  const removed = before.slice(prefix, removedEnd);
  const shift = countNewlines(inserted) - countNewlines(removed);
  const result = new Set<number>();
  let start = 0;
  splitLines(before).forEach((text, index) => {
    const number = index + 1;
    const end = start + text.length;
    if (lines.has(number)) {
      // A break typed at the very start of a line pushes that line down.
      const pushedDown =
        start === prefix && removed === '' && inserted.includes('\n') && text !== '';
      if (start < prefix || (start === prefix && !pushedDown)) result.add(number);
      else if (start >= removedEnd) result.add(number + shift);
      // Its start was deleted: what is left of it joined the line the edit
      // began on - unless nothing is left.
      else if (end > removedEnd)
        result.add(countNewlines(before.slice(0, prefix)) + 1 + countNewlines(inserted));
    }
    start = end + 1;
  });
  return result;
}

/**
 * The emphasis text after the code is edited from `before` to `after`, so
 * that it stays on the code it was put on. Text that needs no change is
 * returned as it was typed.
 */
export function remapEmphasis(emphasis: string | undefined, before: string, after: string): string {
  if (!emphasis) return '';
  const { lines, marks } = parseEmphasis(emphasis, before);
  const next = formatEmphasis(
    remapLines(lines, before, after),
    remapMarks(marks, before, after),
    after,
  );
  return next === formatEmphasis(lines, marks, before) ? emphasis : next;
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_$]/u.test(ch);

/** The word the caret is in or beside, or null when it is beside none. */
export function wordAt(code: string, offset: number): CodeMark | null {
  let from = offset;
  let to = offset;
  while (from > 0 && isWordChar(code[from - 1])) from--;
  while (to < code.length && isWordChar(code[to])) to++;
  return to > from ? { from, to } : null;
}

/**
 * A selection with the spaces at its ends left out, so a mark made from a
 * loose drag does not highlight blank space.
 */
export function trimRange(code: string, from: number, to: number): CodeMark {
  let a = from;
  let b = to;
  while (a < b && /\s/.test(code[a])) a++;
  while (b > a && /\s/.test(code[b - 1])) b--;
  return { from: a, to: b };
}
