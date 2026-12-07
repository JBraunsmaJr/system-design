/**
 * What is new in a code state's output compared with the state before it
 * (pure): the stretches of the new output to point at.
 *
 * Output that is JSON is compared as data - by property and value, whatever
 * its formatting or the order of its properties. Anything else (console
 * output, a log) is compared word by word.
 */

interface Range {
  from: number;
  to: number;
}

// ---------------------------------------------------------------------------
// JSON, compared as data
// ---------------------------------------------------------------------------

type JsonNode = { from: number; to: number } & (
  | { type: 'scalar'; raw: string }
  | { type: 'array'; items: JsonNode[] }
  | { type: 'object'; entries: { key: string; keyFrom: number; value: JsonNode }[] }
);

/**
 * Parses JSON keeping where each value sits in the text, or returns null
 * when the text is not (one value of) JSON.
 */
function parseJson(text: string): JsonNode | null {
  let at = 0;
  const skip = () => {
    while (at < text.length && /\s/.test(text[at])) at++;
  };
  const string = (): string | null => {
    const match = /^"(?:\\.|[^"\\\n])*"/.exec(text.slice(at));
    if (!match) return null;
    at += match[0].length;
    return match[0];
  };
  const value = (): JsonNode | null => {
    skip();
    const from = at;
    const ch = text[at];
    if (ch === '{') {
      at++;
      const entries: { key: string; keyFrom: number; value: JsonNode }[] = [];
      skip();
      if (text[at] === '}') return { type: 'object', entries, from, to: ++at };
      for (;;) {
        skip();
        const keyFrom = at;
        const key = string();
        if (key === null) return null;
        skip();
        if (text[at++] !== ':') return null;
        const item = value();
        if (!item) return null;
        entries.push({ key, keyFrom, value: item });
        skip();
        const next = text[at++];
        if (next === '}') return { type: 'object', entries, from, to: at };
        if (next !== ',') return null;
      }
    }
    if (ch === '[') {
      at++;
      const items: JsonNode[] = [];
      skip();
      if (text[at] === ']') return { type: 'array', items, from, to: ++at };
      for (;;) {
        const item = value();
        if (!item) return null;
        items.push(item);
        skip();
        const next = text[at++];
        if (next === ']') return { type: 'array', items, from, to: at };
        if (next !== ',') return null;
      }
    }
    if (ch === '"') {
      const raw = string();
      return raw === null ? null : { type: 'scalar', raw, from, to: at };
    }
    const match = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(at));
    if (!match) return null;
    at += match[0].length;
    return { type: 'scalar', raw: match[0], from, to: at };
  };
  const root = value();
  skip();
  return root && at === text.length ? root : null;
}

/** A value as text that is the same however it was formatted or ordered. */
function canonical(node: JsonNode): string {
  if (node.type === 'scalar') return node.raw;
  if (node.type === 'array') return `[${node.items.map(canonical).join(',')}]`;
  return `{${node.entries
    .map((e) => `${e.key}:${canonical(e.value)}`)
    .sort()
    .join(',')}}`;
}

/** What is new in `current` compared with `previous`, pushed onto `out`. */
function changedJson(previous: JsonNode, current: JsonNode, out: Range[]): void {
  if (previous.type === 'object' && current.type === 'object') {
    const before = new Map(previous.entries.map((e) => [e.key, e.value]));
    for (const entry of current.entries) {
      const was = before.get(entry.key);
      // A property that was not there: its name and its value.
      if (!was) out.push({ from: entry.keyFrom, to: entry.value.to });
      else changedJson(was, entry.value, out);
    }
    return;
  }
  if (previous.type === 'array' && current.type === 'array') {
    // Items that are in both, in order, are unchanged wherever they now
    // sit. Between two of those, items pair up by position: a pair is
    // compared, and an item with no partner is new.
    const a = previous.items.map(canonical);
    const b = current.items.map(canonical);
    const lcs = lcsTable(a, b);
    let i = 0;
    let j = 0;
    let gapBefore: JsonNode[] = [];
    let gapNow: JsonNode[] = [];
    const closeGap = () => {
      gapNow.forEach((item, k) => {
        if (k < gapBefore.length) changedJson(gapBefore[k], item, out);
        else out.push({ from: item.from, to: item.to });
      });
      gapBefore = [];
      gapNow = [];
    };
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        closeGap();
        i++;
        j++;
      } else if (i < a.length && (j >= b.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
        gapBefore.push(previous.items[i++]);
      } else {
        gapNow.push(current.items[j++]);
      }
    }
    closeGap();
    return;
  }
  if (canonical(previous) !== canonical(current)) out.push({ from: current.from, to: current.to });
}

