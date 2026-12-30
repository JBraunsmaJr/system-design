/**
 * What a merge request means for a ticket: which tickets its title names,
 * and the status its state puts them in.
 *
 * Pure: nothing here reads or writes.
 */
import type { MergeRequestAnswer } from '../gitlab.ts';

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
