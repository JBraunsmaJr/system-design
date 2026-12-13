/**
 * /v2 comments on a workspace's official work items (docs/workspace-plan.md).
 *
 *   GET    /v2/workspaces/:id/plan/comments?since=&wait=   every comment
 *   POST   /v2/workspaces/:id/plan/comments                comment on an item, or reply to a thread
 *   PATCH  /v2/workspaces/:id/plan/comments/:commentId     resolve or reopen a thread, or change its kind
 *   DELETE /v2/workspaces/:id/plan/comments/:commentId     remove a comment; a thread goes with its replies
 *   POST   /v2/workspaces/:id/plan/comments/adoptions      move a document's comments about items it promoted
 *   GET    /v2/workspaces/:id/plan/people                  who can be mentioned
 *
 * The same discussion as on a document's items (commentRoutes.ts), with the
 * same rules for who may do what, but kept beside the items in a table
 * (`work_item_comments`) rather than in a log beside a document: an
 * official item belongs to the workspace, is read from the workspace plan
 * as well as from the document it came from, and may have no document at
 * all. A comment names its item by number; the reply also gives the id
 * (`ENG-412`), which is what the editor knows the item by.
 *
 *   - read, comment, reply: anyone who may see the plan (viewer);
 *   - resolve, reopen, change the kind: an editor, or whoever started the thread;
 *   - remove: an editor.
 *
 * When a document's items are promoted, what was said about them moves
 * here with them (`adoptions`): each comment as it was, its author and time
 * included. Someone mentioned is told (notificationRoutes.ts). The
 * notification leads to the document the item came from, which shows this
 * discussion; for an item with no document it leads to the workspace's
 * plan.
 */
import { randomUUID } from 'crypto';
import { positiveInt } from '../httpService.ts';
import type { WorkItemComment, WorkItemStore } from '../workItems.ts';
import {
  MAX_COMMENT_TEXT,
  MAX_COMMENTS_EACH,
  MAX_MENTIONS,
  MAX_REPLIES,
  isId,
  isKind,
  mentionable,
  takeItemComments,
} from './commentRoutes.ts';
import {
  documentFor,
  fail,
  methodNotAllowed,
  translating,
  workspaceFor,
  type V2Context,
} from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';
import { forgetMentions, moveMentions, notifyMention } from './notificationRoutes.ts';

/** Comments a workspace's items may hold between them. */
export const MAX_ITEM_COMMENTS = 20000;
/** Items one adoption may name. */
const MAX_ADOPTED_ITEMS = 2000;

/** The sections of /plan that are handled here. */
export const ITEM_COMMENT_SECTIONS: ReadonlySet<string> = new Set(['comments', 'people']);

const waiters = createChangeWaiters();
const waitKey = (workspaceId: string) => `item-comments:${workspaceId}`;

