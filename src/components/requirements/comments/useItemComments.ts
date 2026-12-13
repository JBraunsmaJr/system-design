import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StoreClientError } from '../../../collab/access/storeErrors';
import type { RequirementsStore } from '../../../collab/stores/requirementsStore';
import {
  createTrustedStoreClient,
  type TrustedComments,
} from '../../../collab/trusted/trustedStoreClient';
import {
  cleanCommentText,
  commentCount,
  commentIdsRemovedWith,
  type CommentKind,
  type CommentStatus,
  type CommentThread,
  deleteItemQuestion,
  type ItemComment,
  parseItemComment,
  threadsByItem,
  withoutStrayReplies,
} from '../../../domain/requirements/comments';
import { type CommentMention, parseMentions } from '../../../domain/requirements/mentions';
import type { FeedbackStatus } from '../../../domain/demos/feedback';
import type { DemoFeedback, FeedbackEntry } from '../../demos/feedback/useDemoFeedback';

/** A comment, and where it is kept. */
export interface CommentEntry extends ItemComment {
  /** The store keeps a workspace document's comments; without one they are
   * in the document. */
  source: 'store' | 'document';
  /** This person wrote it. Only known through the store. */
  mine: boolean;
}

export type CommentThreadEntry = CommentThread<CommentEntry>;

/**
 * The comments on a document's requirement items, wherever they are kept.
 *
 * In a workspace they go through the store, which is what lets someone who
 * may only read the document take part: they are kept beside the document,
 * not in it. Anywhere else they are part of the document.
 */
export interface ItemComments {
  /** Every item's threads, by item id, oldest thread first. */
  threadsByItem: ReadonlyMap<string, CommentThreadEntry[]>;
  /** Feedback from the demos that a requirement was made from, by that
   * requirement's id. Shown with the item's comments, never copied. */
  feedbackByItem: ReadonlyMap<string, FeedbackEntry[]>;
  /** How many things about each item are waiting to be resolved: threads
   * that need resolution, and linked feedback that is still open. */
  openCountByItem: ReadonlyMap<string, number>;
  /** May resolve any thread, change its kind, and delete. */
  canModerate: boolean;
  /** The last thing that went wrong, in words. */
  error: string | null;
  /**
   * Who a comment can mention: the people a workspace document is shared
   * with, without this person. Empty where comments are kept in the
   * document, which knows nobody.
   */
  people: readonly CommentMention[];
  /** A comment to bring into view, when someone followed a notification
   * to it; `onFocusHandled` says it has been. */
  focusCommentId: string | null;
  onFocusHandled(): void;
  /** Starts a thread on an item. False when it could not be kept. */
  post(draft: {
    itemId: string;
    text: string;
    kind: CommentKind;
    mentions?: readonly CommentMention[];
  }): Promise<boolean>;
  /** Replies to a thread. False when it could not be kept. */
  reply(thread: CommentEntry, text: string, mentions?: readonly CommentMention[]): Promise<boolean>;
  /** Editors, and whoever started the thread. */
  canResolve(thread: CommentEntry): boolean;
  setStatus(thread: CommentEntry, status: CommentStatus): void;
  setKind(thread: CommentEntry, kind: CommentKind): void;
  /** Removes a comment at once; a thread goes with its replies. Ask first. */
  remove(comment: CommentEntry): void;
  /** Resolves or reopens a piece of linked feedback, where it is kept. */
  setFeedbackStatus(entry: FeedbackEntry, status: FeedbackStatus): void;
  /**
   * Call while comments are on screen; the returned function says they no
   * longer are. Other people's comments are followed only meanwhile.
   */
  watch(): () => void;
}

/**
 * Where comments are kept, when that is a store: the part of the store
 * client this uses. A document's comments by default; a workspace's
 * comments on its official items through officialComments.ts.
 */
export interface CommentsApi {
  comments(
    docId: string,
    options?: { since?: number; waitSeconds?: number; signal?: AbortSignal },
  ): Promise<TrustedComments>;
  addComment(
    docId: string,
    draft:
      | { itemId: string; text: string; kind?: string; mentions?: string[] }
      | { parentId: string; text: string; mentions?: string[] },
  ): Promise<TrustedComments>;
  updateComment(
    docId: string,
    commentId: string,
    change: { status: 'open' | 'resolved' } | { kind: 'comment' | 'needs-resolution' },
  ): Promise<TrustedComments>;
  removeComment(docId: string, commentId: string): Promise<TrustedComments>;
  removeItemComments(docId: string, itemId: string): Promise<TrustedComments>;
  moveItemComments(docId: string, fromItemId: string, toItemId: string): Promise<TrustedComments>;
  mentionablePeople(
    docId: string,
    signal?: AbortSignal,
  ): Promise<{ userId: string; displayName: string; me?: boolean }[]>;
}

