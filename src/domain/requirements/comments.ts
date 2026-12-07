/**
 * Comments on requirement items (pure).
 *
 * A comment is about one item, named by its id. One with no parent starts a
 * thread; one with a parent is a reply to that thread - replies do not have
 * replies. A thread is either a plain comment, or one that needs resolution
 * and is then open or resolved. A comment is not edited once written.
 *
 * Where they are kept follows the feedback on demos (feedback.ts): a
 * workspace document's are kept by the store beside the document, so that
 * someone who may only read it can take part; anywhere else they are part
 * of the document. Either way they are never undone with Ctrl+Z: removing
 * is confirmed first and is then immediate, and removing a thread or an item
 * removes everything under it, so no comment is left without what it was
 * about. Comments are not part of any export.
 *
 * They arrive from outside (the store, a file, another browser), so they are
 * checked before they are used. The limits here are the store's
 * (store/src/v2/commentRoutes.ts).
 */
import { type CommentMention, parseMentions } from './mentions.ts';
import type { RequirementsDocument } from './requirementsTypes.ts';

export const MAX_COMMENT_TEXT = 2000;
const MAX_ID = 200;
const MAX_NAME = 80;

export type CommentKind = 'comment' | 'needs-resolution';
export type CommentStatus = 'open' | 'resolved';

export interface ItemComment {
  id: string;
  /** The requirement item it is about. */
  itemId: string;
  /** The thread it replies to. Absent on a comment that starts one. */
  parentId?: string;
  text: string;
  /** `id` is the store's id for a signed-in person; absent where a name is
   * all anyone has. */
  author: { id?: string; name: string };
  /** ISO time. */
  createdAt: string;
  /** Of a thread; a reply has neither. Absent reads as a plain comment. */
  kind?: CommentKind;
  /** Meaningful when the thread needs resolution. Absent reads as open. */
  status?: CommentStatus;
  /** The people it mentions (mentions.ts). Only where the store keeps the
   * comment, since only the store knows people. */
  mentions?: CommentMention[];
}

export interface CommentKindMeta {
  id: CommentKind;
  label: string;
  color: string;
  description: string;
}

export const COMMENT_KINDS: CommentKindMeta[] = [
  {
    id: 'comment',
    label: 'Comment',
    color: '#8A94A6',
    description: 'A note or a remark. Nothing has to be done about it.',
  },
  {
    id: 'needs-resolution',
    label: 'Needs resolution',
    color: '#E2A03B',
    description: 'A question or a concern that stays open until someone resolves it.',
  },
];

export function getCommentKindMeta(kind: CommentKind | undefined): CommentKindMeta {
  return COMMENT_KINDS.find((k) => k.id === kind) ?? COMMENT_KINDS[0];
}

/** A thread: the comment that started it and the replies to it, oldest first. */
export interface CommentThread<C extends ItemComment = ItemComment> {
  root: C;
  replies: C[];
  kind: CommentKind;
  /** Needs resolution and has not been resolved. */
  isOpen: boolean;
  /** Needs resolution and has been. */
  isResolved: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;

/** The text someone typed, as it is kept; null when there is nothing in it. */
export function cleanCommentText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().slice(0, MAX_COMMENT_TEXT);
  return text === '' ? null : text;
}

/** A comment, or null when `raw` is not one. */
export function parseItemComment(raw: unknown): ItemComment | null {
  if (!isRecord(raw) || !isId(raw.id) || !isId(raw.itemId)) return null;
  const text = cleanCommentText(raw.text);
  if (!text || typeof raw.createdAt !== 'string' || !isRecord(raw.author)) return null;
  if (Number.isNaN(Date.parse(raw.createdAt))) return null;
  const name =
    (typeof raw.author.name === 'string' ? raw.author.name : '').trim().slice(0, MAX_NAME) ||
    'Someone';
  const author = isId(raw.author.id) ? { id: raw.author.id, name } : { name };
  const mentions = parseMentions(raw.mentions);
  const base = {
    id: raw.id,
    itemId: raw.itemId,
    text,
    author,
    createdAt: raw.createdAt,
    ...(mentions.length > 0 ? { mentions } : {}),
  };
  if (isId(raw.parentId)) return { ...base, parentId: raw.parentId };
  return {
    ...base,
    kind: raw.kind === 'needs-resolution' ? 'needs-resolution' : 'comment',
    status: raw.status === 'resolved' ? 'resolved' : 'open',
  };
}

