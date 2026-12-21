/**
 * Workflow: the statuses a piece of work moves through.
 *
 * The statuses are a team setting (TeamSettings.statuses): an ordered list
 * the team names, colors, reorders, adds to and removes from - "To do, In
 * progress, In review, Testing, Done, Cancelled", or whatever a team works
 * by. Nothing about one team's workflow is built in. A team that has not
 * changed them has the usual five (DEFAULT_WORKFLOW): Backlog, To Do, In
 * Progress, In Review, Done.
 *
 * What IS built in is the category each status belongs to. The editor has
 * to know which statuses mean the work is finished, which mean it is under
 * way and which mean it was abandoned - to count velocity, to say what is
 * left, to divide a ticket's time into building and waiting - and it cannot
 * read that from a name. So every status says which of five categories it
 * is in, and the editor reasons about the category alone. No code outside
 * this file compares a status id with a literal.
 *
 * An item stores its status's id, so renaming, recoloring or reordering a
 * status never touches an item. An item with no status, or one whose status
 * no longer exists (it was removed, or the document moved to a workspace
 * with another workflow), reads as the team's first "not started" status -
 * except that the three original ids keep their meaning in any workflow: a
 * `done` item is still done in a team whose finished status is called
 * "Shipped". The stored id is left alone, so the status comes back if it is
 * added again.
 *
 * Pure: no React, no store.
 */
import type { RequirementItem } from './requirementsTypes.ts';

export type StatusCategory = 'not-started' | 'in-progress' | 'in-verification' | 'done' | 'dropped';

export interface WorkflowStatus {
  id: string;
  label: string;
  color: string;
  category: StatusCategory;
}

export type Workflow = readonly WorkflowStatus[];

/** The categories, in the order work passes through them. */
export const STATUS_CATEGORIES: readonly {
  id: StatusCategory;
  label: string;
  /** What the editor takes a status in this category to mean. */
  description: string;
}[] = [
  { id: 'not-started', label: 'Not started', description: 'Queued. Nobody is working on it yet.' },
  { id: 'in-progress', label: 'In progress', description: 'Someone is building it.' },
  {
    id: 'in-verification',
    label: 'In verification',
    description: 'Built, and waiting on someone else to check it: review, testing.',
  },
  { id: 'done', label: 'Done', description: "The team's work is finished. Counts as completed." },
  {
    id: 'dropped',
    label: 'Dropped',
    description: 'Closed without being finished: cancelled, duplicate. Counts toward nothing.',
  },
];

const CATEGORY_RANK = new Map(STATUS_CATEGORIES.map((category, index) => [category.id, index]));

export const statusCategoryLabel = (category: StatusCategory): string =>
  STATUS_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;

export function isStatusCategory(value: unknown): value is StatusCategory {
  return typeof value === 'string' && CATEGORY_RANK.has(value as StatusCategory);
}

/**
 * The statuses a team starts with. Backlog comes first, so it is where new
 * work starts (initialStatus): work is in the backlog until someone decides
 * to do it. The ids are fixed: `todo`, `in-progress` and `done` are the ones
 * every document written before workflows were configurable uses.
 */
export const DEFAULT_WORKFLOW: Workflow = [
  { id: 'backlog', label: 'Backlog', color: '#8b90a0', category: 'not-started' },
  { id: 'todo', label: 'To Do', color: '#5b7cfa', category: 'not-started' },
  { id: 'in-progress', label: 'In Progress', color: '#F2994A', category: 'in-progress' },
  { id: 'in-review', label: 'In Review', color: '#9061F9', category: 'in-verification' },
  { id: 'done', label: 'Done', color: '#0FA36B', category: 'done' },
];

/** What the built-in ids mean in a workflow that no longer has them. */
const LEGACY_CATEGORY: Readonly<Record<string, StatusCategory>> = {
  backlog: 'not-started',
  todo: 'not-started',
  'in-progress': 'in-progress',
  'in-review': 'in-verification',
  done: 'done',
};

