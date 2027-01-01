/**
 * What Ctrl+K finds, and in what order (pure). The dialog is
 * components/jump/JumpDialog.tsx; what there is to find is gathered in
 * components/jump/jumpEntries.ts.
 */
export type JumpKind = 'page' | 'item' | 'vulnerability' | 'component' | 'demo' | 'document';

export interface JumpEntry {
  /** Unique among the entries. */
  key: string;
  kind: JumpKind;
  title: string;
  /** An item's or a vulnerability's id, shown before its title and searched first. */
  code?: string;
  /** Ids it had before; found by them too. */
  formerCodes?: readonly string[];
  /** Where or what it is, after the title. Searched as well. */
  detail?: string;
  /** Finished or dropped: listed after what matches as well and is not. */
  closed?: boolean;
  /** Whether its longer text contains a word, given in lower case. */
  textIncludes?: (word: string) => boolean;
  go: () => void;
}

/** What the list shows at most: past this, typing more finds it sooner. */
export const MAX_JUMP_RESULTS = 50;

const KIND_ORDER: readonly JumpKind[] = [
  'page',
  'item',
  'vulnerability',
  'component',
  'demo',
  'document',
];

const fold = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** Whether `word` begins one of the words of `text`. */
function startsAWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
  }
  return false;
}

/** How well `entry` answers the folded query; 0 when it does not. */
function score(entry: JumpEntry, query: string, words: readonly string[]): number {
  const code = fold(entry.code ?? '');
  const title = fold(entry.title);
  if (code) {
    if (code === query) return 1000;
    if (entry.formerCodes?.some((former) => fold(former) === query)) return 950;
    // Just the number: "12" for PLAT-12.
    if (/^\d+$/.test(query) && code.endsWith(`-${query}`)) return 900;
  }
  if (title === query) return 850;
  if (code.startsWith(query)) return 800;
  if (title.startsWith(query)) return 700;
  if (words.every((word) => startsAWord(title, word))) return 600;
  const line = `${code} ${title} ${fold(entry.detail ?? '')}`;
  if (words.every((word) => line.includes(word))) return 400;
  if (words.every((word) => line.includes(word) || entry.textIncludes?.(word))) return 100;
  return 0;
}

/**
 * The entries that answer `query`, best first: an id before a title, a title
 * before a mention in the text. With nothing typed, the pages.
 */
export function findJumps(
  entries: readonly JumpEntry[],
  query: string,
  limit = MAX_JUMP_RESULTS,
): JumpEntry[] {
  const wanted = fold(query);
  if (wanted === '') return entries.filter((entry) => entry.kind === 'page').slice(0, limit);
  const words = wanted.split(' ');
  return entries
    .map((entry, index) => ({ entry, index, score: score(entry, wanted, words) }))
    .filter((found) => found.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.entry.closed ?? false) - Number(b.entry.closed ?? false) ||
        KIND_ORDER.indexOf(a.entry.kind) - KIND_ORDER.indexOf(b.entry.kind) ||
        a.index - b.index,
    )
    .slice(0, limit)
    .map((found) => found.entry);
}
