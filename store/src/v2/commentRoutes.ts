/**
 * /v2 comments: what people said about a document's requirement items.
 *
 *   GET    /v2/documents/:docId/comments?since=&wait=   every comment
 *   POST   /v2/documents/:docId/comments                comment, or reply to one
 *   PATCH  /v2/documents/:docId/comments/:commentId     resolve or reopen a thread, or change its kind
 *   DELETE /v2/documents/:docId/comments/:commentId     remove a comment; a thread goes with its replies
 *   DELETE /v2/documents/:docId/comments?itemId=        remove everything said about one item
 *   PUT    /v2/documents/:docId/comments?itemId=        point what was said about one item at its new id
 *   GET    /v2/documents/:docId/people                  who can be mentioned in a comment
 *
 * Like the feedback on a document's demos (feedbackRoutes.ts), comments are
 * not in the document: they are a log of their own beside it
 * (`comments:<document id>`, no catalog row), so someone who may only read
 * the document can take part in the discussion and has still changed
 * nothing else.
 *
 * A comment is about one item, named by its id. One with no parent starts a
 * thread; one with a parent is a reply to that thread - replies do not have
 * replies. A thread is either a plain comment or one that needs resolution,
 * and one that needs resolution is open or resolved. Who may do what:
 *
 *   - read them: anyone who may read the document (viewer);
 *   - comment or reply: the same people (viewer);
 *   - resolve, reopen or change the kind of a thread: anyone who may change
 *     the document (editor), and whoever started the thread;
 *   - remove anything: an editor only.
 *
 * Removing is immediate and takes a thread's replies with it; nothing is
 * left without the thread it answered. The store does not know the
 * document's items: the editor removes an item's comments when the item is
 * deleted, points them at the item's new id when its type is converted (which
 * renumbers it), and does not show comments whose item is gone.
 *
 * A comment can mention people, by their store id. Who can be mentioned is
 * who the document is known to be shared with: the people added to its
 * workspace by name, and whoever has already commented on it. (Someone who
 * has their role through an identity-provider group is not known to the
 * store until they do something, so they can be mentioned once they have
 * commented.) That list is no more than a viewer can already see. Each
 * person mentioned, other than the author, gets a notification
 * (notificationRoutes.ts), which goes when the comment does.
 *
 * A comment's author, time and id are the caller's and the store's, never
 * taken from the request. Its text is bounded and the number of comments a
 * document and a person may have is capped, since this is storage that a
 * viewer can write to. A read can be held open until something changes
 * (holdUntilChanged.ts), so a reply reaches the people looking at the item
 * without each browser asking every few seconds.
 */
import { randomUUID } from 'crypto';
import { positiveInt } from '../httpService.ts';
import { commentsLogId } from '../documentCatalog.ts';
import { documentFor, fail, methodNotAllowed, type V2Context } from './context.ts';
import { createEventLog } from './eventLog.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';
import { forgetMentions, moveMentions, notifyMention } from './notificationRoutes.ts';

export const MAX_COMMENT_TEXT = 2000;
/** Comments a document may hold, replies and resolved threads included. */
export const MAX_COMMENTS = 2000;
/** Of which one person's. */
export const MAX_COMMENTS_EACH = 500;
/** Replies one thread may have. */
export const MAX_REPLIES = 100;
/** People one comment may mention. */
export const MAX_MENTIONS = 10;
/** Events after which the log is rewritten as one snapshot. */
const COMPACT_AFTER_EVENTS = 400;
const MAX_ID = 200;

type Kind = 'comment' | 'needs-resolution';
type Status = 'open' | 'resolved';

export interface Comment {
  id: string;
  /** The requirement item it is about. */
  itemId: string;
  /** The thread it replies to; null when it starts one. */
  parentId: string | null;
  text: string;
  author: { userId: string; name: string | null };
  createdAt: string;
  /** Of a thread; a reply has neither. */
  kind?: Kind;
  status?: Status;
  /** The people it mentions, as they were named when it was written. */
  mentions?: { userId: string; name: string }[];
}

