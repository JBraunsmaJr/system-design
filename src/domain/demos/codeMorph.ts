/**
 * How a code segment moves from one state to the next (pure).
 *
 * The author writes states; this works out the animation. Everything here is
 * a function of (state A, state B, progress from 0 to 1), with no clock and
 * no DOM, so the stage and a frame-by-frame exporter draw the same thing.
 */

/**
 * Line numbers (1-based) from text such as "2-4, 7". Anything that does not
 * parse is skipped, so a half-typed range ("2-") emphasizes nothing rather
 * than failing. Numbers past `lineCount` are dropped.
 */
export function parseLineRanges(input: string | undefined, lineCount: number): Set<number> {
  const lines = new Set<number>();
  if (!input) return lines;
  for (const part of input.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) continue;
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    const [from, to] = start <= end ? [start, end] : [end, start];
    for (let n = Math.max(1, from); n <= Math.min(lineCount, to); n++) lines.add(n);
  }
  return lines;
}

/** What a state's emphasis text asks for. */
export interface Emphasis {
  /** Whole lines, 1-based. */
  lines: Set<number>;
  /** Parts of lines, as offsets into the code: in order, not overlapping. */
  marks: { from: number; to: number }[];
}

/**
 * Reads emphasis text: a list of entries separated by commas.
 *
 *   7        line 7
 *   2-4      lines 2 to 4
 *   3:54-64  characters 54 to 64 of line 3
 *   3:54     one character
 *
 * Lines and characters count from 1 and ranges include both ends. An entry
 * that does not parse is skipped rather than failing (it may be half typed),
 * and one that points past the code is clipped to it.
 */
export function parseEmphasis(input: string | undefined, code: string): Emphasis {
  const codeLines = splitLines(code);
  const lines = parseLineRanges(input, codeLines.length);
  const found: { from: number; to: number }[] = [];
  if (input) {
    const starts: number[] = [];
    let offset = 0;
    for (const line of codeLines) {
      starts.push(offset);
      offset += line.length + 1;
    }
    for (const part of input.split(',')) {
      const match = /^\s*(\d+)\s*:\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
      if (!match) continue;
      const line = Number(match[1]);
      if (line < 1 || line > codeLines.length) continue;
      const a = Number(match[2]);
      const b = match[3] === undefined ? a : Number(match[3]);
      const first = Math.max(1, Math.min(a, b));
      const last = Math.min(codeLines[line - 1].length, Math.max(a, b));
      if (last < first) continue;
      found.push({ from: starts[line - 1] + first - 1, to: starts[line - 1] + last });
    }
  }
  found.sort((x, y) => x.from - y.from);
  const marks: Emphasis['marks'] = [];
  for (const mark of found) {
    const last = marks[marks.length - 1];
    if (last && mark.from <= last.to) last.to = Math.max(last.to, mark.to);
    else marks.push(mark);
  }
  return { lines, marks };
}

export const splitLines = (code: string): string[] => code.replace(/\r\n?/g, '\n').split('\n');

/** One line of a morph: where it is before, and where after. */
export interface MorphLine {
  /** Unique within the morph. */
  key: string;
  text: string;
  /** 0-based row before; null for a line the new state adds. */
  from: number | null;
  /** 0-based row after; null for a line the new state removes. */
  to: number | null;
}

/**
 * Pairs up the lines two versions of a snippet share (longest common
 * subsequence, on exact text), so a kept line moves to its new row while
 * added and removed lines fade. Ordered as the new version reads, with each
 * removed line placed where it used to be.
 */
export function morphLines(before: string, after: string): MorphLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const n = a.length;
  const m = b.length;
  // lcs[i][j]: length of the longest common subsequence of a[i..] and b[j..].
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const lines: MorphLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      lines.push({ key: `k${i}-${j}`, text: b[j], from: i, to: j });
      i++;
      j++;
    } else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) {
      lines.push({ key: `r${i}`, text: a[i], from: i, to: null });
      i++;
    } else {
      lines.push({ key: `a${j}`, text: b[j], from: null, to: j });
      j++;
    }
  }
  return lines;
}

