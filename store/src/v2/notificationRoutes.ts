/**
 * /v2/me/notifications: what the caller is to know about.
 *
 *   GET    /v2/me/notifications          the caller's notifications
 *   PATCH  /v2/me/notifications          mark every one read
 *   DELETE /v2/me/notifications          dismiss every one
 *   PATCH  /v2/me/notifications/:id      mark one read or unread
 *   DELETE /v2/me/notifications/:id      dismiss one
 *
 * Someone mentioned in a comment (commentRoutes.ts) is told so here. Each
 * person's notifications are a log of their own (`notifications:<user id>`,
 * no catalog row), which also holds whether they have read or dismissed
 * each one. Nobody else reads it: these routes take no user id, only the
 * caller's.
 *
 * A notification says who mentioned the caller, on which item of which
 * document, and how the comment begins. It is shown only while the caller
 * may still read that document - the document's title and workspace are
 * looked up when the notifications are read, and one whose document is
 * gone, deleted or no longer theirs to open is left out - so a notification
 * never says more than the document itself would. One whose comment is
 * removed is removed with it, and one whose item is renumbered follows it.
 *
 * Someone is also told when a workspace's ticket is given to them, and when
 * one of theirs is no longer blocked (workNotices.ts). Those name the
 * workspace instead of a document, and are shown only while the caller may
 * read it.
 *
 * The log is bounded: the newest MAX_NOTIFICATIONS mentions are kept and
 * older ones fall away, since anyone who may comment can cause one. So are
 * the newest MAX_NOTIFICATIONS about work, counted apart: a sprint being
 * planned does not push out what someone was asked.
 */
import { randomUUID } from 'crypto';
import { HttpError } from '../httpService.ts';
import { notificationsLogId } from '../documentCatalog.ts';
import {
  documentFor,
  fail,
  methodNotAllowed,
  segment,
  type V2Context,
  workspaceFor,
} from './context.ts';
import { createEventLog } from './eventLog.ts';

/** Notifications one person may hold; the oldest make way for new ones. */
export const MAX_NOTIFICATIONS = 200;
/** How much of the comment a notification quotes. */
export const MAX_EXCERPT = 200;
const COMPACT_AFTER_EVENTS = 200;

interface MentionNotice {
  /** Absent, which is what the first ones were written as. */
  kind?: undefined;
  id: string;
  docId: string;
  /** The requirement item the comment is about. */
  itemId: string;
  commentId: string;
  /** The thread the comment is in: itself when it started one. */
  threadId: string;
  from: { userId: string; name: string | null };
  excerpt: string;
  createdAt: string;
  read?: boolean;
}

export type WorkNoticeKind = 'assigned' | 'unblocked';

/** About a ticket or epic of a workspace. */
interface WorkNotification {
  id: string;
  kind: WorkNoticeKind;
  workspaceId: string;
  itemId: string;
  /** Whoever made the change it is about. */
  from: { userId: string; name: string | null };
  /** The item's title. */
  excerpt: string;
  createdAt: string;
  read?: boolean;
}

type Notification = MentionNotice | WorkNotification;

type Event =
  | { t: 'add'; notification: Notification }
  | { t: 'read'; id: string; read: boolean }
  | { t: 'read-all' }
  | { t: 'dismiss'; id: string }
  | { t: 'dismiss-all' }
  /** Comments were removed: what was said about them goes too. */
  | { t: 'forget'; docId: string; commentIds: string[] }
  /** An item was given a new id. */
  | { t: 'move-item'; docId: string; from: string; to: string }
  /** What was said about a workspace's item is no longer so. */
  | { t: 'withdraw'; workspaceId: string; itemId: string; kinds: WorkNoticeKind[] }
  | { t: 'snapshot'; notifications: Notification[] };

const isWork = (n: Notification): n is WorkNotification => n.kind !== undefined;

const withdrawn = (
  list: Notification[],
  about: { workspaceId: string; itemId: string; kinds: readonly WorkNoticeKind[] },
) =>
  list.filter(
    (n) =>
      !isWork(n) ||
      n.workspaceId !== about.workspaceId ||
      n.itemId !== about.itemId ||
      !about.kinds.includes(n.kind),
  );