type Event =
  | { t: 'add'; comment: Comment }
  | { t: 'kind'; id: string; kind: Kind }
  | { t: 'status'; id: string; status: Status }
  /** A reply, or a thread and its replies. */
  | { t: 'remove'; id: string }
  /** Everything about one item. */
  | { t: 'remove-item'; itemId: string }
  /** An item was given a new id. */
  | { t: 'move-item'; from: string; to: string }
  | { t: 'snapshot'; comments: Comment[] };

export const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
export const isKind = (v: unknown): v is Kind => v === 'comment' || v === 'needs-resolution';

/** Where the log stands: its events applied in order. */
function fold(events: Event[]): Comment[] {
  const comments = new Map<string, Comment>();
  const removeWhere = (gone: (comment: Comment) => boolean) => {
    for (const comment of [...comments.values()]) if (gone(comment)) comments.delete(comment.id);
  };
  for (const event of events) {
    if (event.t === 'snapshot') {
      comments.clear();
      for (const comment of event.comments) comments.set(comment.id, comment);
    } else if (event.t === 'add') {
      const { comment } = event;
      // A reply written as its thread was removed is not kept.
      if (comment.parentId === null || comments.has(comment.parentId)) {
        comments.set(comment.id, comment);
      }
    } else if (event.t === 'remove') {
      removeWhere((comment) => comment.id === event.id || comment.parentId === event.id);
    } else if (event.t === 'remove-item') {
      removeWhere((comment) => comment.itemId === event.itemId);
    } else if (event.t === 'move-item') {
      for (const comment of [...comments.values()]) {
        if (comment.itemId === event.from)
          comments.set(comment.id, { ...comment, itemId: event.to });
      }
    } else {
      const comment = comments.get(event.id);
      if (!comment || comment.parentId !== null) continue;
      if (event.t === 'kind') {
        comments.set(comment.id, { ...comment, kind: event.kind, status: 'open' });
      } else {
        comments.set(comment.id, { ...comment, status: event.status });
      }
    }
  }
  return [...comments.values()];
}

const commentsLog = createEventLog<Event, Comment[]>({
  kind: 'comments',
  fold,
  snapshot: (comments) => ({ t: 'snapshot', comments }),
  compactAfter: COMPACT_AFTER_EVENTS,
});

const waiters = createChangeWaiters();

function commentJson(context: V2Context, comment: Comment) {
  return {
    id: comment.id,
    itemId: comment.itemId,
    parentId: comment.parentId,
    text: comment.text,
    author: { id: comment.author.userId, name: comment.author.name },
    createdAt: comment.createdAt,
    ...(comment.parentId === null
      ? { kind: comment.kind ?? 'comment', status: comment.status ?? 'open' }
      : {}),
    mentions: (comment.mentions ?? []).map((m) => ({ id: m.userId, name: m.name })),
    /** Whether the caller wrote it. */
    mine: comment.author.userId === context.caller.principal.userId,
  };
}

/** Oldest first. Comments of the same millisecond stay in the order they
 * were written (the sort is stable, and the log is in that order). */
const byTime = (a: Comment, b: Comment) => a.createdAt.localeCompare(b.createdAt);

/**
 * Who can be mentioned in a comment on a document of this workspace, by
 * store id: its members by name, and whoever has commented. Someone the
 * store has no name for cannot be mentioned by one.
 */
export async function mentionable(
  context: V2Context,
  workspaceId: string,
  comments: readonly { author: { userId: string; name: string | null } }[],
): Promise<Map<string, string>> {
  const people = new Map<string, string>();
  for (const comment of comments) {
    if (comment.author.name) people.set(comment.author.userId, comment.author.name);
  }
  for (const member of await context.deps.workspaces.listMembers(workspaceId)) {
    const name = await context.deps.directory.getUser(member.userId).then(
      (user) => user.displayName ?? null,
      () => null,
    );
    if (name) people.set(member.userId, name);
  }
  return people;
}

