import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createTrustedStoreClient,
  type TrustedNotifications,
} from '../../collab/trusted/trustedStoreClient';
import {
  type MentionNotification,
  parseMentionNotifications,
} from '../../domain/requirements/mentions';

/** How often the store is asked while the page is in view. A mention is
 * not urgent to the second, and one request a minute costs nothing. */
const REFRESH_MS = 60_000;

export interface Notifications {
  /** Newest first. */
  items: readonly MentionNotification[];
  unread: number;
  /** The last change could not be made. */
  failed: boolean;
  refresh(): void;
  markRead(id: string, read: boolean): void;
  markAllRead(): void;
  /** Takes one off the list. The comment it is about stays. */
  dismiss(id: string): void;
  dismissAll(): void;
}

/**
 * What was said to the signed-in person: the comments that mention them,
 * kept by the store together with whether each has been read. Asked for
 * when the page opens, each time it comes back into view, and once a
 * minute meanwhile.
 */
export function useNotifications(storeUrl: string | null): Notifications {
  const client = useMemo(
    () => (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
    [storeUrl],
  );
  const [held, setHeld] = useState<{ items: MentionNotification[]; unread: number }>({
    items: [],
    unread: 0,
  });
  const [failed, setFailed] = useState(false);
  /** Counts requests, so that a slow reply does not undo a later one. */
  const latest = useRef(0);

  const ask = useCallback(
    (work: (signal?: AbortSignal) => Promise<TrustedNotifications>, isChange: boolean) => {
      const mine = ++latest.current;
      work().then(
        (reply) => {
          if (mine !== latest.current) return;
          const items = parseMentionNotifications(reply?.items);
          setHeld({ items, unread: items.filter((item) => !item.read).length });
          if (isChange) setFailed(false);
        },
        () => {
          // Not reached while only looking: what is on screen stays.
          if (isChange && mine === latest.current) setFailed(true);
        },
      );
    },
    [],
  );

  const refresh = useCallback(() => {
    if (client) ask(() => client.notifications(), false);
  }, [client, ask]);

  useEffect(() => {
    if (!client) return;
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, refresh]);

  return useMemo<Notifications>(
    () => ({
      items: client ? held.items : [],
      unread: client ? held.unread : 0,
      failed,
      refresh,
      markRead: (id, read) => {
        if (client) ask(() => client.markNotification(id, read), true);
      },
      markAllRead: () => {
        if (client) ask(() => client.markAllNotificationsRead(), true);
      },
      dismiss: (id) => {
        if (client) ask(() => client.dismissNotification(id), true);
      },
      dismissAll: () => {
        if (client) ask(() => client.dismissAllNotifications(), true);
      },
    }),
    [client, held, failed, refresh, ask],
  );
}