export async function workspaceItemComments(
  context: V2Context,
  workspaceId: string,
  items: WorkItemStore,
): Promise<void> {
  const { caller, method, parts } = context;
  const section = parts[3];
  const userId = caller.principal.userId;
  const audit = (operation: string, detail: Record<string, unknown> = {}) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });
  const afterwards = (work: () => Promise<void>) => work().catch(() => {});

  const json = (key: string | null, comment: WorkItemComment) => ({
    id: comment.id,
    itemId: `${key ?? ''}-${comment.number}`,
    number: comment.number,
    parentId: comment.parentId,
    text: comment.text,
    author: { id: comment.author.userId, name: comment.author.name },
    createdAt: comment.createdAt,
    ...(comment.parentId === null
      ? { kind: comment.kind ?? 'comment', status: comment.status ?? 'open' }
      : {}),
    mentions: (comment.mentions ?? []).map((m) => ({ id: m.userId, name: m.name })),
    mine: comment.author.userId === userId,
  });
  const reply = async (status: number) => {
    const [held, key] = await translating(
      async () => [await items.comments(workspaceId), await items.key(workspaceId)] as const,
    );
    return context.send(status, {
      comments: {
        workspaceId,
        version: held.version,
        items: held.comments.map((comment) => json(key, comment)),
      },
    });
  };
  const changed = () => waiters.changed(waitKey(workspaceId));

  // /v2/workspaces/:id/plan/people
  if (section === 'people') {
    if (parts.length !== 4) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('plan.comments.people');
    await workspaceFor(context, workspaceId, 'plan.read');
    const held = await translating(() => items.comments(workspaceId));
    const people = await mentionable(context, workspaceId, held.comments);
    return context.send(200, {
      people: [...people]
        .map(([id, displayName]) => ({ userId: id, displayName, me: id === userId }))
        .sort(
          (a, b) => a.displayName.localeCompare(b.displayName) || (a.userId < b.userId ? -1 : 1),
        ),
    });
  }

  // /v2/workspaces/:id/plan/comments
  if (parts.length === 4) {
    if (method === 'GET') {
      context.describeForAudit('plan.comments.read');
      await workspaceFor(context, workspaceId, 'plan.read');
      const since = positiveInt(context.url.searchParams.get('since'), 'since');
      const wait = Math.min(
        positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
        MAX_WAIT_SECONDS,
      );
      if (wait > 0 && since !== undefined) {
        await waiters.wait(
          context.request,
          waitKey(workspaceId),
          async () => (await items.commentVersion(workspaceId)) !== since,
          wait,
        );
      }
      const version = await translating(() => items.commentVersion(workspaceId));
      if (since !== undefined && since === version) {
        return context.send(200, { comments: { workspaceId, version, items: null } });
      }
      return reply(200);
    }

    if (method === 'POST') {
      context.describeForAudit('plan.comments.add');
      // Seeing the plan is enough to say something about it. workspaceFor
      // has already refused an archived workspace to all but administrators;
      // nothing in one changes, comments included.
      const access = await workspaceFor(context, workspaceId, 'plan.read');
      if (access.workspace.archivedAt) {
        fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
      }
      const body = await context.readJson();
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (text === '' || text.length > MAX_COMMENT_TEXT) {
        fail(400, 'bad-request', `A comment is 1 to ${MAX_COMMENT_TEXT} characters.`);
      }
      const replying = body.parentId !== undefined && body.parentId !== null;
      if (replying && !isId(body.parentId)) {
        fail(400, 'bad-request', 'parentId is the id of the thread replied to.');
      }
      if (!replying && (!Number.isInteger(body.number) || (body.number as number) < 1)) {
        fail(400, 'bad-request', 'A comment says which item it is about: number.');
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
      const held = await translating(() => items.comments(workspaceId));
      const thread = replying ? held.comments.find((c) => c.id === body.parentId) : undefined;
      if (replying && (!thread || thread.parentId !== null)) {
        fail(404, 'not-found', 'There is no such thread to reply to.');
      }
      const mine = held.comments.filter((c) => c.author.userId === userId);
      if (held.comments.length >= MAX_ITEM_COMMENTS || mine.length >= MAX_COMMENTS_EACH) {
        fail(
          409,
          'quota',
          'This workspace has as many comments as it can hold. Remove threads that are no longer needed.',
        );
      }
      if (thread && held.comments.filter((c) => c.parentId === thread.id).length >= MAX_REPLIES) {
        fail(409, 'quota', 'This thread has as many replies as it can hold. Start a new one.');
      }
      const people =
        mentionIds.length > 0
          ? await mentionable(context, workspaceId, held.comments)
          : new Map<string, string>();
      if (!mentionIds.every((id) => people.has(id))) {
        fail(400, 'bad-request', 'Only people in this workspace can be mentioned: see /people.');
      }
      const number = thread ? thread.number : (body.number as number);
      const comment: WorkItemComment = {
        id: randomUUID(),
        number,
        parentId: thread ? thread.id : null,
        text,
        author: { userId, name: caller.displayName },
        createdAt: new Date().toISOString(),
        ...(thread
          ? {}
          : {
              kind: isKind(body.kind) ? body.kind : ('comment' as const),
              status: 'open' as const,
            }),
        ...(mentionIds.length > 0
          ? { mentions: mentionIds.map((id) => ({ userId: id, name: people.get(id)! })) }
          : {}),
      };
      await translating(() => items.addComments(workspaceId, [comment]));
      changed();
      await audit('plan.comments.add', { commentId: comment.id, number });
      await afterwards(async () => {
        if (mentionIds.length === 0) return;
        const item = await items.item(workspaceId, number);
        const key = await items.key(workspaceId);
        if (key === null) return;
        for (const id of mentionIds) {
          if (id === userId) continue;
          // Where it leads: the document the item came from, which shows
          // this discussion; or, for an item with no document, the plan.
          await notifyMention(context, id, {
            docId: item.origin?.docId ?? null,
            planWorkspaceId: workspaceId,
            itemId: `${key}-${number}`,
            commentId: comment.id,
            threadId: comment.parentId ?? comment.id,
            text: comment.text,
            createdAt: comment.createdAt,
          });
        }
      });
      return reply(201);
    }

    methodNotAllowed(context);
  }

  // /v2/workspaces/:id/plan/comments/adoptions
  if (parts.length === 5 && parts[4] === 'adoptions') {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('plan.comments.adopt');
    await workspaceFor(context, workspaceId, 'plan.write');
    const body = await context.readJson();
    const docId = body.docId;
    const moves = body.moves;
    if (
      !isId(docId) ||
      !Array.isArray(moves) ||
      moves.length === 0 ||
      moves.length > MAX_ADOPTED_ITEMS ||
      !moves.every(
        (move) =>
          move !== null &&
          typeof move === 'object' &&
          isId((move as { itemId?: unknown }).itemId) &&
          Number.isInteger((move as { number?: unknown }).number),
      )
    ) {
      fail(
        400,
        'bad-request',
        `Say which document (docId) and which of its items became which (moves: up to ${MAX_ADOPTED_ITEMS} of { itemId, number }).`,
      );
    }
    const wanted = moves as Array<{ itemId: string; number: number }>;
    const { access } = await documentFor(context, docId, 'document.write');
    if (access.workspace.workspaceId !== workspaceId) {
      fail(409, 'conflict', 'That document is not in this workspace.');
    }
    // Only for items this document was promoted into: nobody moves a
    // discussion onto an item that is not theirs.
    const key = await translating(() => items.key(workspaceId));
    for (const move of wanted) {
      const item = await translating(() => items.item(workspaceId, move.number));
      if (item.origin?.docId !== docId) {
        fail(409, 'conflict', `Item ${move.number} was not promoted from that document.`);
      }
    }
    const numberOf = new Map(wanted.map((move) => [move.itemId, move.number]));
    const taken = await takeItemComments(context, docId, [...numberOf.keys()]);
    if (taken.length > 0) {
      await translating(() =>
        items.addComments(
          workspaceId,
          taken.map((comment) => ({
            id: comment.id,
            number: numberOf.get(comment.itemId)!,
            parentId: comment.parentId,
            text: comment.text,
            author: comment.author,
            createdAt: comment.createdAt,
            kind: comment.kind,
            status: comment.status,
            mentions: comment.mentions,
          })),
        ),
      );
      changed();
      await audit('plan.comments.adopt', { docId, comments: taken.length });
      // What points at these comments follows the item to its new id.
      await afterwards(async () => {
        if (key === null) return;
        for (const [itemId, number] of numberOf) {
          const mentioned = taken
            .filter((comment) => comment.itemId === itemId)
            .flatMap((comment) => (comment.mentions ?? []).map((m) => m.userId));
          if (mentioned.length > 0) {
            await moveMentions(context, mentioned, docId, itemId, `${key}-${number}`);
          }
        }
      });
    }
    return context.send(200, { adopted: taken.length });
  }

  // /v2/workspaces/:id/plan/comments/:commentId
  if (parts.length !== 5) fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  const commentId = parts[4];
  const find = async () => {
    const held = await translating(() => items.comments(workspaceId));
    const comment = held.comments.find((c) => c.id === commentId);
    if (!comment) fail(404, 'not-found', 'There is no such comment.');
    return { comment, all: held.comments };
  };

  if (method === 'PATCH') {
    context.describeForAudit('plan.comments.update');
    const access = await workspaceFor(context, workspaceId, 'plan.read');
    if (access.workspace.archivedAt) {
      fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
    }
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
    const { comment: thread } = await find();
    if (thread.parentId !== null) {
      fail(400, 'bad-request', 'Only a thread is resolved or has a kind, not a reply to one.');
    }
    if (thread.author.userId !== userId && access.role === 'viewer') {
      fail(
        403,
        'forbidden',
        'Only an editor or whoever started a thread can resolve or change it.',
      );
    }
    if (changesStatus && (thread.kind ?? 'comment') !== 'needs-resolution') {
      fail(409, 'conflict', 'Only a thread that needs resolution is resolved or reopened.');
    }
    await translating(() =>
      items.updateComment(
        workspaceId,
        commentId,
        changesStatus
          ? { status: body.status as 'open' | 'resolved' }
          : { kind: body.kind as 'comment' | 'needs-resolution' },
      ),
    );
    changed();
    await audit('plan.comments.update', {
      commentId,
      ...(changesStatus ? { status: body.status } : { kind: body.kind }),
    });
    return reply(200);
  }

  if (method === 'DELETE') {
    context.describeForAudit('plan.comments.remove');
    await workspaceFor(context, workspaceId, 'plan.write');
    const { comment } = await find();
    const origin = (await translating(() => items.item(workspaceId, comment.number))).origin;
    const gone = await translating(() => items.removeComment(workspaceId, commentId));
    changed();
    await audit('plan.comments.remove', { commentId });
    await afterwards(() =>
      forgetMentions(
        context,
        gone.flatMap((c) => (c.mentions ?? []).map((m) => m.userId)),
        // As notifyMention filed them: under the document, or under none.
        origin?.docId ?? '',
        gone.map((c) => c.id),
      ),
    );
    return reply(200);
  }

  methodNotAllowed(context);
}