/** The color a new status in each category starts with. */
export const STATUS_CATEGORY_COLORS: Readonly<Record<StatusCategory, string>> = {
  'not-started': '#8b90a0',
  'in-progress': '#F2994A',
  'in-verification': '#9061F9',
  done: '#0FA36B',
  dropped: '#E5484D',
};

export const MAX_STATUS_LABEL = 40;
export const MAX_STATUSES = 20;

/** The team's statuses, or the defaults when it has not changed them. */
export function workflowOf(settings: { statuses?: Workflow } | undefined): Workflow {
  const statuses = settings?.statuses;
  return statuses && isUsableWorkflow(statuses) ? statuses : DEFAULT_WORKFLOW;
}

/**
 * Whether work can be done with these statuses at all: there has to be
 * somewhere for it to start and somewhere for it to finish.
 */
export function isUsableWorkflow(workflow: Workflow): boolean {
  return (
    workflow.some((status) => status.category === 'not-started') &&
    workflow.some((status) => status.category === 'done')
  );
}

/** The status new work starts in: the first "not started" one. */
export function initialStatus(workflow: Workflow): WorkflowStatus {
  return workflow.find((status) => status.category === 'not-started') ?? workflow[0];
}

/** The status that finishes work: the first "done" one. */
export function finishedStatus(workflow: Workflow): WorkflowStatus {
  return workflow.find((status) => status.category === 'done') ?? workflow[workflow.length - 1];
}

/**
 * The status an item is in. Never undefined: an item with none, or with one
 * the workflow lacks, is in the initial status - or, for one of the original
 * ids, in the workflow's first status of the category that id meant.
 */
export function resolveStatus(workflow: Workflow, statusId: string | undefined): WorkflowStatus {
  if (statusId) {
    const exact = workflow.find((status) => status.id === statusId);
    if (exact) return exact;
    const legacy = LEGACY_CATEGORY[statusId];
    const stand = legacy && workflow.find((status) => status.category === legacy);
    if (stand) return stand;
  }
  return initialStatus(workflow);
}

export const statusCategoryOf = (workflow: Workflow, statusId: string | undefined) =>
  resolveStatus(workflow, statusId).category;

type WithStatus = Pick<RequirementItem, 'status'>;

/** The team's work on it is finished. */
export const isDone = (workflow: Workflow, item: WithStatus): boolean =>
  statusCategoryOf(workflow, item.status) === 'done';

/** Closed without being finished. */
export const isDropped = (workflow: Workflow, item: WithStatus): boolean =>
  statusCategoryOf(workflow, item.status) === 'dropped';

/** Nothing more will happen to it: done, or dropped. */
export function isClosed(workflow: Workflow, item: WithStatus): boolean {
  const category = statusCategoryOf(workflow, item.status);
  return category === 'done' || category === 'dropped';
}

/** Still to be finished: anything not closed. */
export const isOpen = (workflow: Workflow, item: WithStatus): boolean => !isClosed(workflow, item);

/** Someone has started and it is not closed: being built, or being checked. */
export function isUnderWay(workflow: Workflow, item: WithStatus): boolean {
  const category = statusCategoryOf(workflow, item.status);
  return category === 'in-progress' || category === 'in-verification';
}

export const isNotStarted = (workflow: Workflow, item: WithStatus): boolean =>
  statusCategoryOf(workflow, item.status) === 'not-started';

/**
 * Whether moving from one status to another goes backward through the
 * categories - testing back to in progress, done back to review. Allowed
 * always; counted, because a ticket that keeps coming back says something.
 * Moves within a category, and into or out of "dropped", are neither way.
 */
