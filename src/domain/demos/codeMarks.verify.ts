/**
 * Verification for marks - emphasis on part of a line - and the editing
 * keys of the code field (src/domain/demos/codeMarks.ts,
 * src/common/utils/codeEditing.ts, and marks in codeMorph.ts).
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/codeMarks.verify.ts
 */
import {
  applyTextEdit,
  indentEdit,
  newlineEdit,
  outdentEdit,
  type TextEdit,
} from '../../common/utils/codeEditing';
import { groupByStrength, splitRunsAtMarks } from '../../common/utils/prismLines';
import {
  type CodeMark,
  formatLineRanges,
  isMarked,
  linesOfRange,
  marksByLine,
  normalizeMarks,
  formatEmphasis,
  remapMarks,
  remapEmphasis,
  toggleEmphasisLines,
  toggleEmphasisRange,
  toggleMark,
  trimRange,
  wordAt,
} from './codeMarks';
import { codeFrameAt, DIMMED_LINE_OPACITY, parseEmphasis } from './codeMorph';
import { withCodeStateAdded } from './demoEditing';
import { parseDemo } from './demoTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}
const show = (marks: readonly CodeMark[]) => marks.map((m) => `${m.from}-${m.to}`).join(',');
/** The marked text itself: what a reader would see highlighted. */
const marked = (code: string, marks: readonly CodeMark[]) =>
  marks.map((m) => code.slice(m.from, m.to)).join('|');

console.log('=== Normalizing ===');
assert(
  show(
    normalizeMarks(
      [
        { from: 8, to: 12 },
        { from: 0, to: 3 },
        { from: 2, to: 5 },
        { from: 5, to: 6 },
        { from: 4, to: 4 },
      ],
      10,
    ),
  ) === '0-6,8-10',
  'marks are ordered, clipped to the text, emptied of nothing, and joined where they touch',
);
console.log('=== Toggling ===');
const code = 'const ok = validate(token);';
const callFrom = code.indexOf('validate');
const call = { from: callFrom, to: callFrom + 'validate'.length };
let marks = toggleMark([], call.from, call.to, code.length);
assert(marked(code, marks) === 'validate', 'a selection becomes a mark');
assert(
  isMarked(marks, call.from + 2, call.to) && !isMarked(marks, 0, 5),
  'which can be asked about',
);
marks = toggleMark(marks, call.from, call.to, code.length);
assert(marks.length === 0, 'the same selection again removes it');
marks = toggleMark([{ from: 0, to: 10 }], 3, 6, code.length);
assert(show(marks) === '0-3,6-10', 'part of a mark can be taken back out');
marks = toggleMark([{ from: 0, to: 4 }], 2, 8, code.length);
assert(show(marks) === '0-8', 'a selection that is only partly marked extends the mark');

console.log('=== Following edits ===');
const follow = (before: string, after: string, text: string) => {
  const from = before.indexOf(text);
  return marked(after, remapMarks([{ from, to: from + text.length }], before, after));
};
assert(
  follow('const ok = validate(token);', 'const isOk = validate(token);', 'validate') === 'validate',
  'typing before a mark moves it along',
);
assert(
  follow('const ok = validate(token);', 'const ok = validate(token, now);', 'validate') ===
    'validate',
  'typing after it leaves it alone',
);
assert(
  follow('validate(token)', 'validateAll(token)', 'validate') === 'validate',
  'typing at its end does not join it',
);
assert(
  follow('a validate(token)', 'a xvalidate(token)', 'validate') === 'validate',
  'nor does typing at its start',
);
assert(
  follow('validate(token)', 'valiXdate(token)', 'validate') === 'valiXdate',
  'typing inside it does',
);
assert(
  follow('one validate two', 'one vali two', 'validate') === 'vali',
  'deleting its end keeps what is left',
);
assert(
  remapMarks([{ from: 4, to: 12 }], 'one validate two', 'one two').length === 0,
  'deleting all of it removes the mark',
);
assert(
  follow('a\nb\nvalidate()', 'b\nvalidate()', 'validate') === 'validate',
  'deleting a line above moves it up',
);
assert(remapMarks(undefined, 'a', 'b').length === 0, 'no marks stay no marks');

console.log('=== By line ===');
const two = 'read(a);\nvalidate(b);';
const byLine = marksByLine(two, [
  { from: 0, to: 4 },
  { from: 5, to: 13 },
]);
assert(
  byLine.length === 2 &&
    byLine[0].map((m) => `${m.from}-${m.to}`).join() === '0-4,5-8' &&
    byLine[1].map((m) => `${m.from}-${m.to}`).join() === '0-4',
  'a mark across a line break is cut at it, in each line own columns',
);
assert(linesOfRange(two, 2, 2).join() === '1', 'a caret is on its line');
assert(linesOfRange(two, 2, 12).join() === '1,2', 'a selection touches every line it crosses');
assert(linesOfRange(two, 0, 9).join() === '1', 'but not a line it only reaches the start of');
assert(formatLineRanges([7, 2, 3, 4, 2]) === '2-4, 7', 'line numbers are written as ranges');
const w = wordAt(code, callFrom + 3);
assert(!!w && code.slice(w.from, w.to) === 'validate', 'the word under a caret is found');
assert(wordAt('a  b', 2) === null, 'and none between words');
const t = trimRange('  ok = 1;  ', 0, 11);
assert(
  '  ok = 1;  '.slice(t.from, t.to) === 'ok = 1;',
  'a loose selection is trimmed of blank ends',
);