export interface ItemCommentsOptions {
  /** In place of the store's comments on the document. Must be stable.
   * `docId` then only names what is being followed. */
  api?: CommentsApi | null;
  /** The store, when the open document is in a workspace there. */
  storeUrl: string | null;
  docId: string;
  inWorkspace: boolean;
  /** May read the workspace document but not change it. */
  readOnly: boolean;
  /** The document's own store, unguarded. */
  requirementsStore: RequirementsStore;
  /** What is kept in the document. */
  documentComments: readonly ItemComment[] | undefined;
  /** This person's name, for comments kept in the document. */
  authorName: string;
  feedback: DemoFeedback;
  /** The comment a notification pointed at, until it has been shown. */
  focusCommentId?: string | null;
  onFocusHandled?: () => void;
}

/** How long the store holds a read open for something new. */
const WAIT_SECONDS = 25;
/** How long to leave it after the store could not be reached. */
const RETRY_MS = 5000;

function words(error: unknown): string {
  if (error instanceof StoreClientError) {
    if (error.reason === 'offline') return 'The store could not be reached. Nothing was sent.';
    if (error.reason === 'unauthenticated') return 'You are signed out. Sign in and try again.';
    if (error.reason === 'quota' || error.reason === 'forbidden') return error.message;
  }
  return 'That did not work. Try again.';
}

interface StoreState {
  docId: string;
  items: CommentEntry[];
}

const NO_COMMENTS: readonly ItemComment[] = [];
const NO_PEOPLE: readonly CommentMention[] = [];
const idsOf = (mentions: readonly CommentMention[] | undefined) =>
  mentions && mentions.length > 0 ? { mentions: mentions.map((m) => m.id) } : {};

