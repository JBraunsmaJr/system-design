/**
 * Comments on official work items (docs/workspace-plan.md).
 *
 * What is said about an official item is kept by the workspace, beside the
 * item, so that the same discussion is read from the workspace plan and
 * from the document the item came from. Two things here:
 *
 *   - `workspaceCommentsApi` lets useItemComments follow a workspace's
 *     comments exactly as it follows a document's;
 *   - `mergeItemComments` puts a document's own comments and its
 *     workspace's together for the views, and sends each thing a person
 *     does to wherever that comment is kept.
 */
import type { TrustedStoreClient } from '../../../collab/trusted/trustedStoreClient';
import type { CommentEntry, CommentsApi, ItemComments } from './useItemComments';

/** The number in an official item's id (`ENG-412`), or null. */
export function officialNumberOf(itemId: string): number | null {
  const match = /-(\d+)$/.exec(itemId);
  return match ? Number(match[1]) : null;
}

export function workspaceCommentsApi(
  client: Pick<
    TrustedStoreClient,
    | 'workItemComments'
    | 'addWorkItemComment'
    | 'updateWorkItemComment'
    | 'removeWorkItemComment'
    | 'mentionablePlanPeople'
  >,
  workspaceId: string,
): CommentsApi {
  return {
    comments: (_docId, options) => client.workItemComments(workspaceId, options),
    addComment: (_docId, draft) => {
      if ('parentId' in draft) return client.addWorkItemComment(workspaceId, draft);
      const { itemId, ...rest } = draft;
      const number = officialNumberOf(itemId);
      if (number === null) return Promise.reject(new Error(`${itemId} is not an official item.`));
      return client.addWorkItemComment(workspaceId, { ...rest, number });
    },
    updateComment: (_docId, commentId, change) =>
      client.updateWorkItemComment(workspaceId, commentId, change),
    removeComment: (_docId, commentId) => client.removeWorkItemComment(workspaceId, commentId),
    // An official item is not deleted and keeps its id: nothing to do.
    removeItemComments: () => client.workItemComments(workspaceId),
    moveItemComments: () => client.workItemComments(workspaceId),
    mentionablePeople: (_docId, signal) => client.mentionablePlanPeople(workspaceId, signal),
  };
}

/**
 * A document's comments and its workspace's comments on official items, as
 * one. A new thread goes to the workspace when its item is official; a
 * reply, a resolution or a removal goes to wherever the thread is.
 */
export function mergeItemComments(
  own: ItemComments,
  official: ItemComments,
  isOfficial: (itemId: string) => boolean,
): ItemComments {
  const theirs = new Set<string>();
  for (const threads of official.threadsByItem.values()) {
    for (const thread of threads) {
      theirs.add(thread.root.id);
      for (const reply of thread.replies) theirs.add(reply.id);
    }
  }
  const of = (comment: CommentEntry) => (theirs.has(comment.id) ? official : own);

  const threadsByItem = new Map(own.threadsByItem);
  for (const [itemId, threads] of official.threadsByItem) {
    // Something said in the document that has not moved yet comes first:
    // it was said first.
    threadsByItem.set(itemId, [...(threadsByItem.get(itemId) ?? []), ...threads]);
  }
  const openCountByItem = new Map(own.openCountByItem);
  for (const [itemId, count] of official.openCountByItem) {
    openCountByItem.set(itemId, (openCountByItem.get(itemId) ?? 0) + count);
  }

  return {
    ...own,
    threadsByItem,
    openCountByItem,
    error: own.error ?? official.error,
    people: own.people.length > 0 ? own.people : official.people,
    post: (draft) => (isOfficial(draft.itemId) ? official.post(draft) : own.post(draft)),
    reply: (thread, text, mentions) => of(thread).reply(thread, text, mentions),
    canResolve: (thread) => of(thread).canResolve(thread),
    setStatus: (thread, status) => of(thread).setStatus(thread, status),
    setKind: (thread, kind) => of(thread).setKind(thread, kind),
    remove: (comment) => of(comment).remove(comment),
    watch: () => {
      const stopOwn = own.watch();
      const stopOfficial = official.watch();
      return () => {
        stopOwn();
        stopOfficial();
      };
    },
  };
}