console.log('=== On stage ===');
const before = { code: two };
const after = { code: two, emphasis: '2:1-8' };
const still = codeFrameAt(null, after, 1);
assert(
  still.lines[0].emphasis === DIMMED_LINE_OPACITY &&
    still.lines[1].emphasis === DIMMED_LINE_OPACITY,
  'a mark alone dims every line',
);
assert(
  still.lines[1].marks.length === 1 &&
    still.lines[1].marks[0].from === 0 &&
    still.lines[1].marks[0].to === 8 &&
    still.lines[1].marks[0].strength === 1 &&
    still.lines[0].marks.length === 0,
  'and lights its own stretch',
);
const withLine = codeFrameAt(null, { ...after, emphasis: '1, 2:1-8' }, 1);
assert(
  withLine.lines[0].emphasis === 1 && withLine.lines[1].emphasis === DIMMED_LINE_OPACITY,
  'emphasized lines and marks combine',
);
const mid = codeFrameAt(before, after, 0.5);
assert(mid.lines[1].marks[0].strength === 0.5, 'a new mark arrives over the move');
const leaving = codeFrameAt(after, before, 0.25);
assert(leaving.lines[1].marks[0].strength === 0.75, 'and an old one leaves');
assert(codeFrameAt(after, before, 1).lines[1].marks.length === 0, 'completely');
const shifted = codeFrameAt(after, { code: two, emphasis: '2:5-11' }, 0.5);
assert(
  shifted.lines[1].marks.map((m) => `${m.from}-${m.to}@${m.strength}`).join() ===
    '0-4@0.5,4-8@1,8-11@0.5',
  'a mark that moves along a line keeps the part both states mark',
);
assert(
  codeFrameAt(null, { code: two }, 1).lines.every((l) => l.emphasis === 1 && l.marks.length === 0),
  'with nothing emphasized every line is lit',
);

console.log('=== Drawing ===');
const runs = [
  { text: 'const ', className: 'token keyword' },
  { text: 'ok', className: '' },
];
const pieces = splitRunsAtMarks(runs, [{ from: 3, to: 7 }]);
assert(
  pieces.map((p) => `${p.text}:${p.strength}`).join('|') === 'con:0|st :1|o:1|k:0',
  'a mark that starts and ends inside tokens cuts them',
);
assert(pieces[1].className === 'token keyword', 'and each piece keeps its color');
assert(groupByStrength(pieces).length === 3, 'a mark over several tokens is drawn as one box');
assert(splitRunsAtMarks(runs, []).length === 2, 'no marks, no cuts');

console.log('=== The emphasis list ===');
const sample = 'const a = 1;\nconst total = add(a, b);\nreturn total;';
const read = (text: string) => {
  const e = parseEmphasis(text, sample);
  return `${[...e.lines].join()}|${marked(sample, e.marks)}`;
};
assert(read('2-3') === '2,3|', 'lines are read as before');
assert(read('2:15-23') === '|add(a, b)', 'line:from-to is characters of that line, counted from 1');
assert(read('1, 2:15-17, 3') === '1,3|add', 'lines and parts of lines mix in one list');
assert(read('2:7') === '|t', 'one character needs no range');
assert(read('2:17-15') === '|add', 'a reversed range still counts');
assert(read('2:15-999') === '|add(a, b);', 'a range past the end of the line stops at it');
assert(
  read('9:1-4, 2:900-950, 2:, 2:x-3, :4') === '|',
  'what points nowhere or does not parse is skipped',
);
assert(read('2:7-11, 2:10-20') === '|total = add(a,', 'overlapping entries are one stretch');
assert(read(' 2 : 15 - 17 ') === '|add', 'spaces are allowed');
const addFrom = sample.indexOf('add');
assert(
  formatEmphasis([3, 1], [{ from: addFrom, to: addFrom + 3 }], sample) === '1, 2:15-17, 3',
  'entries are written in the order they come in the code',
);
assert(
  formatEmphasis([2], [{ from: 6, to: 7 }], sample) === '1:7, 2',
  'a single character is written without a range',
);
assert(
  formatEmphasis([], [{ from: 6, to: 18 }], sample) === '1:7-12, 2:1-5',
  'a stretch across a line break becomes an entry for each line',
);
assert(
  toggleEmphasisRange('3', sample, addFrom, addFrom + 9) === '2:15-23, 3',
  'emphasizing a selection adds its entry, keeping the rest',
);
assert(
  toggleEmphasisRange('2:15-23, 3', sample, addFrom, addFrom + 9) === '3',
  'and again removes it',
);
assert(toggleEmphasisLines('2:15-17', sample, [1, 2]) === '1-2, 2:15-17', 'lines are added');
assert(
  toggleEmphasisLines('1-3, 2:15-17', sample, [2, 3]) === '1, 2:15-17',
  'and taken away when all are emphasized already',
);
assert(toggleEmphasisLines('2', sample, [9]) === '2', 'lines the code does not have are ignored');