/** Oldest first, and the same order for everyone. */
export function sortComments<C extends ItemComment>(comments: readonly C[]): C[] {
  return [...comments].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/**
 * The comments in `raw` that are whole: each one well formed and once, and
 * every reply to a thread that is there and about the same item. A reply
 * whose thread is missing is dropped rather than shown on its own.
 */
export function parseItemComments(raw: unknown): ItemComment[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, ItemComment>();
  for (const entry of raw) {
    const comment = parseItemComment(entry);
    if (comment && !byId.has(comment.id)) byId.set(comment.id, comment);
  }
  return sortComments(withoutStrayReplies([...byId.values()]));
}

/** Without the replies whose thread is not among them. */
export function withoutStrayReplies<C extends ItemComment>(comments: readonly C[]): C[] {
  const threads = new Map<string, C>();
  for (const comment of comments) if (!comment.parentId) threads.set(comment.id, comment);
  return comments.filter((comment) => {
    if (!comment.parentId) return true;
    const thread = threads.get(comment.parentId);
    return thread !== undefined && thread.itemId === comment.itemId;
  });
}

function threadOf<C extends ItemComment>(root: C, replies: C[]): CommentThread<C> {
  const kind = getCommentKindMeta(root.kind).id;
  const needsResolution = kind === 'needs-resolution';
  return {
    root,
    replies,
    kind,
    isOpen: needsResolution && root.status !== 'resolved',
    isResolved: needsResolution && root.status === 'resolved',
  };
}

/** Every item's threads, by item id; each list oldest thread first. */
export function threadsByItem<C extends ItemComment>(
  comments: readonly C[],
): Map<string, CommentThread<C>[]> {
  const sorted = sortComments(comments);
  const replies = new Map<string, C[]>();
  for (const comment of sorted) {
    if (!comment.parentId) continue;
    const list = replies.get(comment.parentId);
    if (list) list.push(comment);
    else replies.set(comment.parentId, [comment]);
  }
  const byItem = new Map<string, CommentThread<C>[]>();
  for (const comment of sorted) {
    if (comment.parentId) continue;
    const thread = threadOf(
      comment,
      (replies.get(comment.id) ?? []).filter((reply) => reply.itemId === comment.itemId),
    );
    const list = byItem.get(comment.itemId);
    if (list) list.push(thread);
    else byItem.set(comment.itemId, [thread]);
  }
  return byItem;
}

/** How many comments a list of threads holds, replies included. */
export const commentCount = (threads: readonly CommentThread[]): number =>
  threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0);

/** How many of them need resolution and have not been resolved. */
export const openThreadCount = (threads: readonly CommentThread[]): number =>
  threads.filter((thread) => thread.isOpen).length;

/** The ids to remove with a comment: itself, and its replies if it is a thread. */
export function commentIdsRemovedWith(comments: readonly ItemComment[], id: string): string[] {
  return comments.filter((c) => c.id === id || c.parentId === id).map((c) => c.id);
}

/** "3 comments", "1 comment". */
export const describeCommentCount = (count: number): string =>
  `${count} comment${count === 1 ? '' : 's'}`;

/**
 * What to ask before something that has comments is deleted. They go with
 * it, at once, and undo does not bring them back - so the question says so.
 */
export function deleteItemQuestion(itemId: string, count: number): string {
  return `Delete ${itemId}? Its ${count === 1 ? 'comment' : `${count} comments`} will be deleted with it and cannot be brought back.`;
}

export function deleteCommentQuestion(thread: CommentThread, commentId: string): string {
  if (thread.root.id !== commentId) return 'Delete this reply? It cannot be brought back.';
  const replies = thread.replies.length;
  return replies === 0
    ? 'Delete this comment? It cannot be brought back.'
    : `Delete this thread? Its ${replies === 1 ? 'reply' : `${replies} replies`} will be deleted with it and cannot be brought back.`;
}

/*
 * A document's own comments, for the stores that keep a requirements
 * document as one plain value. `comments` is absent, not empty, on a
 * document with none, so one that never had any has the keys it always had.
 */

type Doc = RequirementsDocument;

function withComments(doc: Doc, comments: ItemComment[]): Doc {
  const { comments: _before, ...rest } = doc;
  return comments.length > 0 ? { ...rest, comments } : rest;
}

/** One already there under its id is kept; a reply to no thread is not added. */
export function withCommentAdded(doc: Doc, comment: ItemComment): Doc {
  const comments = doc.comments ?? [];
  if (comments.some((c) => c.id === comment.id)) return doc;
  if (comment.parentId && !comments.some((c) => c.id === comment.parentId && !c.parentId)) {
    return doc;
  }
  return withComments(doc, [...comments, comment]);
}

/** Changes a thread's kind or status. A thread made to need resolution
 * starts open. A reply has neither and is left alone. */
export function commentWithChange(
  comment: ItemComment,
  change: { kind?: CommentKind; status?: CommentStatus },
): ItemComment {
  if (comment.parentId) return comment;
  if (change.kind) return { ...comment, kind: change.kind, status: 'open' };
  return change.status ? { ...comment, status: change.status } : comment;
}

export function withCommentChanged(
  doc: Doc,
  id: string,
  change: { kind?: CommentKind; status?: CommentStatus },
): Doc {
  if (!doc.comments?.some((c) => c.id === id)) return doc;
  return withComments(
    doc,
    doc.comments.map((c) => (c.id === id ? commentWithChange(c, change) : c)),
  );
}

export function withCommentsRemoved(doc: Doc, ids: readonly string[]): Doc {
  if (!doc.comments || ids.length === 0) return doc;
  const gone = new Set(ids);
  return withComments(
    doc,
    doc.comments.filter((c) => !gone.has(c.id)),
  );
}

/** Follows an item to a new id (its type was converted). */
export function withCommentsMoved(doc: Doc, fromItemId: string, toItemId: string): Doc {
  if (!doc.comments?.some((c) => c.itemId === fromItemId)) return doc;
  return withComments(
    doc,
    doc.comments.map((c) => (c.itemId === fromItemId ? { ...c, itemId: toItemId } : c)),
  );
}