function fold(events: Event[]): Notification[] {
  let list: Notification[] = [];
  for (const event of events) {
    if (event.t === 'snapshot') list = [...event.notifications];
    else if (event.t === 'add') {
      const { notification } = event;
      // The same thing again takes the place of what was said before.
      if (isWork(notification)) {
        list = withdrawn(list, { ...notification, kinds: [notification.kind] });
      }
      list.push(notification);
    } else if (event.t === 'withdraw') list = withdrawn(list, event);
    else if (event.t === 'read') {
      list = list.map((n) => (n.id === event.id ? { ...n, read: event.read } : n));
    } else if (event.t === 'read-all') list = list.map((n) => ({ ...n, read: true }));
    else if (event.t === 'dismiss') list = list.filter((n) => n.id !== event.id);
    else if (event.t === 'dismiss-all') list = [];
    else if (event.t === 'forget') {
      const gone = new Set(event.commentIds);
      list = list.filter((n) => isWork(n) || n.docId !== event.docId || !gone.has(n.commentId));
    } else if (event.t === 'move-item') {
      list = list.map((n) =>
        !isWork(n) && n.docId === event.docId && n.itemId === event.from
          ? { ...n, itemId: event.to }
          : n,
      );
    }
  }
  const kept = new Set([
    ...list.filter((n) => !isWork(n)).slice(-MAX_NOTIFICATIONS),
    ...list.filter(isWork).slice(-MAX_NOTIFICATIONS),
  ]);
  return list.filter((n) => kept.has(n));
}

const notificationsLog = createEventLog<Event, Notification[]>({
  kind: 'notifications',
  fold,
  snapshot: (notifications) => ({ t: 'snapshot', notifications }),
  compactAfter: COMPACT_AFTER_EVENTS,
});

/** Tells `userId` that a comment mentions them. */
export async function notifyMention(
  context: V2Context,
  userId: string,
  mention: {
    docId: string;
    itemId: string;
    commentId: string;
    threadId: string;
    text: string;
    createdAt: string;
  },
): Promise<void> {
  const { caller } = context;
  await notificationsLog.append(context, notificationsLogId(userId), {
    t: 'add',
    notification: {
      id: randomUUID(),
      docId: mention.docId,
      itemId: mention.itemId,
      commentId: mention.commentId,
      threadId: mention.threadId,
      from: { userId: caller.principal.userId, name: caller.displayName },
      excerpt: mention.text.slice(0, MAX_EXCERPT),
      createdAt: mention.createdAt,
    },
  });
}

/** Tells `userId` about tickets and epics of a workspace. */
export async function notifyWork(
  context: V2Context,
  userId: string,
  workspaceId: string,
  notices: readonly { kind: WorkNoticeKind; itemId: string; title: string }[],
  createdAt: string,
): Promise<void> {
  const { caller } = context;
  await notificationsLog.append(
    context,
    notificationsLogId(userId),
    ...notices.map((notice): Event => ({
      t: 'add',
      notification: {
        id: randomUUID(),
        kind: notice.kind,
        workspaceId,
        itemId: notice.itemId,
        from: { userId: caller.principal.userId, name: caller.displayName },
        excerpt: notice.title.slice(0, MAX_EXCERPT),
        createdAt,
      },
    })),
  );
}

/** Takes back what `userId` was told about an item, if they were. */
export async function withdrawWork(
  context: V2Context,
  userId: string,
  about: { workspaceId: string; itemId: string; kinds: WorkNoticeKind[] },
): Promise<void> {
  const logId = notificationsLogId(userId);
  const { state } = await notificationsLog.read(context, logId);
  if (withdrawn(state, about).length === state.length) return;
  await notificationsLog.append(context, logId, { t: 'withdraw', ...about });
}

/** Comments of `docId` were removed: nobody is still told about them. */
export async function forgetMentions(
  context: V2Context,
  userIds: Iterable<string>,
  docId: string,
  commentIds: string[],
): Promise<void> {
  if (commentIds.length === 0) return;
  for (const userId of new Set(userIds)) {
    await notificationsLog.append(context, notificationsLogId(userId), {
      t: 'forget',
      docId,
      commentIds,
    });
  }
}

/** An item of `docId` has a new id: what points at it follows. */
export async function moveMentions(
  context: V2Context,
  userIds: Iterable<string>,
  docId: string,
  from: string,
  to: string,
): Promise<void> {
  for (const userId of new Set(userIds)) {
    await notificationsLog.append(context, notificationsLogId(userId), {
      t: 'move-item',
      docId,
      from,
      to,
    });
  }
}

interface Place {
  title: string;
  workspaceId: string;
  workspaceName: string;
}