console.log('=== The list follows the code ===');
const edited = (text: string, after: string) => remapEmphasis(text, sample, after);
assert(
  edited('3, 2:15-17', `// sum\n${sample}`) === '3:15-17, 4',
  'a line added above moves every entry down',
);
assert(
  edited('1, 2:15-17', sample.replace('total = ', 'sum = ')) === '1, 2:13-15',
  'typing earlier on a line moves its characters along',
);
assert(
  edited('3, 2:15-17', sample.replace('const a = 1;\n', '')) === '1:15-17, 2',
  'a line deleted above moves them up',
);
assert(
  edited('1, 2:15-17', sample.replace('\nconst total = add(a, b);', '')) === '1',
  'an emphasized line that is deleted leaves the list',
);
assert(
  edited('2', sample.replace('add(a, b);', 'add(a, b); // here')) === '2',
  'typing at the end of an emphasized line keeps it',
);
assert(
  edited('2', sample.replace('add(a, b);', 'add(\n  a, b);')) === '2',
  'breaking a line keeps the emphasis on its first part',
);
assert(
  edited('2', sample.replace('\nconst total', '\n\nconst total')) === '3',
  'a blank line typed before an emphasized line pushes it down',
);
assert(
  edited('2 ,  x, 3:1-6', sample.replace('1;', '100;')) === '2 ,  x, 3:1-6',
  'text that needs no change is left exactly as it was typed',
);
assert(remapEmphasis(undefined, 'a', 'b') === '', 'no emphasis stays none');

console.log('=== In the document ===');
const parsed = parseDemo({
  id: 'd',
  title: 'D',
  createdAt: '2026-01-01T00:00:00.000Z',
  segments: [
    {
      id: 's',
      kind: 'code',
      title: '',
      language: 'typescript',
      states: [
        { id: 'a', code: 'abcdef', emphasis: '1:2-4' },
        { id: 'b', code: 'abc' },
      ],
    },
  ],
});
const states = parsed?.segments[0].kind === 'code' ? parsed.segments[0].states : [];
assert(states[0]?.emphasis === '1:2-4', 'the list is saved and read as the text it is');
const added = parsed ? withCodeStateAdded(parsed, 's', 'c', 'a') : null;
const copy = added?.segments[0].kind === 'code' ? added.segments[0].states[1] : undefined;
assert(copy?.emphasis === '1:2-4', 'a new state starts with the emphasis of the one it copies');

console.log('=== Editing keys ===');
const run = (value: string, start: number, end: number, edit: TextEdit | null) => {
  if (!edit) return 'none';
  const next = applyTextEdit(value, edit);
  // The selection is shown with [ ] around it, or | for a caret.
  const { selectionStart: a, selectionEnd: b } = edit;
  void start;
  void end;
  return a === b
    ? `${next.slice(0, a)}|${next.slice(a)}`
    : `${next.slice(0, a)}[${next.slice(a, b)}]${next.slice(b)}`;
};
assert(run('ab', 1, 1, indentEdit('ab', 1, 1)) === 'a  |b', 'Tab types an indent at the caret');
assert(
  run('abcd', 1, 3, indentEdit('abcd', 1, 3)) === 'a  |d',
  'and replaces a selection within one line',
);
const block = 'if (x) {\ny();\n\nz();\n}';
assert(
  run(block, 9, 19, indentEdit(block, 9, 19)) === 'if (x) {\n  [y();\n\n  z();]\n}',
  'across lines it indents each one, leaving blank lines alone',
);
assert(
  run('a\nb\nc', 0, 2, indentEdit('a\nb\nc', 0, 2)) === '  [a\n]b\nc',
  'a selection ending at the start of a line does not indent that line',
);
const indented = '  a\n    b\n\tc\nd';
assert(
  run(indented, 2, 12, outdentEdit(indented, 2, 12)) === '[a\n  b\nc]\nd',
  'Shift+Tab takes one level (or a tab) off each line',
);
assert(outdentEdit('a\nb', 0, 3) === null, 'and does nothing when there is none to take');
assert(run('  ab', 3, 3, outdentEdit('  ab', 3, 3)) === 'a|b', 'with a caret it outdents the line');
assert(
  run('  foo();', 8, 8, newlineEdit('  foo();', 8, 8)) === '  foo();\n  |',
  'Enter keeps the indentation',
);
assert(
  run('  if (x) {', 10, 10, newlineEdit('  if (x) {', 10, 10)) === '  if (x) {\n    |',
  'and goes one level deeper after an opening bracket',
);
assert(run('def f():', 8, 8, newlineEdit('def f():', 8, 8)) === 'def f():\n  |', 'or a colon');
assert(
  run('  abcd', 4, 4, newlineEdit('  abcd', 4, 4)) === '  ab\n  |cd',
  'splitting a line indents what follows the caret',
);

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
