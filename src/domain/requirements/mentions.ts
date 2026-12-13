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

/** The mentions in `raw` that are whole, each person once. */
export function parseMentions(raw: unknown): CommentMention[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, CommentMention>();
  for (const entry of raw) {
    if (!isRecord(entry) || !isText(entry.id) || !isText(entry.name)) continue;
    if (!byId.has(entry.id)) byId.set(entry.id, { id: entry.id, name: entry.name });
  }
  return [...byId.values()].slice(0, MAX_MENTIONS);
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

/** Being told that a comment mentions you. */
export interface MentionNotification {
  id: string;
  /** The document it leads to; empty when it leads to a workspace's plan. */
  docId: string;
  /** The workspace whose plan it leads to: a comment on an official work
   * item that has no document. Null when it leads to a document. */
  planWorkspaceId: string | null;
  docTitle: string;
  workspaceName: string;
  /** The requirement item the comment is about. */
  itemId: string;
  commentId: string;
  /** Who mentioned you. */
  fromName: string;
  /** How the comment begins. */
  excerpt: string;
  /** ISO time. */
  createdAt: string;
  read: boolean;
}

/** The notifications in what the store sent, as it ordered them. */
export function parseMentionNotifications(raw: unknown): MentionNotification[] {
  if (!Array.isArray(raw)) return [];
  const list: MentionNotification[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry) || entry.kind !== 'mention') continue;
    const { id, itemId, commentId, createdAt } = entry;
    const onPlan = entry.place === 'plan';
    const docId = onPlan ? '' : entry.docId;
    if (onPlan ? !isText(entry.workspaceId) : !isText(docId)) continue;
    if (!isText(id) || !isText(itemId) || !isText(commentId)) continue;
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const text = (value: unknown, otherwise: string) =>
      (typeof value === 'string' ? value.trim() : '') || otherwise;
    list.push({
      id,
      docId: docId as string,
      planWorkspaceId: onPlan ? (entry.workspaceId as string) : null,
      docTitle: text(entry.docTitle, onPlan ? 'Workspace plan' : 'Untitled'),
      workspaceName: text(entry.workspaceName, ''),
      itemId,
      commentId,
      fromName: text(isRecord(entry.from) ? entry.from.name : null, 'Someone'),
      excerpt: text(entry.excerpt, ''),
      createdAt,
      read: entry.read === true,
    });
  }
  return list;
}

/** "3 unread notifications", for the bell. */
export const describeUnread = (count: number): string =>
  count === 0 ? 'Notifications' : `${count} unread notification${count === 1 ? '' : 's'}`;

/**
 * Where a notification points, carried in the address when its document
 * has to be opened first: `?item=REQ-3&comment=<id>`.
 */
const ITEM_PARAM = 'item';
const COMMENT_PARAM = 'comment';

export interface CommentTarget {
  itemId: string;
  commentId: string;
}

export function withCommentTarget(href: string, target: CommentTarget): string {
  const url = new URL(href);
  url.searchParams.set(ITEM_PARAM, target.itemId);
  url.searchParams.set(COMMENT_PARAM, target.commentId);
  return url.toString();
}

/** The target in `href`, and `href` without it. */
export function takeCommentTarget(href: string): { target: CommentTarget | null; href: string } {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { target: null, href };
  }
  const itemId = url.searchParams.get(ITEM_PARAM);
  const commentId = url.searchParams.get(COMMENT_PARAM);
  if (!isText(itemId) || !isText(commentId)) return { target: null, href };
  url.searchParams.delete(ITEM_PARAM);
  url.searchParams.delete(COMMENT_PARAM);
  return { target: { itemId, commentId }, href: url.toString() };
}
