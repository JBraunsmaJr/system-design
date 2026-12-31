/**
 * What a change to a workspace's work means for the people doing it, told
 * to them as notifications (notificationRoutes.ts):
 *
 *   assigned    a ticket or epic was given to you
 *   unblocked   something of yours that was waiting on other work no longer is
 *
 * and, when GitLab says so (gitlabSync.ts), that the merge requests of one of
 * yours failed their pipeline, had changes asked for or are ready to merge.
 *
 * Only these. A notification for everything that happens to a ticket is one
 * nobody reads. For the same reason:
 *
 *   - nobody is told what they did themselves, or about closed work;
 *   - a notification that has stopped being true is taken back: the ticket
 *     went to someone else, was deleted, or is blocked again;
 *   - being told the same thing twice leaves one notification, the newer.
 *
 * A ticket is assigned to a member of the workspace's team, which is a
 * roster and not a list of accounts. The team's own log says which member
 * each signed-in person is (`workspacePeople`, written by the editor), and
 * which statuses finish work. Members nobody has signed in as are not told.
 * Two members who turned out to be one person are one here too
 * (`mergedMembers`): their tickets moving over is not work being given out.
 *
 * Only work that belongs to the workspace is seen here: the store does not
 * read what is in a document.
 */
import * as Y from 'yjs';
import { workspaceTeamLogId } from '../documentCatalog.ts';
import type { V2Context } from './context.ts';
import { isMissing } from './eventLog.ts';
import { NEEDS, type Status } from './gitlabRules.ts';
import { notifyWork, withdrawWork, type WorkNoticeKind } from './notificationRoutes.ts';

interface Item {
  id: string;
  title: string;
  status: string | undefined;
  assigneeId: string | undefined;
  /** It was moved here from a document, by its own history. Whoever has it
   * had it there: moving it is not giving it to them. */
  promoted: boolean;
}

/** The work, as far as notifications depend on it. */
export interface WorkState {
  /** By where each is kept, which outlives a change of id. */
  items: Map<string, Item>;
  /** Item id -> the ids of what has to be finished first. */
  blockersOf: Map<string, string[]>;
}

const textOf = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);

export function workStateOf(doc: Y.Doc): WorkState {
  const items = new Map<string, Item>();
  for (const [key, value] of doc.getMap<unknown>('items')) {
    if (!(value instanceof Y.Map)) continue;
    const id = textOf(value.get('id'));
    if (!id) continue;
    const history = value.get('history');
    items.set(key, {
      id,
      title: textOf(value.get('title')) ?? '',
      status: textOf(value.get('status')),
      assigneeId: textOf(value.get('assigneeId')),
      promoted:
        history instanceof Y.Array &&
        history.toArray().some((entry) => (entry as { field?: unknown })?.field === 'promoted'),
    });
  }
  // Which end of each blocking type comes first: as blockerSideOf has it in
  // the editor (requirementsRegistry.ts).
  const blockerSide = new Map<string, 'from' | 'to'>();
  for (const [id, value] of doc.getMap<unknown>('relationshipTypes')) {
    const type = value as { isBlocking?: unknown; blockerSide?: unknown } | null;
    if (!type || type.isBlocking !== true) continue;
    const side = type.blockerSide ?? (id === 'depends-on' ? 'to' : 'from');
    blockerSide.set(id, side === 'to' ? 'to' : 'from');
  }
  const blockersOf = new Map<string, string[]>();
  for (const value of doc.getMap<unknown>('relationships').values()) {
    const link = value as { typeId?: unknown; fromItemId?: unknown; toItemId?: unknown } | null;
    const side = link && blockerSide.get(link.typeId as string);
    const from = textOf(link?.fromItemId);
    const to = textOf(link?.toItemId);
    if (!side || !from || !to) continue;
    const [blocker, blocked] = side === 'from' ? [from, to] : [to, from];
    blockersOf.set(blocked, [...(blockersOf.get(blocked) ?? []), blocker]);
  }
  return { items, blockersOf };
}