export function isBackwardMove(
  workflow: Workflow,
  fromId: string | undefined,
  toId: string | undefined,
): boolean {
  const from = statusCategoryOf(workflow, fromId);
  const to = statusCategoryOf(workflow, toId);
  if (from === 'dropped' || to === 'dropped') return false;
  return CATEGORY_RANK.get(to)! < CATEGORY_RANK.get(from)!;
}

/** A label as it is kept: trimmed and bounded. */
export function cleanStatusLabel(label: string): string {
  return label.trim().slice(0, MAX_STATUS_LABEL);
}

/** An id for a new status that none of `workflow` has. Built from the label
 * so two teams that add "In review" end up with the same id. */
export function newStatusId(label: string, workflow: Workflow): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'status';
  const taken = new Set(workflow.map((status) => status.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/*
 * The changes a team makes to its statuses, as the list each leaves. Shared
 * by every TeamStore that keeps the list as one value. A change that would
 * leave work with nowhere to start or nowhere to finish is not made: the
 * list comes back as it was.
 */

/** `status` added at the end, or changed where it is. */
export function withStatusSaved(workflow: Workflow, status: WorkflowStatus): WorkflowStatus[] {
  const next = workflow.some((s) => s.id === status.id)
    ? workflow.map((s) => (s.id === status.id ? status : s))
    : [...workflow, status];
  return isUsableWorkflow(next) ? next : [...workflow];
}

export function withStatusRemoved(workflow: Workflow, statusId: string): WorkflowStatus[] {
  const next = workflow.filter((s) => s.id !== statusId);
  return isUsableWorkflow(next) ? next : [...workflow];
}

/** Whether `statusId` can be removed, or moved to another category, without
 * leaving the workflow unusable. */
export function canRemoveStatus(workflow: Workflow, statusId: string): boolean {
  return isUsableWorkflow(workflow.filter((s) => s.id !== statusId));
}

/** The statuses in the order `orderedIds` gives. Ids it does not name keep
 * their relative order after the ones it does; ids it names that do not
 * exist are ignored. */
export function withStatusesReordered(
  workflow: Workflow,
  orderedIds: readonly string[],
): WorkflowStatus[] {
  const byId = new Map(workflow.map((s) => [s.id, s]));
  const out: WorkflowStatus[] = [];
  const placed = new Set<string>();
  for (const id of orderedIds) {
    const status = byId.get(id);
    if (status && !placed.has(id)) {
      out.push(status);
      placed.add(id);
    }
  }
  for (const status of workflow) if (!placed.has(status.id)) out.push(status);
  return out;
}

/** The ids of `workflow` with the one at index `from` moved to index `to`. */
export function statusOrderAfterMove(workflow: Workflow, from: number, to: number): string[] {
  const ids = workflow.map((s) => s.id);
  if (from < 0 || from >= ids.length || to < 0 || to >= ids.length || from === to) return ids;
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  return ids;
}

/**
 * Statuses read from a file or a peer: entries that are not a status
 * dropped, duplicates by id dropped, labels and count bounded. Undefined
 * when `raw` is not a list, or is one work could not be done with - both
 * read as the team not having changed the defaults.
 */
export function parseWorkflow(raw: unknown): WorkflowStatus[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkflowStatus[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, label, color, category } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    if (typeof label !== 'string' || cleanStatusLabel(label) === '') continue;
    if (!isStatusCategory(category)) continue;
    seen.add(id);
    out.push({
      id,
      label: cleanStatusLabel(label),
      color: typeof color === 'string' && color !== '' ? color : STATUS_CATEGORY_COLORS[category],
      category,
    });
    if (out.length >= MAX_STATUSES) break;
  }
  return isUsableWorkflow(out) ? out : undefined;
}

/** Whether two lists are the same statuses in the same order. */
export function sameWorkflow(a: Workflow, b: Workflow): boolean {
  return (
    a.length === b.length &&
    a.every(
      (s, i) =>
        s.id === b[i].id &&
        s.label === b[i].label &&
        s.color === b[i].color &&
        s.category === b[i].category,
    )
  );
}
