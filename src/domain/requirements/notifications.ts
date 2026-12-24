/**
 * What the store tells the signed-in person: that a comment mentions them,
 * that a workspace's ticket was given to them, or that one of theirs is no
 * longer blocked. The store decides who is told what and keeps whether it
 * was read (store/src/v2/notificationRoutes.ts, workNotices.ts).
 *
 * Pure: no React, no store, no window.
 */
import { documentItemHref, workspaceItemHref } from './itemAddress.ts';

interface NotificationBase {
  id: string;
  workspaceName: string;
  /** The item it is about. */
  itemId: string;
  /** Who mentioned you, or made the change. */
  fromName: string;
  /** How the comment begins, or the ticket's title. */
  excerpt: string;
  /** ISO time. */
  createdAt: string;
  read: boolean;
}

export interface MentionNotification extends NotificationBase {
  kind: 'mention';
  docId: string;
  docTitle: string;
  commentId: string;
}

export interface WorkNotification extends NotificationBase {
  kind: 'assigned' | 'unblocked';
  workspaceId: string;
}

export type Notification = MentionNotification | WorkNotification;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** The notifications in what the store sent, as it ordered them. A kind
 * this editor does not know, from a newer store, is left out. */
export function parseNotifications(raw: unknown): Notification[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Notification>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { id, kind, docId, workspaceId, itemId, commentId, createdAt } = entry;
    if (!isId(id) || !isId(itemId) || byId.has(id)) continue;
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) continue;
    const text = (value: unknown, otherwise: string) =>
      (typeof value === 'string' ? value.trim() : '') || otherwise;
    const base: NotificationBase = {
      id,
      workspaceName: text(entry.workspaceName, ''),
      itemId,
      fromName: text(isRecord(entry.from) ? entry.from.name : null, 'Someone'),
      excerpt: text(entry.excerpt, ''),
      createdAt,
      read: entry.read === true,
    };
    if (kind === 'mention' && isId(docId) && isId(commentId)) {
      byId.set(id, { ...base, kind, docId, commentId, docTitle: text(entry.docTitle, 'Untitled') });
    } else if ((kind === 'assigned' || kind === 'unblocked') && isId(workspaceId)) {
      byId.set(id, { ...base, kind, workspaceId });
    }
  }
  return [...byId.values()];
}

/** Where a notification leads. `base` is where the editor is. */
export function notificationHref(base: string, notification: Notification): string {
  return notification.kind === 'mention'
    ? documentItemHref(base, notification.docId, notification)
    : workspaceItemHref(base, notification.workspaceId, notification.itemId);
}

/** "3 unread notifications", for the bell. */
export const describeUnread = (count: number): string =>
  count === 0 ? 'Notifications' : `${count} unread notification${count === 1 ? '' : 's'}`;
