import { Prism } from './prismSetup.ts';

/** A run of text in one color. `className` is empty for plain text. */
export interface HighlightRun {
  text: string;
  className: string;
}

type PrismToken = string | { type: string; alias?: string | string[]; content: PrismContent };
type PrismContent = PrismToken | PrismToken[];

/**
 * Highlights `code` line by line: one array of colored runs per line.
 *
 * Highlighting a line on its own gets multi-line constructs wrong (a block
 * comment, a template string), so the whole snippet is tokenized once and
 * the tokens are then split at line breaks, each piece keeping the classes
 * of the token it came from. That is what lets a line be drawn, moved and
 * faded by itself and still be colored correctly.
 */
export function highlightLines(code: string, languageId: string): HighlightRun[][] {
  const normalized = code.replace(/\r\n?/g, '\n');
  const grammar = Prism.languages[languageId];
  const lines: HighlightRun[][] = [[]];

  const push = (text: string, className: string) => {
    const parts = text.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part !== '') lines[lines.length - 1].push({ text: part, className });
    });
  };

  const walk = (content: PrismContent, classes: string) => {
    if (typeof content === 'string') {
      push(content, classes);
    } else if (Array.isArray(content)) {
      for (const item of content) walk(item, classes);
    } else {
      const alias = Array.isArray(content.alias) ? content.alias.join(' ') : (content.alias ?? '');
      // Prism's own markup nests spans; one span carrying the innermost
      // token's classes colors the same, since inner rules win there too.
      walk(content.content, `token ${content.type}${alias ? ` ${alias}` : ''}`);
    }
  };

  if (!grammar) push(normalized, '');
  else walk(Prism.tokenize(normalized, grammar) as PrismToken[], '');
  return lines;
}

/** A run, and how strongly it is marked (0 when it is not). */
export interface MarkedRun extends HighlightRun {
  strength: number;
}

/**
 * One line's runs cut at the edges of its marks, so a mark that starts or
 * ends inside a token can be drawn. `marks` are in the line's columns, in
 * order and not overlapping.
 */
export function splitRunsAtMarks(
  runs: readonly HighlightRun[],
  marks: readonly { from: number; to: number; strength?: number }[],
): MarkedRun[] {
  if (marks.length === 0) return runs.map((run) => ({ ...run, strength: 0 }));
  const pieces: MarkedRun[] = [];
  let column = 0;
  let next = 0;
  for (const run of runs) {
    let offset = 0;
    while (offset < run.text.length) {
      const at = column + offset;
      while (next < marks.length && marks[next].to <= at) next++;
      const mark = marks[next];
      const inside = !!mark && mark.from <= at;
      const until = Math.min(
        column + run.text.length,
        inside ? mark.to : mark ? mark.from : Infinity,
      );
      pieces.push({
        text: run.text.slice(offset, until - column),
        className: run.className,
        strength: inside ? (mark.strength ?? 1) : 0,
      });
      offset = until - column;
    }
    column += run.text.length;
  }
  return pieces;
}

/** Consecutive pieces with the same strength, so a mark is one box however
 * many tokens it covers. */
export function groupByStrength(pieces: readonly MarkedRun[]): MarkedRun[][] {
  const groups: MarkedRun[][] = [];
  for (const piece of pieces) {
    const last = groups[groups.length - 1];
    if (last && last[0].strength === piece.strength) last.push(piece);
    else groups.push([piece]);
  }
  return groups;
}