/** lcs[i][j]: length of the longest common subsequence of a[i..] and b[j..]. */
function lcsTable(a: readonly string[], b: readonly string[]): Uint16Array[] {
  const table: Uint16Array[] = Array.from(
    { length: a.length + 1 },
    () => new Uint16Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] =
        a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  return table;
}

// ---------------------------------------------------------------------------
// Anything else, compared word by word
// ---------------------------------------------------------------------------

interface TextToken {
  text: string;
  from: number;
  space: boolean;
}

/** A quoted string, a word or number, a run of blank space, or one symbol. */
const TOKEN = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[\p{L}\p{N}_$.+-]+|\s+|./gu;

function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  for (const match of text.matchAll(TOKEN)) {
    tokens.push({ text: match[0], from: match.index, space: /^\s+$/.test(match[0]) });
  }
  return tokens;
}

/** Beyond this many tokens on either side, changes are not worked out. */
const MAX_DIFF_TOKENS = 4000;
/** Punctuation that only separates: adding one is not, by itself, a change
 * worth pointing at. */
const SEPARATORS = new Set([',', ';']);

/**
 * What is new in `current`, comparing word by word - strings, numbers,
 * names and symbols - and ignoring how they are spaced and broken into
 * lines. A comma or semicolon that was only added to separate is left out.
 */
function changedWords(previous: string, current: string): Range[] {
  const tokens = tokenize(current);
  const words = tokens.filter((t) => !t.space);
  const before = tokenize(previous)
    .filter((t) => !t.space)
    .map((t) => t.text);
  if (words.length === 0 || words.length > MAX_DIFF_TOKENS || before.length > MAX_DIFF_TOKENS)
    return [];

  // What is left over in `current` once the longest run of words the two
  // share is taken out is what is new.
  const n = before.length;
  const m = words.length;
  const lcs = lcsTable(
    before,
    words.map((w) => w.text),
  );
  const added = new Set<TextToken>();
  let i = 0;
  let j = 0;
  while (j < m) {
    if (i < n && before[i] === words[j].text) {
      i++;
      j++;
    } else if (i < n && lcs[i + 1][j] >= lcs[i][j + 1]) {
      i++;
    } else {
      added.add(words[j]);
      j++;
    }
  }

  // Neighbouring new words become one stretch, across the space between
  // them but not across a line break (which would mark the indentation).
  const ranges: Range[] = [];
  let group: TextToken[] = [];
  const close = () => {
    while (group.length > 0 && SEPARATORS.has(group[0].text)) group.shift();
    while (group.length > 0 && SEPARATORS.has(group[group.length - 1].text)) group.pop();
    if (group.length > 0) {
      const last = group[group.length - 1];
      ranges.push({ from: group[0].from, to: last.from + last.text.length });
    }
    group = [];
  };
  for (const token of tokens) {
    if (token.space) {
      if (token.text.includes('\n')) close();
    } else if (added.has(token)) {
      group.push(token);
    } else {
      close();
    }
  }
  close();
  return ranges;
}

/**
 * Ranges cut at line breaks, with the blank space at each piece's ends left
 * out - so a value that spans lines does not mark their indentation.
 */
function trimToText(text: string, ranges: readonly Range[]): Range[] {
  const pieces: Range[] = [];
  for (const range of ranges) {
    let start = range.from;
    while (start < range.to) {
      const newline = text.indexOf('\n', start);
      const end = newline === -1 || newline > range.to ? range.to : newline;
      let from = start;
      let to = end;
      while (from < to && /\s/.test(text[from])) from++;
      while (to > from && /\s/.test(text[to - 1])) to--;
      if (to > from) pieces.push({ from, to });
      start = end + 1;
    }
  }
  return pieces;
}

/**
 * What is new in `current` compared with `previous`, as stretches of
 * `current` (offsets into it with line endings as "\n", in order).
 *
 * In `{ "a": 1 }` becoming `{ "a": 1, "b": 2 }` the change is `"b": 2`,
 * however either is formatted.
 */
export function changedRanges(previous: string, current: string): Range[] {
  const normalize = (text: string) => text.replace(/\r\n?/g, '\n');
  const before = normalize(previous);
  const now = normalize(current);
  const wasJson = parseJson(before);
  const isJson = wasJson && parseJson(now);
  if (wasJson && isJson) {
    const ranges: Range[] = [];
    changedJson(wasJson, isJson, ranges);
    return trimToText(now, ranges);
  }
  return trimToText(now, changedWords(before, now));
}
