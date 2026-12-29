import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StoreClientError } from '../../../collab/access/storeErrors';
import type { RequirementsStore } from '../../../collab/stores/requirementsStore';
import {
  type CommentsOf,
  createTrustedStoreClient,
  type TrustedComments,
  type TrustedStoreClient,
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
  /** Where it is kept: with the document in the store, in the document
   * itself, or with the workspace, when it is about a workspace item. */
  source: 'store' | 'document' | 'workspace';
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
 *
 * The workspace view has no document: there they are the workspace's, about
 * its own items.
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

export interface ItemCommentsOptions {
  /** The store, when the open document is in a workspace there. */
  storeUrl: string | null;
  /** The open document. Null in the workspace view, which has none: what is
   * said there is all the workspace's, so `workspaceId` is needed. */
  docId: string | null;
  inWorkspace: boolean;
  /** The workspace the document is in: what is said about the items that
   * belong to it is kept there. */
  workspaceId?: string | null;
  /** May read the workspace document, or the workspace, but not change it. */
  readOnly: boolean;
  /** The document's own store, or the workspace's in its view; unguarded. */
  requirementsStore: RequirementsStore;
  /** What is kept in the document. */
  documentComments: readonly ItemComment[] | undefined;
  /** This person's name, for comments kept in the document. */
  authorName: string;
  /** Left out where no item was made from feedback on a demo. */
  feedback?: DemoFeedback;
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
const NO_FEEDBACK: readonly FeedbackEntry[] = [];
const ignore = () => {};
const idsOf = (mentions: readonly CommentMention[] | undefined) =>
  mentions && mentions.length > 0 ? { mentions: mentions.map((m) => m.id) } : {};

/**
 * The comments the store keeps for a document or a workspace. Read once
 * when it opens, so the counts are known. While comments are on screen the
 * store is then asked to hold each read until there is something new, so a
 * reply arrives without asking every few seconds.
 */
function useFollowedComments(
  client: TrustedStoreClient | null,
  of: CommentsOf | null,
  key: string,
  source: CommentEntry['source'],
  watching: boolean,
): { items: CommentEntry[]; accept(reply: TrustedComments): void } {
  const [held, setHeld] = useState<StoreState>({ docId: key, items: [] });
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
          items.push({ ...comment, source, mine: (raw as { mine?: unknown }).mine === true });
        }
      }
      setHeld({ docId: key, items });
    },
    [key, source],
  );

  useEffect(() => {
    if (!client || !of) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    versionRef.current = null;
    const follow = async () => {
      while (!controller.signal.aborted) {
        const since = versionRef.current;
        try {
          accept(
            await client.comments(
              of,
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
  }, [client, of, watching, accept]);

  // Another document's comments are not this one's.
  return {
    items: client && of && held.docId === key ? held.items : (NO_COMMENTS as CommentEntry[]),
    accept,
  };
}

export function useItemComments(options: ItemCommentsOptions): {
  comments: ItemComments;
  /**
   * `requirementsStore` with an item's comments kept in step with the item:
   * deleting one that has comments asks first and then deletes them with
   * it, and converting one to another type (which gives it a new id) takes
   * them along. Hand this to the views in place of the store itself.
   */
  guardedStore: RequirementsStore;
} {
  const { storeUrl, docId, requirementsStore, authorName, readOnly } = options;
  const feedbackItems = options.feedback?.items ?? NO_FEEDBACK;
  const setFeedbackStatus = options.feedback?.setStatus ?? ignore;
  const documentComments = options.documentComments ?? NO_COMMENTS;
  const viaStore = options.inWorkspace && !!storeUrl;
  const client = useMemo(
    () => (viaStore && storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
    [viaStore, storeUrl],
  );

  const [error, setError] = useState<string | null>(null);
  const [watchers, setWatchers] = useState(0);
  const watching = watchers > 0;

  const workspaceId = (client && options.workspaceId) || null;
  const ofWorkspace = useMemo<CommentsOf | null>(
    () => (workspaceId ? { workspaceId } : null),
    [workspaceId],
  );
  const ofDocument = useFollowedComments(client, docId, docId ?? '', 'store', watching);
  const ofWork = useFollowedComments(
    client,
    ofWorkspace,
    `workspace:${workspaceId ?? ''}`,
    'workspace',
    watching,
  );
  const storeItems = ofDocument.items;
  const workItems = ofWork.items;
  const accept = ofDocument.accept;
  const acceptWork = ofWork.accept;

  // Who can be mentioned, asked for when comments come on screen: it only
  // matters to someone about to write one. Nobody in the workspace view: a
  // mention's notification opens a document, and there is none.
  const [known, setKnown] = useState<{ docId: string | null; people: CommentMention[] }>({
    docId,
    people: [],
  });
  useEffect(() => {
    if (!client || !docId || !watching) return;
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
    return withoutStrayReplies(
      client ? [...storeItems, ...workItems, ...viaDocument] : viaDocument,
    );
  }, [client, storeItems, workItems, documentComments]);
  const threads = useMemo(() => threadsByItem(all), [all]);

  const feedbackByItem = useMemo(() => {
    const byItem = new Map<string, FeedbackEntry[]>();
    for (const item of feedbackItems) {
      if (!item.requirementId) continue;
      const list = byItem.get(item.requirementId);
      if (list) list.push(item);
      else byItem.set(item.requirementId, [item]);
    }
    return byItem;
  }, [feedbackItems]);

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
    async (
      work: () => Promise<TrustedComments>,
      source: CommentEntry['source'] = 'store',
    ): Promise<boolean> => {
      try {
        (source === 'workspace' ? acceptWork : accept)(await work());
        setError(null);
        return true;
      } catch (failure) {
        setError(words(failure));
        return false;
      }
    },
    [accept, acceptWork],
  );
  /** Whose comments one kept in the store is among. Without a document they
   * are all the workspace's. */
  const whose = useCallback(
    (source: CommentEntry['source']): CommentsOf =>
      source === 'workspace' && ofWorkspace ? ofWorkspace : docId!,
    [ofWorkspace, docId],
  );
  /** Where the store keeps what is said about the items of what is open. */
  const ownSource: CommentEntry['source'] = docId === null ? 'workspace' : 'store';

  const author = useMemo(() => ({ name: authorName.trim() || 'Someone' }), [authorName]);

  const post = useCallback<ItemComments['post']>(
    async (draft) => {
      const text = cleanCommentText(draft.text);
      if (!text) return false;
      if (client) {
        // What is said about a workspace item is kept by the workspace.
        const about = requirementsStore
          .getSnapshot()
          .items.find((item) => item.id === draft.itemId);
        const source = ofWorkspace && about?.workspace ? 'workspace' : ownSource;
        return send(
          () =>
            client.addComment(whose(source), {
              itemId: draft.itemId,
              text,
              kind: draft.kind,
              ...idsOf(draft.mentions),
              ...(source === 'workspace' && docId ? { docId } : {}),
            }),
          source,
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
    [client, send, docId, requirementsStore, author, ofWorkspace, ownSource, whose],
  );

  const reply = useCallback<ItemComments['reply']>(
    async (thread, raw, mentions) => {
      const text = cleanCommentText(raw);
      if (!text) return false;
      if (thread.source !== 'document') {
        if (!client) return false;
        return send(
          () =>
            client.addComment(whose(thread.source), {
              parentId: thread.id,
              text,
              ...idsOf(mentions),
              ...(thread.source === 'workspace' && docId ? { docId } : {}),
            }),
          thread.source,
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
    [client, send, docId, requirementsStore, author, whose],
  );

  const setStatus = useCallback<ItemComments['setStatus']>(
    (thread, status) => {
      if (thread.source !== 'document') {
        if (client) {
          void send(
            () => client.updateComment(whose(thread.source), thread.id, { status }),
            thread.source,
          );
        }
      } else requirementsStore.updateComment(thread.id, { status });
    },
    [client, send, whose, requirementsStore],
  );
  const setKind = useCallback<ItemComments['setKind']>(
    (thread, kind) => {
      if (thread.source !== 'document') {
        if (client) {
          void send(
            () => client.updateComment(whose(thread.source), thread.id, { kind }),
            thread.source,
          );
        }
      } else requirementsStore.updateComment(thread.id, { kind });
    },
    [client, send, whose, requirementsStore],
  );

  const allRef = useRef(all);
  const threadsRef = useRef(threads);
  useEffect(() => {
    allRef.current = all;
    threadsRef.current = threads;
  }, [all, threads]);

  const remove = useCallback<ItemComments['remove']>(
    (comment) => {
      if (comment.source !== 'document') {
        if (client) {
          void send(() => client.removeComment(whose(comment.source), comment.id), comment.source);
        }
      } else {
        requirementsStore.removeComments(commentIdsRemovedWith(allRef.current, comment.id));
      }
    },
    [client, send, whose, requirementsStore],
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

  const guardedStore = useMemo<RequirementsStore>(() => {
    /** Takes an item's comments to its new id, wherever they are kept. */
    const move = (fromItemId: string, toItemId: string) => {
      if (fromItemId === toItemId) return;
      const moved = allRef.current.filter(
        (c) => c.itemId === fromItemId && c.source !== 'workspace',
      );
      if (moved.length === 0) return;
      if (moved.some((c) => c.source === 'document')) {
        requirementsStore.moveComments(fromItemId, toItemId);
      }
      if (client && moved.some((c) => c.source === 'store')) {
        void send(() => client.moveItemComments(whose('store'), fromItemId, toItemId));
      }
    };
    return {
      ...requirementsStore,
      deleteItem: (id) => {
        // What the workspace keeps about an item of its own stays when one is
        // deleted from a document: that removes only the document's copy. In
        // the workspace view it is the item itself that goes.
        const about = allRef.current.filter(
          (c) => c.itemId === id && (c.source === 'document' || c.source === ownSource),
        );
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
        if (!client || !about.some((c) => c.source === ownSource)) {
          finish();
          return;
        }
        // The store's go first: if they cannot be removed the item stays,
        // so that nothing is left said about an item that is gone.
        void send(() => client.removeItemComments(whose(ownSource), id), ownSource).then(
          (removed) => {
            if (removed) finish();
            else {
              window.alert(
                `${id} was not deleted, because its comments could not be. Check your connection and try again.`,
              );
            }
          },
        );
      },
      convertItemType: (id, newTypeId, body) => {
        const newId = requirementsStore.convertItemType(id, newTypeId, body);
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
  }, [requirementsStore, client, send, whose, ownSource]);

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

  return { comments, guardedStore };
}