/** The ids of everyone `comments` mention. */
const mentionedIn = (comments: Comment[]) =>
  comments.flatMap((comment) => (comment.mentions ?? []).map((m) => m.userId));

/**
 * Takes out of a document's comments everything said about `itemIds`, and
 * resolves to it: for items the document has promoted, whose discussion
 * moves to the workspace (itemCommentRoutes.ts). The caller has already
 * been allowed to change the document.
 */
export async function takeItemComments(
  context: V2Context,
  docId: string,
  itemIds: readonly string[],
): Promise<Comment[]> {
  const logId = commentsLogId(docId);
  const log = await commentsLog.read(context, logId);
  const wanted = new Set(itemIds);
  const taken = log.state.filter((comment) => wanted.has(comment.itemId)).sort(byTime);
  const emptied = [...new Set(taken.map((comment) => comment.itemId))];
  if (emptied.length > 0) {
    await commentsLog.append(
      context,
      logId,
      ...emptied.map((itemId): Event => ({ t: 'remove-item', itemId })),
    );
    waiters.changed(logId);
  }
  return taken;
}

/** GET /v2/documents/:docId/people. */
export async function documentPeople(context: V2Context, docId: string): Promise<void> {
  if (context.method !== 'GET') methodNotAllowed(context);
  context.describeForAudit('comments.people', docId);
  const { access } = await documentFor(context, docId, 'document.read');
  const log = await commentsLog.read(context, commentsLogId(docId));
  const people = await mentionable(context, access.workspace.workspaceId, log.state);
  return context.send(200, {
    people: [...people]
      .map(([userId, displayName]) => ({
        userId,
        displayName,
        /** The caller, who has no use for mentioning themselves. */
        me: userId === context.caller.principal.userId,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName) || (a.userId < b.userId ? -1 : 1)),
  });
}

/** Everything under /v2/documents/:docId/comments. */
export async function documentComments(context: V2Context, docId: string): Promise<void> {
  const { caller, method } = context;
  const commentId = context.parts[3];
  if (context.parts.length > 4) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const logId = commentsLogId(docId);
  const audit = (operation: string, detail?: Record<string, unknown>) =>
    context.record({ operation, outcome: 'ok', subject: caller.subject, docId, detail });
  const reply = async (status: number) => {
    const log = await commentsLog.read(context, logId);
    return context.send(status, {
      comments: {
        docId,
        version: log.version,
        items: log.state.sort(byTime).map((comment) => commentJson(context, comment)),
      },
    });
  };
  const write = async (...events: Event[]) => {
    await commentsLog.append(context, logId, ...events);
    waiters.changed(logId);
  };
  /** What follows from a change for the people mentioned. The change is
   * made by then, and is not undone because someone could not be told. */
  const afterwards = (work: () => Promise<void>) => work().catch(() => {});
  /** Nothing in an archived workspace changes, comments included. */
  const writable = (access: { workspace: { archivedAt?: unknown } }) => {
    if (access.workspace.archivedAt) {
      fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
    }
  };

  if (commentId === undefined) {
    if (method === 'GET') {
      context.describeForAudit('comments.read', docId);
      await documentFor(context, docId, 'document.read');
      const since = positiveInt(context.url.searchParams.get('since'), 'since');
      const wait = Math.min(
        positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
        MAX_WAIT_SECONDS,
      );
      if (wait > 0 && since !== undefined) {
        await waiters.wait(
          context.request,
          logId,
          async () => (await commentsLog.version(context, logId)) !== since,
          wait,
        );
      }
      const log = await commentsLog.read(context, logId);
      // Asked with the version already held, and nothing has changed: say
      // so, rather than send every comment again.
      if (since !== undefined && since === log.version) {
        return context.send(200, { comments: { docId, version: log.version, items: null } });
      }
      return context.send(200, {
        comments: {
          docId,
          version: log.version,
          items: log.state.sort(byTime).map((comment) => commentJson(context, comment)),
        },
      });
    }

    if (method === 'POST') {
      context.describeForAudit('comments.add', docId);
      // Reading the document is enough to say something about it.
      const { access } = await documentFor(context, docId, 'document.read');
      writable(access);
      const body = await context.readJson();
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (text === '' || text.length > MAX_COMMENT_TEXT) {
        fail(400, 'bad-request', `A comment is 1 to ${MAX_COMMENT_TEXT} characters.`);
      }
      const replying = body.parentId !== undefined && body.parentId !== null;
      if (replying && !isId(body.parentId)) {
        fail(400, 'bad-request', 'parentId is the id of the thread replied to.');
      }
      if (!replying && !isId(body.itemId)) {
        fail(
          400,
          'bad-request',
          `A comment says which item it is about: itemId, 1 to ${MAX_ID} characters.`,
        );
      }
      if (body.kind !== undefined && (replying || !isKind(body.kind))) {
        fail(
          400,
          'bad-request',
          'kind is "comment" or "needs-resolution", and only a thread has one.',
        );
      }
      const mentionIds = body.mentions === undefined ? [] : body.mentions;
      if (
        !Array.isArray(mentionIds) ||
        mentionIds.length > MAX_MENTIONS ||
        !mentionIds.every(isId) ||
        new Set(mentionIds).size !== mentionIds.length
      ) {
        fail(
          400,
          'bad-request',
          `mentions is a list of up to ${MAX_MENTIONS} people's ids, each once.`,
        );
      }
      const log = await commentsLog.read(context, logId);
      const thread = replying ? log.state.find((c) => c.id === body.parentId) : undefined;
      if (replying && (!thread || thread.parentId !== null)) {
        fail(404, 'not-found', 'There is no such thread to reply to.');
      }
      const mine = log.state.filter((c) => c.author.userId === caller.principal.userId);
      if (log.state.length >= MAX_COMMENTS || mine.length >= MAX_COMMENTS_EACH) {
        fail(
          409,
          'quota',
          'This document has as many comments as it can hold. Remove threads that are no longer needed.',
        );
      }
      if (thread && log.state.filter((c) => c.parentId === thread.id).length >= MAX_REPLIES) {
        fail(409, 'quota', 'This thread has as many replies as it can hold. Start a new one.');
      }
      const people =
        mentionIds.length > 0
          ? await mentionable(context, access.workspace.workspaceId, log.state)
          : new Map<string, string>();
      if (!mentionIds.every((userId) => people.has(userId))) {
        fail(
          400,
          'bad-request',
          'Only people this document is shared with can be mentioned: see /people.',
        );
      }
      const comment: Comment = {
        id: randomUUID(),
        itemId: thread ? thread.itemId : (body.itemId as string),
        parentId: thread ? thread.id : null,
        text,
        author: { userId: caller.principal.userId, name: caller.displayName },
        createdAt: new Date().toISOString(),
        ...(thread ? {} : { kind: isKind(body.kind) ? body.kind : 'comment', status: 'open' }),
        ...(mentionIds.length > 0
          ? { mentions: mentionIds.map((userId) => ({ userId, name: people.get(userId)! })) }
          : {}),
      };
      await write({ t: 'add', comment });
      await audit('comments.add', { commentId: comment.id, itemId: comment.itemId });
      await afterwards(async () => {
        for (const userId of mentionIds) {
          // Nobody is told that they mentioned themselves.
          if (userId === caller.principal.userId) continue;
          await notifyMention(context, userId, {
            docId,
            itemId: comment.itemId,
            commentId: comment.id,
            threadId: comment.parentId ?? comment.id,
            text: comment.text,
            createdAt: comment.createdAt,
          });
        }
      });
      return reply(201);
    }

    if (method === 'DELETE') {
      context.describeForAudit('comments.remove-item', docId);
      const { access } = await documentFor(context, docId, 'document.write');
      writable(access);
      const itemId = context.url.searchParams.get('itemId');
      if (!isId(itemId)) {
        fail(
          400,
          'bad-request',
          'Say whose comments to remove: ?itemId=. One comment is removed at its own address.',
        );
      }
      const log = await commentsLog.read(context, logId);
      const gone = log.state.filter((c) => c.itemId === itemId);
      if (gone.length > 0) {
        await write({ t: 'remove-item', itemId });
        await audit('comments.remove-item', { itemId });
        await afterwards(() =>
          forgetMentions(
            context,
            mentionedIn(gone),
            docId,
            gone.map((c) => c.id),
          ),
        );
      }
      return reply(200);
    }

    if (method === 'PUT') {
      context.describeForAudit('comments.move-item', docId);
      const { access } = await documentFor(context, docId, 'document.write');
      writable(access);
      const from = context.url.searchParams.get('itemId');
      const body = await context.readJson();
      if (!isId(from) || !isId(body.itemId)) {
        fail(
          400,
          'bad-request',
          'Say which item was renumbered (?itemId=) and its new id (itemId).',
        );
      }
      const to = body.itemId;
      const log = await commentsLog.read(context, logId);
      const moved = log.state.filter((c) => c.itemId === from);
      if (from !== to && moved.length > 0) {
        await write({ t: 'move-item', from, to });
        await audit('comments.move-item', { from, to });
        await afterwards(() => moveMentions(context, mentionedIn(moved), docId, from, to));
      }
      return reply(200);
    }

    methodNotAllowed(context);
  }

  if (method === 'PATCH') {
    context.describeForAudit('comments.update', docId);
    const { access } = await documentFor(context, docId, 'document.read');
    writable(access);
    const body = await context.readJson();
    const changesStatus = body.status !== undefined;
    const changesKind = body.kind !== undefined;
    if (changesStatus === changesKind) {
      fail(400, 'bad-request', 'Send either a status or a kind, not both and not neither.');
    }
    if (changesStatus && body.status !== 'open' && body.status !== 'resolved') {
      fail(400, 'bad-request', 'status is "open" or "resolved".');
    }
    if (changesKind && !isKind(body.kind)) {
      fail(400, 'bad-request', 'kind is "comment" or "needs-resolution".');
    }
    const log = await commentsLog.read(context, logId);
    const thread = log.state.find((c) => c.id === commentId);
    if (!thread) fail(404, 'not-found', 'There is no such comment.');
    if (thread.parentId !== null) {
      fail(400, 'bad-request', 'Only a thread is resolved or has a kind, not a reply to one.');
    }
    // Whoever started it, or with the right to change the document.
    if (thread.author.userId !== caller.principal.userId && access.role === 'viewer') {
      fail(
        403,
        'forbidden',
        'Only an editor or whoever started a thread can resolve or change it.',
      );
    }
    if (changesStatus && (thread.kind ?? 'comment') !== 'needs-resolution') {
      fail(409, 'conflict', 'Only a thread that needs resolution is resolved or reopened.');
    }
    await write(
      changesStatus
        ? { t: 'status', id: commentId, status: body.status as Status }
        : { t: 'kind', id: commentId, kind: body.kind as Kind },
    );
    await audit('comments.update', {
      commentId,
      ...(changesStatus ? { status: body.status } : { kind: body.kind }),
    });
    return reply(200);
  }

  if (method === 'DELETE') {
    context.describeForAudit('comments.remove', docId);
    const { access } = await documentFor(context, docId, 'document.write');
    writable(access);
    const log = await commentsLog.read(context, logId);
    const gone = log.state.filter((c) => c.id === commentId || c.parentId === commentId);
    if (!gone.some((c) => c.id === commentId)) {
      fail(404, 'not-found', 'There is no such comment.');
    }
    await write({ t: 'remove', id: commentId });
    await audit('comments.remove', { commentId });
    await afterwards(() =>
      forgetMentions(
        context,
        mentionedIn(gone),
        docId,
        gone.map((c) => c.id),
      ),
    );
    return reply(200);
  }

  methodNotAllowed(context);
}