/** What the code panel needs to know about a state. */
export interface CodeFrameState {
  code: string;
  /** What is emphasized: lines and parts of lines. See parseEmphasis. */
  emphasis?: string;
  output?: string;
}

/** A marked stretch of one line, in columns. */
export interface CodeFrameMark {
  from: number;
  to: number;
  /** 0 to 1: how far the mark has arrived (or, leaving, how much is left). */
  strength: number;
}

/** Lines outside the emphasis are drawn at this opacity. */
export const DIMMED_LINE_OPACITY = 0.3;

export interface CodeFrameLine {
  key: string;
  text: string;
  /** Row, possibly fractional mid-move. */
  row: number;
  /** Presence: 0 for a line not there yet (or gone), 1 for one that is. */
  opacity: number;
  /** 1 when fully lit, DIMMED_LINE_OPACITY when dimmed, between mid-change. */
  emphasis: number;
  /** Marked stretches, in order and not overlapping. Each is lit whatever
   * the line's own emphasis, by its strength. */
  marks: CodeFrameMark[];
  /** The row whose syntax colors this line takes, and from which state. */
  source: { state: 'before' | 'after'; row: number };
}

export interface CodeFrame {
  lines: CodeFrameLine[];
  /** Height of the code in rows, possibly fractional mid-change. */
  rows: number;
  /**
   * The output panel: how much of it is revealed (0 to 1), and its lines,
   * which move like the code's when the output changes between two states.
   */
  output: { text: string; reveal: number; lines: CodeFrameLine[]; rows: number } | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Ease in and out (cubic). Applied by the caller's clock, not here. */
export function easeInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

type Range = { from: number; to: number };

/** Each line's marks, in its own columns: sorted, clipped, overlaps joined. */
export function marksByLine(code: string, codeMarks: readonly Range[] | undefined): Range[][] {
  const lines = splitLines(code);
  const result: Range[][] = lines.map(() => []);
  const marks = [...(codeMarks ?? [])].sort((a, b) => a.from - b.from);
  if (marks.length === 0) return result;
  let start = 0;
  lines.forEach((line, row) => {
    const end = start + line.length;
    for (const mark of marks) {
      const from = Math.max(mark.from, start) - start;
      const to = Math.min(mark.to, end) - start;
      if (to <= from) continue;
      const last = result[row][result[row].length - 1];
      if (last && from <= last.to) last.to = Math.max(last.to, to);
      else result[row].push({ from, to });
    }
    start = end + 1;
  });
  return result;
}

/**
 * How lit each line is. With nothing emphasized every line is lit; once a
 * line or a mark is, the lines that are not emphasized dim (a mark then
 * lights its own stretch of a dimmed line).
 */
function emphasisLevels(lit: Set<number>, marks: Range[][]): number[] {
  const anything = lit.size > 0 || marks.some((m) => m.length > 0);
  return Array.from({ length: marks.length }, (_, row) =>
    !anything || lit.has(row + 1) ? 1 : DIMMED_LINE_OPACITY,
  );
}

const solid = (marks: Range[]): CodeFrameMark[] => marks.map((m) => ({ ...m, strength: 1 }));

/**
 * The marks of a line that is in both states, `t` of the way from the old
 * ones to the new: a stretch marked in both stays, one only in the new
 * arrives, one only in the old leaves.
 */
function blendMarks(before: Range[], after: Range[], t: number): CodeFrameMark[] {
  const cuts = [...new Set([...before, ...after].flatMap((m) => [m.from, m.to]))].sort(
    (a, b) => a - b,
  );
  const covers = (marks: Range[], from: number, to: number) =>
    marks.some((m) => m.from <= from && m.to >= to);
  const blended: CodeFrameMark[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const strength = lerp(covers(before, from, to) ? 1 : 0, covers(after, from, to) ? 1 : 0, t);
    if (strength <= 0) continue;
    const last = blended[blended.length - 1];
    if (last && last.to === from && last.strength === strength) last.to = to;
    else blended.push({ from, to, strength });
  }
  return blended;
}

type LinesState = { code: string; emphasis?: string };

/** The lines of a text `t` of the way from one version of it to another. */
function linesAt(
  before: LinesState | null,
  after: LinesState,
  t: number,
): { lines: CodeFrameLine[]; rows: number } {
  const afterEmphasis = parseEmphasis(after.emphasis, after.code);
  const afterMarks = marksByLine(after.code, afterEmphasis.marks);
  const afterLevels = emphasisLevels(afterEmphasis.lines, afterMarks);
  const afterRows = afterLevels.length;

  if (!before) {
    return {
      lines: splitLines(after.code).map((text, row) => ({
        key: `a${row}`,
        text,
        row,
        opacity: 1,
        emphasis: afterLevels[row],
        marks: solid(afterMarks[row]),
        source: { state: 'after', row },
      })),
      rows: afterRows,
    };
  }

  const beforeEmphasis = parseEmphasis(before.emphasis, before.code);
  const beforeMarks = marksByLine(before.code, beforeEmphasis.marks);
  const beforeLevels = emphasisLevels(beforeEmphasis.lines, beforeMarks);
  const fadeOut = 1 - clamp01(t * 2);
  const fadeIn = clamp01(t * 2 - 1);

  const lines: CodeFrameLine[] = morphLines(before.code, after.code).map((line) => {
    if (line.from !== null && line.to !== null) {
      return {
        key: line.key,
        text: line.text,
        row: lerp(line.from, line.to, t),
        opacity: 1,
        emphasis: lerp(beforeLevels[line.from], afterLevels[line.to], t),
        marks: blendMarks(beforeMarks[line.from], afterMarks[line.to], t),
        source: { state: 'after', row: line.to },
      };
    }
    if (line.from !== null) {
      return {
        key: line.key,
        text: line.text,
        row: line.from,
        opacity: fadeOut,
        emphasis: beforeLevels[line.from],
        marks: solid(beforeMarks[line.from]),
        source: { state: 'before', row: line.from },
      };
    }
    const row = line.to as number;
    return {
      key: line.key,
      text: line.text,
      row,
      opacity: fadeIn,
      emphasis: afterLevels[row],
      marks: solid(afterMarks[row]),
      source: { state: 'after', row },
    };
  });
  return { lines, rows: lerp(beforeLevels.length, afterRows, t) };
}

/**
 * The code panel at `progress` of the way from `before` to `after`. With no
 * `before` (the first state shown) the result is simply `after`.
 *
 * Kept lines travel for the whole move. Removed lines are gone by halfway
 * and added lines appear from halfway, so the two never overlap in a row
 * that is changing hands. Output that both states have moves the same way.
 */
export function codeFrameAt(
  before: CodeFrameState | null,
  after: CodeFrameState,
  progress: number,
): CodeFrame {
  const t = before ? clamp01(progress) : 1;
  const code = linesAt(before, after, t);

  let output: CodeFrame['output'] = null;
  if (after.output && before?.output && before.output !== after.output) {
    output = {
      text: after.output,
      reveal: 1,
      ...linesAt({ code: before.output }, { code: after.output }, t),
    };
  } else if (after.output) {
    // New output arrives in the second half, after the code has settled
    // enough to read.
    const reveal = !before || before.output ? 1 : clamp01(t * 2 - 1);
    output = { text: after.output, reveal, ...linesAt(null, { code: after.output }, 1) };
  } else if (before?.output) {
    const leaving = linesAt(null, { code: before.output }, 1);
    output = {
      text: before.output,
      reveal: 1 - clamp01(t * 2),
      rows: leaving.rows,
      // These are the old state's lines, and are colored as it colors them.
      lines: leaving.lines.map((line) => ({
        ...line,
        source: { state: 'before', row: line.source.row },
      })),
    };
  }

  return { ...code, output };
}