export interface WorkNotice {
  kind: WorkNoticeKind;
  memberId: string;
  itemId: string;
  title: string;
}
export interface WorkNoticeChanges {
  tell: WorkNotice[];
  withdraw: { memberId: string; itemId: string; kinds: WorkNoticeKind[] }[];
}

/** Whether anything that can make a notification is different. */
function mayMatter(before: WorkState, after: WorkState): boolean {
  if (before.items.size !== after.items.size) return true;
  for (const [key, now] of after.items) {
    const was = before.items.get(key);
    if (!was || was.assigneeId !== now.assigneeId || was.status !== now.status) return true;
  }
  const links = (state: WorkState) =>
    [...state.blockersOf]
      .map(([id, blockers]) => `${id}<${[...blockers].sort().join()}`)
      .sort()
      .join(';');
  return links(before) !== links(after);
}

/** Who is to be told what, given which statuses close work. */
export function noticesBetween(
  before: WorkState,
  after: WorkState,
  isClosed: (status: string | undefined) => boolean,
): WorkNoticeChanges {
  const changes: WorkNoticeChanges = { tell: [], withdraw: [] };
  /** Whether each state has something open in an item's way. */
  const blockedIn = (state: WorkState) => {
    const open = new Set<string>();
    for (const item of state.items.values()) if (!isClosed(item.status)) open.add(item.id);
    return (itemId: string) => (state.blockersOf.get(itemId) ?? []).some((id) => open.has(id));
  };
  const wasBlocked = blockedIn(before);
  const isBlocked = blockedIn(after);

  for (const [key, was] of before.items) {
    const now = after.items.get(key);
    if (was.assigneeId && was.assigneeId !== now?.assigneeId) {
      changes.withdraw.push({
        memberId: was.assigneeId,
        itemId: was.id,
        kinds: ['assigned', 'unblocked', ...NEEDS],
      });
    }
  }
  for (const [key, now] of after.items) {
    const memberId = now.assigneeId;
    if (!memberId) continue;
    const was = before.items.get(key);
    const about = { memberId, itemId: now.id, title: now.title };
    if (was?.assigneeId !== memberId) {
      if (!isClosed(now.status) && (was || !now.promoted)) {
        changes.tell.push({ kind: 'assigned', ...about });
      }
      continue;
    }
    if (isClosed(now.status) && !isClosed(was.status)) {
      changes.withdraw.push({ memberId, itemId: now.id, kinds: [...NEEDS] });
    }
    const blockedBefore = wasBlocked(was.id);
    const blockedNow = isBlocked(now.id);
    if (blockedBefore && !blockedNow && !isClosed(now.status)) {
      changes.tell.push({ kind: 'unblocked', ...about });
    } else if (!blockedBefore && blockedNow) {
      changes.withdraw.push({ memberId, itemId: now.id, kinds: ['unblocked'] });
    }
  }
  return changes;
}

