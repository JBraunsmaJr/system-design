import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Circle, CircleDot, X } from 'lucide-react';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import { describeUnread, type Notification } from '../../domain/requirements/notifications';
import { excerptWithImageNames } from '../../domain/images/imageText';
import { useNotifications } from './useNotifications';

interface NotificationsMenuProps {
  /** The store this person is signed in to. */
  storeUrl: string;
  /** Goes to what a notification is about. */
  onOpen: (notification: Notification) => void;
}

const DROPDOWN_WIDTH = 360;

/** "5 min ago", "Yesterday"; a date once it is more than a week old. */
function ago(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** "expires Mar 3, 2027". The day is one in UTC, so it is the same date
 * wherever it is read. */
function tokenEnd(expiresAt: string, now = Date.now()): string {
  const day = new Date(expiresAt).toLocaleDateString('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  return `${Date.parse(expiresAt) <= now ? 'expired' : 'expires'} ${day}`;
}

/** What happened, in a line: "Dee gave you PLAT-12". */
function What({ notification }: { notification: Notification }) {
  if (notification.kind === 'gitlab-token') {
    return (
      <>
        <strong>GitLab token</strong> {tokenEnd(notification.expiresAt)}
      </>
    );
  }
  const item = <span className="notifications-menu__item-id">{notification.itemId}</span>;
  switch (notification.kind) {
    case 'unblocked':
      return <>{item} is no longer blocked</>;
    case 'pipeline-failed':
      return <>The pipeline failed on {item}</>;
    case 'ready-to-merge':
      return <>{item} is ready to merge</>;
  }
  const did = {
    assigned: 'assigned you',
    'changes-requested': 'asked for changes on',
    mention: 'mentioned you on',
  }[notification.kind];
  return (
    <>
      <strong>{notification.fromName}</strong> {did} {item}
    </>
  );
}

/**
 * The bell in the toolbar: the comments that mention the signed-in person,
 * the tickets given to them, the ones no longer blocked, the ones whose merge
 * requests need them and the GitLab tokens running out, with a count of the
 * ones not yet read.
 *
 * Choosing one goes to what it is about and marks it read. Each can also be
 * marked read or unread, or dismissed, without going anywhere; dismissing
 * takes it off this list and changes nothing else. The store keeps all
 * of that, so it is the same in every browser the person signs in from.
 */
export function NotificationsMenu({ storeUrl, onOpen }: NotificationsMenuProps) {
  const notifications = useNotifications(storeUrl);
  const { items, unread } = notifications;
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { position } = usePositionedDropdown({ triggerRef, dropdownRef, isOpen });
  const close = () => setIsOpen(false);
  useOutsideClick({ refs: [triggerRef, dropdownRef], isOpen, onClose: close });

  return (
    <div className="notifications-menu">
      <button
        ref={triggerRef}
        type="button"
        className="toolbar__icon-button notifications-menu__trigger"
        onClick={() => {
          if (!isOpen) notifications.refresh();
          setIsOpen((open) => !open);
        }}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={describeUnread(unread)}
        title={describeUnread(unread)}
      >
        <Bell size={15} />
        {unread > 0 && (
          <span className="notifications-menu__badge" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {isOpen &&
        position &&
        createPortal(
          <div
            ref={dropdownRef}
            className="notifications-menu__dropdown"
            role="dialog"
            aria-label="Notifications"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              width: DROPDOWN_WIDTH,
            }}
          >
            <div className="notifications-menu__header">
              <strong>Notifications</strong>
              <button
                type="button"
                className="notifications-menu__link"
                disabled={unread === 0}
                onClick={notifications.markAllRead}
              >
                Mark all as read
              </button>
              <button
                type="button"
                className="notifications-menu__link"
                disabled={items.length === 0}
                onClick={notifications.dismissAll}
              >
                Clear all
              </button>
            </div>
            {notifications.failed && (
              <p className="notifications-menu__problem" role="alert">
                That did not work. Check your connection and try again.
              </p>
            )}
            {items.length === 0 ? (
              <p className="notifications-menu__empty">
                No notifications. You are told here when someone mentions you in a comment or
                assigns you a workspace ticket, when one of yours is no longer blocked or its merge
                request needs you, and when a GitLab token of a workspace you own runs out.
              </p>
            ) : (
              <ul className="notifications-menu__list">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className={`notifications-menu__item${item.read ? '' : ' is-unread'}`}
                  >
                    <button
                      type="button"
                      className="notifications-menu__open"
                      onClick={() => {
                        if (!item.read) notifications.markRead(item.id, true);
                        close();
                        onOpen(item);
                      }}
                    >
                      <span className="notifications-menu__what">
                        <What notification={item} />
                      </span>
                      {item.kind === 'gitlab-token' && (
                        <span className="notifications-menu__excerpt">
                          Paste a new one in the workspace's settings.
                        </span>
                      )}
                      {'excerpt' in item && item.excerpt && (
                        <span className="notifications-menu__excerpt">
                          {excerptWithImageNames(item.excerpt)}
                        </span>
                      )}
                      <span className="notifications-menu__where">
                        {[
                          'docTitle' in item ? item.docTitle : '',
                          item.workspaceName,
                          ago(item.createdAt),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                    <span className="notifications-menu__actions">
                      <button
                        type="button"
                        className="notifications-menu__action"
                        onClick={() => notifications.markRead(item.id, !item.read)}
                        aria-label={item.read ? 'Mark as unread' : 'Mark as read'}
                        title={item.read ? 'Mark as unread' : 'Mark as read'}
                      >
                        {item.read ? <Circle size={12} /> : <CircleDot size={12} />}
                      </button>
                      <button
                        type="button"
                        className="notifications-menu__action"
                        onClick={() => notifications.dismiss(item.id)}
                        aria-label="Dismiss"
                        title="Dismiss"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