/** Where a notification's document is, or null when the caller may not, or
 * can no longer, read it. */
async function placeOf(context: V2Context, docId: string): Promise<Place | null> {
  try {
    const { entry, access } = await documentFor(context, docId, 'document.read');
    // Refuses a document that has been deleted.
    await context.deps.documents.head(docId);
    return {
      title: entry.title,
      workspaceId: access.workspace.workspaceId,
      workspaceName: access.workspace.name,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status >= 500) throw error;
    return null;
  }
}

/** The name of a notification's workspace, or null when the caller may not,
 * or can no longer, read it. */
async function workspaceNameOf(context: V2Context, workspaceId: string): Promise<string | null> {
  try {
    return (await workspaceFor(context, workspaceId, 'document.read')).workspace.name;
  } catch (error) {
    if (error instanceof HttpError && error.status >= 500) throw error;
    return null;
  }
}

/** Everything under /v2/me/notifications. */
export async function meNotifications(context: V2Context): Promise<void> {
  const { caller, method } = context;
  if (context.parts.length > 3) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const logId = notificationsLogId(caller.principal.userId);
  const id = context.parts.length === 3 ? segment(context, 2) : undefined;

  const reply = async () => {
    const { state } = await notificationsLog.read(context, logId);
    const places = new Map<string, Place | null>();
    for (const docId of new Set(state.flatMap((n) => (isWork(n) ? [] : [n.docId])))) {
      places.set(docId, await placeOf(context, docId));
    }
    const workspaces = new Map<string, string | null>();
    for (const id of new Set(state.flatMap((n) => (isWork(n) ? [n.workspaceId] : [])))) {
      workspaces.set(id, await workspaceNameOf(context, id));
    }
    const items = state
      .filter((n) =>
        isWork(n) ? workspaces.get(n.workspaceId) != null : places.get(n.docId) != null,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => {
        if (isWork(n)) {
          return {
            id: n.id,
            kind: n.kind,
            workspaceId: n.workspaceId,
            workspaceName: workspaces.get(n.workspaceId)!,
            itemId: n.itemId,
            from: { id: n.from.userId, name: n.from.name },
            excerpt: n.excerpt,
            createdAt: n.createdAt,
            read: n.read === true,
          };
        }
        const place = places.get(n.docId)!;
        return {
          id: n.id,
          kind: 'mention',
          docId: n.docId,
          docTitle: place.title,
          workspaceId: place.workspaceId,
          workspaceName: place.workspaceName,
          itemId: n.itemId,
          commentId: n.commentId,
          threadId: n.threadId,
          from: { id: n.from.userId, name: n.from.name },
          excerpt: n.excerpt,
          createdAt: n.createdAt,
          read: n.read === true,
        };
      });
    return context.send(200, {
      notifications: { unread: items.filter((n) => !n.read).length, items },
    });
  };
  const has = async (notificationId: string) =>
    (await notificationsLog.read(context, logId)).state.some((n) => n.id === notificationId);

  if (method === 'GET' && id === undefined) {
    context.describeForAudit('notifications.read');
    return reply();
  }

  if (method === 'PATCH') {
    context.describeForAudit('notifications.update');
    const body = await context.readJson();
    if (typeof body.read !== 'boolean' || (id === undefined && body.read !== true)) {
      fail(
        400,
        'bad-request',
        id === undefined
          ? 'Send { "read": true } to mark every notification read.'
          : 'Send { "read": true } or { "read": false }.',
      );
    }
    if (id === undefined) {
      if ((await notificationsLog.read(context, logId)).state.some((n) => !n.read)) {
        await notificationsLog.append(context, logId, { t: 'read-all' });
      }
      return reply();
    }
    if (!(await has(id))) fail(404, 'not-found', 'There is no such notification.');
    await notificationsLog.append(context, logId, { t: 'read', id, read: body.read });
    return reply();
  }

  if (method === 'DELETE') {
    context.describeForAudit('notifications.dismiss');
    if (id === undefined) {
      if ((await notificationsLog.read(context, logId)).state.length > 0) {
        await notificationsLog.append(context, logId, { t: 'dismiss-all' });
      }
      return reply();
    }
    if (!(await has(id))) fail(404, 'not-found', 'There is no such notification.');
    await notificationsLog.append(context, logId, { t: 'dismiss', id });
    return reply();
  }

  methodNotAllowed(context);
}