/** The workspace's team, as its log has it. */
export async function readTeam(context: V2Context, workspaceId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    const { blobs } = await context.deps.documents.read(workspaceTeamLogId(workspaceId));
    for (const blob of blobs) {
      try {
        Y.applyUpdate(doc, blob.bytes);
      } catch {
        // Not an update the store can read.
      }
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return doc;
}

/** Which statuses close work: the team's own, or the ones it starts with,
 * of which only `done` does (workflow.ts in the editor). */
export function closedBy(team: Y.Doc): (status: string | undefined) => boolean {
  const categories = new Map<string, unknown>();
  for (const [id, value] of team.getMap<unknown>('workflowStatuses')) {
    if (value instanceof Y.Map) categories.set(id, value.get('category'));
  }
  return (status) => {
    if (status === undefined) return false;
    if (!categories.has(status)) return status === 'done';
    const category = categories.get(status);
    return category === 'done' || category === 'dropped';
  };
}

/** What a team starts with: as DEFAULT_WORKFLOW in the editor (workflow.ts). */
const FIRST_STATUSES: readonly Status[] = [
  { id: 'backlog', label: 'Backlog', category: 'not-started' },
  { id: 'todo', label: 'To Do', category: 'not-started' },
  { id: 'in-progress', label: 'In Progress', category: 'in-progress' },
  { id: 'in-review', label: 'In Review', category: 'in-verification' },
  { id: 'done', label: 'Done', category: 'done' },
];

/** The team's statuses, in its order. */
export function statusesOf(team: Y.Doc): readonly Status[] {
  const ranked = [...team.getMap<unknown>('workflowStatuses')].flatMap(([id, value]) => {
    if (!(value instanceof Y.Map)) return [];
    const { label, category, rank } = value.toJSON() as Record<string, unknown>;
    if (typeof label !== 'string' || typeof category !== 'string') return [];
    return [{ id, label, category, rank: typeof rank === 'number' ? rank : Infinity }];
  });
  if (ranked.length === 0) return FIRST_STATUSES;
  return ranked
    .sort((a, b) => (a.rank === b.rank ? a.id.localeCompare(b.id) : a.rank - b.rank))
    .map(({ id, label, category }) => ({ id, label, category }));
}

/** Team member id -> the accounts that are that member. */
export function accountsByMember(team: Y.Doc): Map<string, string[]> {
  const accounts = new Map<string, string[]>();
  for (const [userId, recorded] of team.getMap<unknown>('workspacePeople')) {
    // `true` is what the editor wrote before it recorded the member.
    const memberId = typeof recorded === 'string' ? recorded : recorded ? `user:${userId}` : null;
    if (memberId) accounts.set(memberId, [...(accounts.get(memberId) ?? []), userId]);
  }
  return accounts;
}

/** Whom a member is now, having perhaps been merged into another. */
export function memberNow(team: Y.Doc): (memberId: string | undefined) => string | undefined {
  const merged = team.getMap<unknown>('mergedMembers');
  return (memberId) => {
    let id = memberId;
    // No longer than there are merges, whatever the log holds.
    for (let step = 0; id !== undefined && step < merged.size; step++) {
      id = textOf(merged.get(id)) ?? id;
    }
    return id;
  };
}

/** `state` with work of a member who was merged into another as the other's. */
export function withMerged(state: WorkState, team: Y.Doc): WorkState {
  if (team.getMap<unknown>('mergedMembers').size === 0) return state;
  const now = memberNow(team);
  return {
    ...state,
    items: new Map(
      [...state.items].map(([key, item]) => [key, { ...item, assigneeId: now(item.assigneeId) }]),
    ),
  };
}

/** Tells people what a change to a workspace's work means for them. */
export async function tellAboutWork(
  context: V2Context,
  workspaceId: string,
  before: WorkState,
  after: WorkState,
  at: string,
): Promise<void> {
  if (!mayMatter(before, after)) return;
  const team = await readTeam(context, workspaceId);
  const { tell, withdraw } = noticesBetween(
    withMerged(before, team),
    withMerged(after, team),
    closedBy(team),
  );
  if (tell.length === 0 && withdraw.length === 0) return;
  const accounts = accountsByMember(team);
  for (const { memberId, itemId, kinds } of withdraw) {
    for (const userId of accounts.get(memberId) ?? []) {
      await withdrawWork(context, userId, { workspaceId, itemId, kinds });
    }
  }
  const byUser = new Map<string, WorkNotice[]>();
  for (const notice of tell) {
    for (const userId of accounts.get(notice.memberId) ?? []) {
      if (userId === context.caller.principal.userId) continue;
      byUser.set(userId, [...(byUser.get(userId) ?? []), notice]);
    }
  }
  for (const [userId, notices] of byUser) {
    await notifyWork(context, userId, workspaceId, notices, at);
  }
}