export function useItemComments(options: ItemCommentsOptions): {
  comments: ItemComments;
  /**
   * `requirementsStore` with an item's comments kept in step with the item:
   * deleting one that has comments asks first and then deletes them with
   * it, and converting one to another type (which gives it a new id) takes
   * them along. Hand this to the views in place of the store itself.
   */
  guardedStore: RequirementsStore;
  /** Takes an item's comments to a new id: for an id that changes some
   * other way than through the store above (promotion, documentItems.ts). */
  moveItemComments: (fromItemId: string, toItemId: string) => void;
  /** Reads the store's comments again. */
  refreshComments: () => void;
} {
  const { storeUrl, docId, requirementsStore, authorName, readOnly, feedback } = options;
  const documentComments = options.documentComments ?? NO_COMMENTS;
  const viaStore = options.inWorkspace && !!storeUrl;
  const given = options.api ?? null;
  const client = useMemo<CommentsApi | null>(
    () => given ?? (viaStore && storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
    [given, viaStore, storeUrl],
  );
  // Raised to read the comments again: something changed them from
  // outside this hook (a promotion moved some to the workspace).
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);

  const [held, setHeld] = useState<StoreState>({ docId, items: [] });
  // Another document's comments are not this one's.
  const storeItems = held.docId === docId ? held.items : (NO_COMMENTS as CommentEntry[]);
  const [error, setError] = useState<string | null>(null);
  const [watchers, setWatchers] = useState(0);
  const watching = watchers > 0;

  const versionRef = useRef<number | null>(null);
  const accept = useCallback(
    (reply: TrustedComments) => {
      versionRef.current = reply.version;
      // Null: nothing has changed since the version asked about.
      if (reply.items === null) return;
      const items: CommentEntry[] = [];
      for (const raw of reply.items) {
        const comment = parseItemComment(raw);
        if (comment) {
          items.push({
            ...comment,
            source: 'store',
            mine: (raw as { mine?: unknown }).mine === true,
          });
        }
      }
      setHeld({ docId, items });
    },
    [docId],
  );

  // Read once when the document opens, so the counts are known. While
  // comments are on screen the store is then asked to hold each read until
  // there is something new, so a reply arrives without asking every few
  // seconds.
  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    versionRef.current = null;
    const follow = async () => {
      while (!controller.signal.aborted) {
        const since = versionRef.current;
        try {
          accept(
            await client.comments(
              docId,
              since === null
                ? { signal: controller.signal }
                : { since, waitSeconds: WAIT_SECONDS, signal: controller.signal },
            ),
          );
        } catch {
          if (controller.signal.aborted) return;
          // Not reached, or refused: what is on screen stays.
          await new Promise<void>((resolve) => {
            timer = setTimeout(resolve, RETRY_MS);
          });
          continue;
        }
        if (!watching) return;
        if (document.visibilityState !== 'visible') {
          await new Promise<void>((resolve) => {
            const onVisible = () => {
              document.removeEventListener('visibilitychange', onVisible);
              resolve();
            };
            document.addEventListener('visibilitychange', onVisible);
            controller.signal.addEventListener('abort', onVisible);
          });
        }
      }
    };
    void follow();
    return () => {
      controller.abort();
      if (timer !== null) clearTimeout(timer);
    };
  }, [client, docId, watching, accept, asked]);

  // Who can be mentioned, asked for when comments come on screen: it only
  // matters to someone about to write one.
  const [known, setKnown] = useState<{ docId: string; people: CommentMention[] }>({
    docId,
    people: [],
  });
  useEffect(() => {
    if (!client || !watching) return;
    const controller = new AbortController();
    client.mentionablePeople(docId, controller.signal).then(
      (list) => {
        const others = Array.isArray(list) ? list.filter((person) => person?.me !== true) : [];
        setKnown({
          docId,
          people: parseMentions(
            others.map((person) => ({ id: person.userId, name: person.displayName })),
          ),
        });
      },
      // Not reached: there is nobody to offer, and comments still work.
      () => {},
    );
    return () => controller.abort();
  }, [client, docId, watching]);
  const people = client && known.docId === docId ? known.people : NO_PEOPLE;

  const all = useMemo<CommentEntry[]>(() => {
    const viaDocument = documentComments.map((comment): CommentEntry => ({
      ...comment,
      source: 'document',
      mine: false,
    }));
    return withoutStrayReplies(client ? [...storeItems, ...viaDocument] : viaDocument);
  }, [client, storeItems, documentComments]);
  const threads = useMemo(() => threadsByItem(all), [all]);

  const feedbackByItem = useMemo(() => {
    const byItem = new Map<string, FeedbackEntry[]>();
    for (const item of feedback.items) {
      if (!item.requirementId) continue;
      const list = byItem.get(item.requirementId);
      if (list) list.push(item);
      else byItem.set(item.requirementId, [item]);
    }
    return byItem;
  }, [feedback.items]);

  const openCountByItem = useMemo(() => {
    const counts = new Map<string, number>();
    const add = (itemId: string) => counts.set(itemId, (counts.get(itemId) ?? 0) + 1);
    for (const [itemId, list] of threads) {
      for (const thread of list) if (thread.isOpen) add(itemId);
    }
    for (const [itemId, list] of feedbackByItem) {
      for (const item of list) if (item.status === 'open') add(itemId);
    }
    return counts;
  }, [threads, feedbackByItem]);

  /** Sends a change to the store and shows where that leaves things. */
  const send = useCallback(
    async (work: () => Promise<TrustedComments>): Promise<boolean> => {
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

  const author = useMemo(() => ({ name: authorName.trim() || 'Someone' }), [authorName]);

  const post = useCallback<ItemComments['post']>(
    async (draft) => {
      const text = cleanCommentText(draft.text);
      if (!text) return false;
      if (client) {
        return send(() =>
          client.addComment(docId, {
            itemId: draft.itemId,
            text,
            kind: draft.kind,
            ...idsOf(draft.mentions),
          }),
        );
      }
      requirementsStore.addComment({
        id: crypto.randomUUID(),
        itemId: draft.itemId,
        text,
        author,
        createdAt: new Date().toISOString(),
        kind: draft.kind,
        status: 'open',
      });
      return true;
    },
    [client, send, docId, requirementsStore, author],
  );

  const reply = useCallback<ItemComments['reply']>(
    async (thread, raw, mentions) => {
      const text = cleanCommentText(raw);
      if (!text) return false;
      if (thread.source === 'store') {
        if (!client) return false;
        return send(() =>
          client.addComment(docId, { parentId: thread.id, text, ...idsOf(mentions) }),
        );
      }
      requirementsStore.addComment({
        id: crypto.randomUUID(),
        itemId: thread.itemId,
        parentId: thread.id,
        text,
        author,
        createdAt: new Date().toISOString(),
      });
      return true;
    },
    [client, send, docId, requirementsStore, author],
  );

  const setStatus = useCallback<ItemComments['setStatus']>(
    (thread, status) => {
      if (thread.source === 'store') {
        if (client) void send(() => client.updateComment(docId, thread.id, { status }));
      } else requirementsStore.updateComment(thread.id, { status });
    },
    [client, send, docId, requirementsStore],
  );
  const setKind = useCallback<ItemComments['setKind']>(
    (thread, kind) => {
      if (thread.source === 'store') {
        if (client) void send(() => client.updateComment(docId, thread.id, { kind }));
      } else requirementsStore.updateComment(thread.id, { kind });
    },
    [client, send, docId, requirementsStore],
  );

  const allRef = useRef(all);
  const threadsRef = useRef(threads);
  useEffect(() => {
    allRef.current = all;
    threadsRef.current = threads;
  }, [all, threads]);

  const remove = useCallback<ItemComments['remove']>(
    (comment) => {
      if (comment.source === 'store') {
        if (client) void send(() => client.removeComment(docId, comment.id));
      } else {
        requirementsStore.removeComments(commentIdsRemovedWith(allRef.current, comment.id));
      }
    },
    [client, send, docId, requirementsStore],
  );

  const canModerate = !readOnly;
  const canResolve = useCallback(
    (thread: CommentEntry) => canModerate || thread.mine,
    [canModerate],
  );
  const watch = useCallback(() => {
    setWatchers((n) => n + 1);
    return () => setWatchers((n) => n - 1);
  }, []);
  const setFeedbackStatus = feedback.setStatus;

  /** Takes an item's comments to its new id, wherever they are kept. */
  const move = useCallback(
    (fromItemId: string, toItemId: string) => {
      if (fromItemId === toItemId) return;
      const moved = allRef.current.filter((c) => c.itemId === fromItemId);
      if (moved.length === 0) return;
      if (moved.some((c) => c.source === 'document')) {
        requirementsStore.moveComments(fromItemId, toItemId);
      }
      if (client && moved.some((c) => c.source === 'store')) {
        void send(() => client.moveItemComments(docId, fromItemId, toItemId));
      }
    },
    [client, send, docId, requirementsStore],
  );

  const guardedStore = useMemo<RequirementsStore>(() => {
    return {
      ...requirementsStore,
      deleteItem: (id) => {
        const about = allRef.current.filter((c) => c.itemId === id);
        if (about.length === 0) {
          requirementsStore.deleteItem(id);
          return;
        }
        const count = commentCount(threadsRef.current.get(id) ?? []) || about.length;
        if (!window.confirm(deleteItemQuestion(id, count))) return;
        const inDocument = about.filter((c) => c.source === 'document').map((c) => c.id);
        const finish = () => {
          requirementsStore.removeComments(inDocument);
          requirementsStore.deleteItem(id);
        };
        if (!client || !about.some((c) => c.source === 'store')) {
          finish();
          return;
        }
        // The store's go first: if they cannot be removed the item stays,
        // so that nothing is left said about an item that is gone.
        void send(() => client.removeItemComments(docId, id)).then((removed) => {
          if (removed) finish();
          else {
            window.alert(
              `${id} was not deleted, because its comments could not be. Check your connection and try again.`,
            );
          }
        });
      },
      convertItemType: (id, newTypeId) => {
        const newId = requirementsStore.convertItemType(id, newTypeId);
        if (newId) move(id, newId);
        return newId;
      },
      convertAllItemsOfType: (fromTypeId, toTypeId) => {
        // Converting keeps each item's place in the list, which is how the
        // ids before and after are matched.
        const before = requirementsStore.getSnapshot().items;
        const converted = requirementsStore.convertAllItemsOfType(fromTypeId, toTypeId);
        const after = requirementsStore.getSnapshot().items;
        if (converted > 0 && after.length === before.length) {
          before.forEach((item, index) => {
            if (item.typeId === fromTypeId) move(item.id, after[index].id);
          });
        }
        return converted;
      },
    };
  }, [requirementsStore, client, send, docId, move]);

  const focusCommentId = options.focusCommentId ?? null;
  const focusHandledRef = useRef(options.onFocusHandled);
  useEffect(() => {
    focusHandledRef.current = options.onFocusHandled;
  }, [options.onFocusHandled]);
  const onFocusHandled = useCallback(() => focusHandledRef.current?.(), []);

  const comments = useMemo<ItemComments>(
    () => ({
      people,
      focusCommentId,
      onFocusHandled,
      threadsByItem: threads,
      feedbackByItem,
      openCountByItem,
      canModerate,
      error,
      post,
      reply,
      canResolve,
      setStatus,
      setKind,
      remove,
      setFeedbackStatus,
      watch,
    }),
    [
      people,
      focusCommentId,
      onFocusHandled,
      threads,
      feedbackByItem,
      openCountByItem,
      canModerate,
      error,
      post,
      reply,
      canResolve,
      setStatus,
      setKind,
      remove,
      setFeedbackStatus,
      watch,
    ],
  );

  return { comments, guardedStore, moveItemComments: move, refreshComments: refresh };
}
