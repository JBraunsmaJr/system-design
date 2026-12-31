/**
 * What a merge request means for a ticket: which tickets its title names,
 * and the status its state puts them in.
 *
 * Pure: nothing here reads or writes.
 */
import type { MergeRequestAnswer, MergeRequestStatus } from '../gitlab.ts';

/** How GitLab marks a draft, before the title as it was written. */
const DRAFT = /^\s*(?:\[(?:draft|wip)\]|\(draft\)|(?:draft|wip)\s*:)\s*/i;
/** `#AR-12`, `AR-12` or `[AR-12]`, and what may stand before another. */
const ID = /^\s*[[(]?#?([A-Za-z][A-Za-z0-9]{1,9}-\d+)(?![\w-])[\])]?[\s,&+]*/;

/**
 * The ticket ids a title begins with, in upper case: `#AR-12 | Retry` names
 * AR-12, and `AR-12, AR-13: Retry` both. One further on is only mentioned,
 * as in "Undo what AR-12 did", and does not count.
 */
export function idsInTitle(title: string): string[] {
  let rest = title;
  while (DRAFT.test(rest)) rest = rest.replace(DRAFT, '');
  const ids = new Set<string>();
  for (let found = ID.exec(rest); found; found = ID.exec(rest)) {
    ids.add(found[1].toUpperCase());
    rest = rest.slice(found[0].length);
  }
  return [...ids];
}

/** How far a ticket's merge requests have come, the first the least. */
export const STAGES = ['draft', 'review', 'merged'] as const;
export type Stage = (typeof STAGES)[number];

export interface StageOf {
  /** Null when none of them says anything: all were closed unmerged. */
  stage: Stage | null;
  /** The merge request that decides it. */
  url: string | null;
}

/**
 * Where a ticket's merge requests put it: where the one that is furthest
 * behind is. A draft is being worked on, one that is no draft is in review,
 * and only when nothing is open is it merged. One closed without merging
 * counts for nothing. Undefined when that cannot be told, because something
 * is not known about one of them.
 */
export function stageOf(
  requests: readonly { url: string; answer: MergeRequestAnswer | undefined }[],
): StageOf | undefined {
  const known = requests.flatMap(({ url, answer }) =>
    answer?.status ? [{ url, status: answer.status }] : [],
  );
  const draft = known.find(({ status }) => status.state === 'opened' && status.draft);
  if (draft) return { stage: 'draft', url: draft.url };
  // One that is not known could be a draft, or still open.
  if (known.length < requests.length) return undefined;
  const open = known.find(({ status }) => status.state === 'opened');
  if (open) return { stage: 'review', url: open.url };
  const merged = known.findLast(({ status }) => status.state === 'merged');
  return { stage: merged ? 'merged' : null, url: merged?.url ?? null };
}

/** What GitLab can need whoever has a ticket for. */
export const NEEDS = ['pipeline-failed', 'changes-requested', 'ready-to-merge'] as const;
export type Need = (typeof NEEDS)[number];

type KnownAnswer = Pick<MergeRequestAnswer, 'status'> | undefined;

/** Nothing is in its way, as the editor has it (isReadyToMerge). Undefined
 * while GitLab has not worked out whether it can be merged. */
function isReady(status: MergeRequestStatus): boolean | undefined {
  const waits =
    status.draft ||
    status.conflicts ||
    status.pipeline === 'failed' ||
    status.pipeline === 'running' ||
    status.changesRequestedBy.length > 0 ||
    status.unresolvedThreads > 0 ||
    (status.approvalsLeft ?? 0) > 0;
  if (waits) return false;
  return status.mergeable || undefined;
}

/** Whether a ticket's merge requests need something. Undefined when that
 * cannot be told yet. */
function hasNeed(need: Need, open: readonly MergeRequestStatus[]): boolean | undefined {
  if (need === 'pipeline-failed') return open.some((status) => status.pipeline === 'failed');
  if (need === 'changes-requested') {
    return open.some((status) => status.changesRequestedBy.length > 0);
  }
  if (open.length === 0) return false;
  const ready = open.map(isReady);
  if (ready.includes(false)) return false;
  return ready.includes(undefined) ? undefined : true;
}

export interface NeedChanges {
  /** What is news to whoever has the ticket. */
  tell: { need: Need; by?: string }[];
  /** What no longer holds. */
  over: Need[];
  /** What holds now. */
  holds: Need[];
}

/**
 * What became of a ticket's needs between two answers from GitLab. `held` is
 * what already held. A merge request nothing was known of before is no news:
 * someone has only just linked it, or connected the workspace.
 */
export function needChanges(
  requests: readonly { before: KnownAnswer; now: KnownAnswer }[],
  held: readonly Need[],
): NeedChanges {
  const openOf = (which: 'before' | 'now') =>
    requests.flatMap((request) => {
      const status = request[which]?.status;
      return status?.state === 'opened' ? [status] : [];
    });
  const open = openOf('now');
  const wasOpen = openOf('before');
  const isKnown = requests.every(({ before, now }) => before?.status || !now?.status);
  const changes: NeedChanges = { tell: [], over: [], holds: [] };
  for (const need of NEEDS) {
    const wasHeld = held.includes(need);
    const holds = hasNeed(need, open) ?? wasHeld;
    if (!holds) {
      if (wasHeld) changes.over.push(need);
      continue;
    }
    changes.holds.push(need);
    if (!isKnown) continue;
    if (need === 'changes-requested') {
      // Someone else asking for changes is news again.
      const before = new Set(wasOpen.flatMap((status) => status.changesRequestedBy));
      const by = new Set(
        open.flatMap((status) => status.changesRequestedBy).filter((name) => !before.has(name)),
      );
      if (by.size > 0) changes.tell.push({ need, by: [...by].join(' and ') });
    } else if (!wasHeld && hasNeed(need, wasOpen) !== true) changes.tell.push({ need });
  }
  return changes;
}

export interface Status {
  id: string;
  label: string;
  category: string;
}

const CATEGORY_OF: Record<Stage, string> = {
  draft: 'in-progress',
  review: 'in-verification',
  merged: 'done',
};

/** In place of a status: the ticket is left where it is. */
export const NO_STATUS = '';

/**
 * The status a stage moves a ticket to: the one the owner chose, or the
 * first the team has of the kind it stands for. Null for none.
 */
export function statusFor(
  stage: Stage,
  chosen: Partial<Record<Stage, string>>,
  workflow: readonly Status[],
): string | null {
  const wanted = chosen[stage];
  if (wanted === NO_STATUS) return null;
  if (wanted !== undefined && workflow.some((status) => status.id === wanted)) return wanted;
  return workflow.find((status) => status.category === CATEGORY_OF[stage])?.id ?? null;
}
