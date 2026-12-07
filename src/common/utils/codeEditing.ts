/**
 * What the keys a programmer expects do in a plain text area (pure).
 *
 * Each function works out one replacement of a stretch of text and where the
 * selection lands after it; the caller applies it. Nothing here touches the
 * DOM, so it is tested without a browser.
 */

/** One indent level. Spaces, so a snippet looks the same wherever it is drawn. */
export const INDENT = '  ';

export interface TextEdit {
  /** Replace [from, to) of the text ... */
  from: number;
  to: number;
  /** ... with this. */
  insert: string;
  /** The selection afterwards, in the edited text. */
  selectionStart: number;
  selectionEnd: number;
}

const lineStart = (value: string, offset: number) => value.lastIndexOf('\n', offset - 1) + 1;
const lineEnd = (value: string, offset: number) => {
  const end = value.indexOf('\n', offset);
  return end === -1 ? value.length : end;
};

/**
 * Tab. With a caret or a selection inside one line it types an indent; with
 * a selection across lines it indents each of them.
 */
export function indentEdit(value: string, start: number, end: number): TextEdit {
  if (!value.slice(start, end).includes('\n')) {
    return {
      from: start,
      to: end,
      insert: INDENT,
      selectionStart: start + INDENT.length,
      selectionEnd: start + INDENT.length,
    };
  }
  const from = lineStart(value, start);
  // A selection that ends at the start of a line does not include that line.
  const to = lineEnd(value, value[end - 1] === '\n' ? end - 1 : end);
  const lines = value.slice(from, to).split('\n');
  const insert = lines.map((line) => (line === '' ? line : INDENT + line)).join('\n');
  return {
    from,
    to,
    insert,
    selectionStart: start + (lines[0] === '' ? 0 : INDENT.length),
    selectionEnd: end + (insert.length - (to - from)),
  };
}

/** Shift+Tab: takes one indent level (or a tab) off every selected line. */
export function outdentEdit(value: string, start: number, end: number): TextEdit | null {
  const from = lineStart(value, start);
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end);
  const lines = value.slice(from, to).split('\n');
  const removed = lines.map((line) => {
    if (line.startsWith('\t')) return 1;
    let n = 0;
    while (n < INDENT.length && line[n] === ' ') n++;
    return n;
  });
  const total = removed.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  return {
    from,
    to,
    insert: lines.map((line, i) => line.slice(removed[i])).join('\n'),
    selectionStart: Math.max(from, start - removed[0]),
    selectionEnd: Math.max(from, end - total),
  };
}

/**
 * Enter: the new line starts at the indentation of the one it came from,
 * one level deeper after an opening bracket or a colon.
 */
export function newlineEdit(value: string, start: number, end: number): TextEdit {
  const line = value.slice(lineStart(value, start), start);
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  const deeper = /[{[(:]\s*$/.test(line) ? INDENT : '';
  const insert = `\n${indent}${deeper}`;
  return {
    from: start,
    to: end,
    insert,
    selectionStart: start + insert.length,
    selectionEnd: start + insert.length,
  };
}

/** The text after an edit. */
export function applyTextEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.from) + edit.insert + value.slice(edit.to);
}
