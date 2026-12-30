/**
 * Mentioning people in a comment, and being told about it (pure).
 *
 * A comment mentions someone by "@" and their name: typing "@" offers the
 * people the document is shared with, and choosing one puts their name in
 * the text and their id on the comment. Only someone chosen that way is
 * mentioned - "@Ed" typed out by hand is just text - and only while their
 * name is still in what is sent.
 *
 * Mentions need people the store knows, so they exist for a workspace
 * document's comments, which the store keeps (comments.ts). Whoever is
 * mentioned gets a notification there, with whether they have read it.
 */

/** Someone a comment mentions, or could. */
export interface CommentMention {
  id: string;
  name: string;
}

/** The most people one comment may mention; the store's limit. */
export const MAX_MENTIONS = 10;
/** How far back from the caret an "@" still counts as being typed. */
const MAX_QUERY = 40;
/** How many people the list offers at once. */
export const MENTION_CHOICES = 6;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max = 200): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;

/** The people in `raw` that are whole, each once: everyone there is to
 * choose from, however many. */
export function parsePeople(raw: unknown): CommentMention[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, CommentMention>();
  for (const entry of raw) {
    if (!isRecord(entry) || !isText(entry.id) || !isText(entry.name)) continue;
    if (!byId.has(entry.id)) byId.set(entry.id, { id: entry.id, name: entry.name });
  }
  return [...byId.values()];
}

/** The mentions in `raw`: as many people as one comment may mention. */
export function parseMentions(raw: unknown): CommentMention[] {
  return parsePeople(raw).slice(0, MAX_MENTIONS);
}

/**
 * The mention being typed where the caret is: where its "@" is and what
 * has been typed after it. Null when the caret is not in one. The "@" must
 * start a word, so an email address is not a mention.
 */
export function mentionQueryAt(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const from = Math.max(0, caret - MAX_QUERY - 1);
  for (let index = caret - 1; index >= from; index--) {
    const char = text[index];
    if (char === '\n') return null;
    if (char !== '@') continue;
    const before = index === 0 ? ' ' : text[index - 1];
    if (!/[\s([{"']/.test(before)) return null;
    return { start: index, query: text.slice(index + 1, caret) };
  }
  return null;
}

/**
 * The people `query` could mean, best first: a name that starts with it,
 * then one with a word that does. Nobody when nothing matches, which is
 * what ends a mention once the typing has moved on to something else.
 */
export function matchMentions(people: readonly CommentMention[], query: string): CommentMention[] {
  const wanted = query.toLowerCase();
  const starts: CommentMention[] = [];
  const within: CommentMention[] = [];
  for (const person of people) {
    const name = person.name.toLowerCase();
    if (name.startsWith(wanted)) starts.push(person);
    else if (name.split(/\s+/).some((word) => word.startsWith(wanted))) within.push(person);
  }
  return [...starts, ...within].slice(0, MENTION_CHOICES);
}

/** `text` with the mention being typed replaced by the person's name, and
 * where the caret then belongs. */
export function withMentionInserted(
  text: string,
  at: { start: number; caret: number },
  person: CommentMention,
): { text: string; caret: number } {
  const inserted = `@${person.name} `;
  const after = text.slice(at.caret).replace(/^ /, '');
  return {
    text: text.slice(0, at.start) + inserted + after,
    caret: at.start + inserted.length,
  };
}

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}_]/u.test(char);

export interface MentionSegment {
  text: string;
  /** Set when this stretch of the text is someone's name. */
  mention?: CommentMention;
}

/**
 * `text` cut where it names the people it mentions, so that each name can
 * be shown as one. A longer name is matched before a shorter one it begins
 * with ("@Ed Ng" before "@Ed").
 */
export function mentionSegments(
  text: string,
  mentions: readonly CommentMention[] | undefined,
): MentionSegment[] {
  if (!mentions || mentions.length === 0) return [{ text }];
  const longestFirst = [...mentions].sort((a, b) => b.name.length - a.name.length);
  const segments: MentionSegment[] = [];
  let plain = '';
  let index = 0;
  while (index < text.length) {
    const found =
      text[index] === '@' && !isWordChar(text[index - 1])
        ? longestFirst.find(
            (m) =>
              text.startsWith(m.name, index + 1) && !isWordChar(text[index + 1 + m.name.length]),
          )
        : undefined;
    if (!found) {
      plain += text[index++];
      continue;
    }
    if (plain) segments.push({ text: plain });
    plain = '';
    segments.push({ text: `@${found.name}`, mention: found });
    index += found.name.length + 1;
  }
  if (plain) segments.push({ text: plain });
  return segments;
}

/** Of the people chosen while typing, those `text` still names. */
export function mentionsIn(text: string, chosen: readonly CommentMention[]): CommentMention[] {
  const named = new Set(
    mentionSegments(text, chosen).flatMap((segment) =>
      segment.mention ? [segment.mention.id] : [],
    ),
  );
  return parseMentions(chosen.filter((person) => named.has(person.id)));
}
