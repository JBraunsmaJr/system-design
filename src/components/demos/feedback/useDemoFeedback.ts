import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StoreClientError } from '../../../collab/access/storeErrors';
import type { DemosStore } from '../../../collab/stores/yjsDemosStore';
import {
  createTrustedStoreClient,
  type TrustedFeedback,
} from '../../../collab/trusted/trustedStoreClient';
import {
  cleanFeedbackText,
  type FeedbackDraft,
  type FeedbackItem,
  type FeedbackStatus,
  parseFeedbackItem,
  sortFeedback,
} from '../../../domain/demos/feedback';

/** An item, and where it is kept. */
export interface FeedbackEntry extends FeedbackItem {
  /** The store keeps a workspace document's feedback; without one it is in
   * the document. */
  source: 'store' | 'document';
  /** This person wrote it. Only known through the store. */
  mine: boolean;
}

/**
 * The feedback on a document's demos, wherever it is kept.
 *
 * In a workspace it goes through the store, which is what lets someone who
 * may only read the document leave some: it is kept beside the document,
 * not in it. Anywhere else it is part of the document, like the demos.
 */
export interface DemoFeedback {
  items: FeedbackEntry[];
  /** May resolve, reopen, link and remove any item. */
  canModerate: boolean;
  /** The last thing that went wrong, in words. */
  error: string | null;
  /** Leaves feedback. False when it could not be kept. */
  leave(draft: FeedbackDraft): Promise<boolean>;
  setStatus(entry: FeedbackEntry, status: FeedbackStatus): void;
  /** Records the requirement made from an item, or forgets it. */
  link(entry: FeedbackEntry, requirementId: string | null): void;
  remove(entry: FeedbackEntry): void;
  /**
   * Call while feedback is on screen; the returned function says it no
   * longer is. Other people's feedback is looked for only meanwhile.
   */
  watch(): () => void;
}

export interface DemoFeedbackOptions {
  /** The store, when the open document is in a workspace there. */
  storeUrl: string | null;
  docId: string;
  inWorkspace: boolean;
  /** May read the workspace document but not change it. */
  readOnly: boolean;
  demosStore: DemosStore;
  /** What is kept in the document. */
  documentFeedback: readonly FeedbackItem[];
  /** This person's name, for feedback kept in the document. */
  authorName: string;
}

/** How often other people's feedback is looked for while it is on screen. */
const REFRESH_MS = 8000;

function words(error: unknown): string {
  if (error instanceof StoreClientError) {
    if (error.reason === 'offline') return 'The store could not be reached. Nothing was sent.';
    if (error.reason === 'quota') return error.message;
    if (error.reason === 'unauthenticated') return 'You are signed out. Sign in and try again.';
    if (error.reason === 'forbidden') return error.message;
  }
  return 'That did not work. Try again.';
}

interface StoreState {
  docId: string;
  version: number | null;
  items: FeedbackEntry[];
}

export function useDemoFeedback(options: DemoFeedbackOptions): DemoFeedback {
  const { storeUrl, docId, demosStore, documentFeedback, authorName, readOnly } = options;
  const viaStore = options.inWorkspace && !!storeUrl;
  const client = useMemo(
    () => (viaStore && storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
    [viaStore, storeUrl],
  );

  const [held, setHeld] = useState<StoreState>({ docId, version: null, items: [] });
  // Another document's feedback is not this one's.
  const store = held.docId === docId ? held : { docId, version: null, items: [] };
  const [error, setError] = useState<string | null>(null);
  const [watchers, setWatchers] = useState(0);
  const watching = watchers > 0;

  const versionRef = useRef<number | null>(null);
  const accept = useCallback(
    (reply: TrustedFeedback) => {
      versionRef.current = reply.version;
      // Null: nothing has changed since the version asked about.
      if (reply.items === null) return;
      const items: FeedbackEntry[] = [];
      for (const raw of reply.items) {
        const item = parseFeedbackItem(raw);
        if (item) {
          items.push({
            ...item,
            source: 'store',
            mine: (raw as { mine?: unknown }).mine === true,
          });
        }
      }
      setHeld({ docId, version: reply.version, items });
    },
    [docId],
  );

  // Read once when the document opens, so the count of open items is known,
  // and again every few seconds while someone is looking at it.
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    versionRef.current = null;
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      client.feedback(docId, versionRef.current === null ? {} : { since: versionRef.current }).then(
        (reply) => {
          if (!stopped) accept(reply);
        },
        () => {
          // Not reached, or refused: what is on screen stays, and the next
          // read tries again.
        },
      );
    };
    read();
    const timer = watching ? setInterval(read, REFRESH_MS) : null;
    return () => {
      stopped = true;
      if (timer !== null) clearInterval(timer);
    };
  }, [client, docId, watching, accept]);

  const viaDocument = useMemo<FeedbackEntry[]>(
    () => documentFeedback.map((item) => ({ ...item, source: 'document', mine: false })),
    [documentFeedback],
  );
  const items = useMemo(
    () =>
      client ? (sortFeedback([...store.items, ...viaDocument]) as FeedbackEntry[]) : viaDocument,
    [client, store.items, viaDocument],
  );

  /** Sends a change to the store and shows where that leaves things. */
  const send = useCallback(
    async (work: () => Promise<TrustedFeedback>): Promise<boolean> => {
      try {
        accept(await work());
        setError(null);
        return true;
      } catch (failure) {
        setError(words(failure));
        return false;
      }
    },
    [accept],
  );

  const leave = useCallback(
    async (draft: FeedbackDraft): Promise<boolean> => {
      const text = cleanFeedbackText(draft.text);
      if (!text) return false;
      if (client) return send(() => client.leaveFeedback(docId, { text, place: draft.place }));
      demosStore.addFeedback({
        id: crypto.randomUUID(),
        text,
        author: { name: authorName.trim() || 'Someone' },
        createdAt: new Date().toISOString(),
        place: draft.place,
        status: 'open',
      });
      return true;
    },
    [client, send, docId, demosStore, authorName],
  );

  const setStatus = useCallback(
    (entry: FeedbackEntry, status: FeedbackStatus) => {
      if (entry.source === 'store') {
        if (client) void send(() => client.updateFeedback(docId, entry.id, { status }));
      } else demosStore.updateFeedback(entry.id, { status });
    },
    [client, send, docId, demosStore],
  );
  const link = useCallback(
    (entry: FeedbackEntry, requirementId: string | null) => {
      if (entry.source === 'store') {
        if (client) void send(() => client.updateFeedback(docId, entry.id, { requirementId }));
      } else demosStore.updateFeedback(entry.id, { requirementId });
    },
    [client, send, docId, demosStore],
  );
  const remove = useCallback(
    (entry: FeedbackEntry) => {
      if (entry.source === 'store') {
        if (client) void send(() => client.removeFeedback(docId, entry.id));
      } else demosStore.removeFeedback(entry.id);
    },
    [client, send, docId, demosStore],
  );
  const watch = useCallback(() => {
    setWatchers((n) => n + 1);
    return () => setWatchers((n) => n - 1);
  }, []);

  return useMemo(
    () => ({ items, canModerate: !readOnly, error, leave, setStatus, link, remove, watch }),
    [items, readOnly, error, leave, setStatus, link, remove, watch],
  );
}
