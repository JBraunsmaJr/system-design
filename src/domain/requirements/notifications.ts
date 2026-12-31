/**
 * What the store tells the signed-in person: that a comment mentions them,
 * that a workspace's ticket was given to them, that one of theirs is no
 * longer blocked, that its merge requests need them, or that a workspace they
 * own needs a new GitLab token. The store decides who is told what and keeps
 * whether it was read (store/src/v2/notificationRoutes.ts, workNotices.ts).
 *
 * Pure: no React, no store, no window.
 */
import { documentItemHref, workspaceItemHref } from './itemAddress.ts';

interface NotificationBase {
  id: string;
  workspaceName: string;
  /** ISO time. */
  createdAt: string;
  read: boolean;
}

interface ItemNotification extends NotificationBase {
  /** The item it is about. */
  itemId: string;
  /** Who mentioned you, or made the change. */
  fromName: string;
  /** How the comment begins, or the ticket's title. */
  excerpt: string;
}

export interface MentionNotification extends ItemNotification {
  kind: 'mention';
  docId: string;
  docTitle: string;
  commentId: string;
}

/** In a comment written in a workspace's own view, which has no document. */
export interface WorkspaceMentionNotification extends ItemNotification {
  kind: 'mention';
  docId: null;
  workspaceId: string;
  commentId: string;
}

/** About a ticket or epic of a workspace; the last three, what GitLab says of
 * a ticket's merge requests. */
const WORK_KINDS = [
  'assigned',
  'unblocked',
  'pipeline-failed',
  'changes-requested',
  'ready-to-merge',
] as const;
type WorkKind = (typeof WORK_KINDS)[number];
const isWorkKind = (kind: unknown): kind is WorkKind => WORK_KINDS.includes(kind as WorkKind);

export interface WorkNotification extends ItemNotification {
  kind: WorkKind;
  workspaceId: string;
}

/** The token a workspace reads GitLab with is about to stop working, or has. */
export interface TokenNotification extends NotificationBase {
  kind: 'gitlab-token';
  workspaceId: string;
  /** The day it stops, YYYY-MM-DD. */
  expiresAt: string;
}

export type Notification =
  MentionNotification | WorkspaceMentionNotification | WorkNotification | TokenNotification;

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
    if (!isId(id) || byId.has(id)) continue;
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) continue;
    const text = (value: unknown, otherwise: string) =>
      (typeof value === 'string' ? value.trim() : '') || otherwise;
    const about: NotificationBase = {
      id,
      workspaceName: text(entry.workspaceName, ''),
      createdAt,
      read: entry.read === true,
    };
    if (kind === 'gitlab-token') {
      const { expiresAt } = entry;
      if (!isId(workspaceId) || typeof expiresAt !== 'string') continue;
      if (Number.isNaN(Date.parse(expiresAt))) continue;
      byId.set(id, { ...about, kind, workspaceId, expiresAt });
      continue;
    }
    if (!isId(itemId)) continue;
    const base: ItemNotification = {
      ...about,
      itemId,
      fromName: text(isRecord(entry.from) ? entry.from.name : null, 'Someone'),
      excerpt: text(entry.excerpt, ''),
    };
    if (kind === 'mention' && isId(docId) && isId(commentId)) {
      byId.set(id, { ...base, kind, docId, commentId, docTitle: text(entry.docTitle, 'Untitled') });
    } else if (kind === 'mention' && !docId && isId(workspaceId) && isId(commentId)) {
      byId.set(id, { ...base, kind, docId: null, workspaceId, commentId });
    } else if (isWorkKind(kind) && isId(workspaceId)) {
      byId.set(id, { ...base, kind, workspaceId });
    }
  }
  return [...byId.values()];
}

/** Where a notification leads. `base` is where the editor is. */
export function notificationHref(
  base: string,
  notification: Exclude<Notification, TokenNotification>,
): string {
  return notification.kind === 'mention' && notification.docId !== null
    ? documentItemHref(base, notification.docId, notification)
    : workspaceItemHref(base, notification.workspaceId, notification.itemId);
}

/** "3 unread notifications", for the bell. */
export const describeUnread = (count: number): string =>
  count === 0 ? 'Notifications' : `${count} unread notification${count === 1 ? '' : 's'}`;
