import { DEFAULT_WORKFLOW, isClosed, resolveStatus, type Workflow } from './workflow';
import type { ItemChampions } from './champions';
import { isObjectiveItem } from './objectives';
import type { RequirementItem, RequirementsDocument, RequirementStatus } from './requirementsTypes';
import { isItemWorkable } from './requirementsRegistry';
import { hasTag } from './requirementTags';
import { isEpicItem } from './requirementsHierarchy';
import { isVerifiable, isVerified, parseAcceptanceCriteria } from './verification';
import { MERGE_REQUEST_NEEDS, type MergeRequestNeed } from '../timeline/boardMergeRequests';
import { hasWorkPriority, resolveWorkPriority, type WorkPriorityLevel } from './workPriority';

/**
 * Narrowing the Requirements view by status, priority, assignee, sprint, tag
 * and, with GitLab, what a ticket's merge requests need.
 *
 * Within one dimension the chosen values are alternatives (status is To do
 * OR In progress); across dimensions they all have to hold (that status
 * AND assigned to Ana). An empty or missing list means "don't filter on
 * this". Each dimension has a "none" value - unassigned, backlog, untagged
 * - because "what hasn't been planned yet" is usually the question.
 *
 * Status, assignee and sprint are only things a WORKABLE item has (see
 * RequirementItemType.isWorkable), so filtering on any of them leaves
 * descriptive items (requirements, goals) out - a goal isn't "unassigned
 * work", it just isn't work. Priority is the same, except that epics have
 * one too (see hasWorkPriority).
 *
 * Champion is different again: it keeps a feature whole. An item matches
 * when the chosen person champions it - the epic they are set on, and
 * everything beneath it of any kind (see champions.ts).
 */
export const UNASSIGNED_FILTER_VALUE = '__unassigned__';
export const BACKLOG_FILTER_VALUE = '__backlog__';
export const UNTAGGED_FILTER_VALUE = '__untagged__';
export const NO_PRIORITY_FILTER_VALUE = '__no-priority__';

/**
 * Something an item is missing. Unlike the other dimensions these aren't
 * values an item has, so they get their own list.
 *
 * - `not-on-diagram`: a descriptive item (a requirement, a goal, a
 *   constraint) that no component on the diagram is linked to. Work items
 *   and epics are left out - see isExpectedOnDiagram.
 * - `no-description`: an item of any kind whose body is empty, except work
 *   that is closed: nobody goes back to describe it.
 * - `no-acceptance-criteria`: a verifiable item (a requirement, a
 *   constraint - see verification.ts) whose description has no task-list
 *   lines, so nothing says what "done" means for it.
 * - `not-verified`: a verifiable item that isn't marked verified, whether
 *   it was never checked or is failing.
 * - `unresolved-comments`: an item of any kind with something said about it
 *   that is waiting to be resolved - a comment thread that needs resolution,
 *   or open feedback from a demo (see comments.ts).
 */
export type RequirementGap =
  | 'not-on-diagram'
  | 'no-description'
  | 'no-acceptance-criteria'
  | 'not-verified'
  | 'unresolved-comments';

export const GAP_VALUES: readonly RequirementGap[] = [
  'not-on-diagram',
  'no-description',
  'no-acceptance-criteria',
  'not-verified',
  'unresolved-comments',
];

export interface RequirementsFilter {
  statuses?: RequirementStatus[];
  /** Ids of the team's priority levels, or NO_PRIORITY_FILTER_VALUE. */
  priorityIds?: string[];
  /** TeamMember ids, or UNASSIGNED_FILTER_VALUE. */
  assigneeIds?: string[];
  /** Sprint ids, or BACKLOG_FILTER_VALUE for items in no (existing) sprint. */
  sprintIds?: string[];
  /** Tags (matched ignoring case), or UNTAGGED_FILTER_VALUE. */
  tags?: string[];
  /** TeamMember ids: items in a feature one of them champions. */
  championIds?: string[];
  /** What is to be done about an open ticket's merge requests. Only where
   * GitLab says (see mergeRequestNeedOf). */
  mergeRequests?: MergeRequestNeed[];
  /** Tracked services: the security tickets for them (domain/security). */
  serviceIds?: string[];
  /** Show only items with one of these gaps. */
  gaps?: RequirementGap[];
}

export const EMPTY_REQUIREMENTS_FILTER: RequirementsFilter = {};

export type RequirementsFilterKey = keyof RequirementsFilter;

export function isFilterActive(filter: RequirementsFilter): boolean {
  return (
    (filter.statuses?.length ?? 0) > 0 ||
    (filter.priorityIds?.length ?? 0) > 0 ||
    (filter.assigneeIds?.length ?? 0) > 0 ||
    (filter.sprintIds?.length ?? 0) > 0 ||
    (filter.tags?.length ?? 0) > 0 ||
    (filter.championIds?.length ?? 0) > 0 ||
    (filter.mergeRequests?.length ?? 0) > 0 ||
    (filter.serviceIds?.length ?? 0) > 0 ||
    (filter.gaps?.length ?? 0) > 0
  );
}

export function activeFilterCount(filter: RequirementsFilter): number {
  return (
    (filter.statuses?.length ?? 0) +
    (filter.priorityIds?.length ?? 0) +
    (filter.assigneeIds?.length ?? 0) +
    (filter.sprintIds?.length ?? 0) +
    (filter.tags?.length ?? 0) +
    (filter.championIds?.length ?? 0) +
    (filter.mergeRequests?.length ?? 0) +
    (filter.serviceIds?.length ?? 0) +
    (filter.gaps?.length ?? 0)
  );
}

/** What the view needs to know beyond the item itself, worked out once
 * per filtering pass rather than per item. */
export interface FilterContext {
  doc: RequirementsDocument;
  /** Every sprint id that currently exists - an item pointing at a
   * deleted sprint counts as backlog, matching how SprintPicker shows it. */
  existingSprintIds: ReadonlySet<string>;
  /** Every team member id that currently exists - same reasoning. */
  existingMemberIds?: ReadonlySet<string>;
  /** Every item id some component on the diagram is linked to. Left out,
   * nothing counts as linked. */
  linkedItemIds?: ReadonlySet<string>;
  /** The team's priority levels. An item at a level that is not among them
   * counts as having no priority, as its picker shows it. Left out, every
   * item counts as having none. */
  priorityLevels?: readonly WorkPriorityLevel[];
  /** The team's statuses. An item in one that is not among them counts as
   * being in the one its picker shows. Left out, the built-in three. */
  workflow?: Workflow;
  /** Every item id with something said about it that is waiting to be
   * resolved. Left out, no item counts as having any. */
  openCommentItemIds?: ReadonlySet<string>;
  /** Who champions each item that has a champion (resolveChampions). Left
   * out, nobody champions anything. */
  championsByItemId?: ReadonlyMap<string, ItemChampions>;
  /** What an open ticket's merge requests need. Null for anything else. Left
   * out, no item needs anything. */
  mergeRequestNeedOf?: (item: RequirementItem) => MergeRequestNeed | null;
}

/**
 * Whether `item` is something a component should be linked to. A ticket is
 * work, an epic is a container for work and an objective is what a PI
 * sets out to deliver; none of them describes the system, so counting them
 * as missing from the diagram would bury the real gaps.
 */
export function isExpectedOnDiagram(doc: RequirementsDocument, item: RequirementItem): boolean {
  return !isItemWorkable(doc, item) && !isEpicItem(doc, item) && !isObjectiveItem(doc, item);
}

/** Whether `item` has `gap` - see RequirementGap. */
export function itemHasGap(
  item: RequirementItem,
  gap: RequirementGap,
  context: Pick<FilterContext, 'doc' | 'linkedItemIds' | 'openCommentItemIds' | 'workflow'>,
): boolean {
  if (gap === 'unresolved-comments') return context.openCommentItemIds?.has(item.id) ?? false;
  if (gap === 'no-description') {
    return (
      item.body.trim().length === 0 &&
      !(isItemWorkable(context.doc, item) && isClosed(context.workflow ?? DEFAULT_WORKFLOW, item))
    );
  }
  if (gap === 'no-acceptance-criteria') {
    return isVerifiable(context.doc, item) && parseAcceptanceCriteria(item.body).total === 0;
  }
  if (gap === 'not-verified') return isVerifiable(context.doc, item) && !isVerified(item);
  if (!isExpectedOnDiagram(context.doc, item)) return false;
  return !context.linkedItemIds?.has(item.id);
}

export function itemMatchesFilter(
  item: RequirementItem,
  filter: RequirementsFilter,
  context: FilterContext,
): boolean {
  const statuses = filter.statuses ?? [];
  const assignees = filter.assigneeIds ?? [];
  const sprints = filter.sprintIds ?? [];
  const tags = filter.tags ?? [];

  if (statuses.length > 0 || assignees.length > 0 || sprints.length > 0) {
    if (!isItemWorkable(context.doc, item)) return false;
  }

  const priorities = filter.priorityIds ?? [];
  if (priorities.length > 0) {
    if (!hasWorkPriority(context.doc, item)) return false;
    const level = resolveWorkPriority(item, context.priorityLevels ?? []);
    if (!priorities.includes(level ? level.id : NO_PRIORITY_FILTER_VALUE)) return false;
  }

  if (statuses.length > 0) {
    // The status its picker shows: one with none stored, or with one the
    // team no longer has, reads as not started everywhere.
    const status = resolveStatus(context.workflow ?? DEFAULT_WORKFLOW, item.status).id;
    if (!statuses.includes(status)) return false;
  }

  if (assignees.length > 0) {
    const assigned =
      item.assigneeId &&
      (!context.existingMemberIds || context.existingMemberIds.has(item.assigneeId))
        ? item.assigneeId
        : undefined;
    const ok = assigned
      ? assignees.includes(assigned)
      : assignees.includes(UNASSIGNED_FILTER_VALUE);
    if (!ok) return false;
  }

  if (sprints.length > 0) {
    const sprint =
      item.sprintId && context.existingSprintIds.has(item.sprintId) ? item.sprintId : undefined;
    const ok = sprint ? sprints.includes(sprint) : sprints.includes(BACKLOG_FILTER_VALUE);
    if (!ok) return false;
  }

  if (tags.length > 0) {
    const untagged = (item.tags ?? []).length === 0;
    const ok = tags.some((t) => (t === UNTAGGED_FILTER_VALUE ? untagged : hasTag(item, t)));
    if (!ok) return false;
  }

  const champions = filter.championIds ?? [];
  if (champions.length > 0) {
    const mine = context.championsByItemId?.get(item.id)?.championIds ?? [];
    if (!champions.some((id) => mine.includes(id))) return false;
  }

  const needs = filter.mergeRequests ?? [];
  if (needs.length > 0) {
    const need = context.mergeRequestNeedOf?.(item);
    if (!need || !needs.includes(need)) return false;
  }

  const services = filter.serviceIds ?? [];
  if (services.length > 0 && !services.includes(item.securityServiceId ?? '')) return false;

  const gaps = filter.gaps ?? [];
  if (gaps.length > 0 && !gaps.some((gap) => itemHasGap(item, gap, context))) return false;

  return true;
}

/** `filter` with `value` toggled in or out of dimension `key`. Returns a
 * new object; a dimension left empty is removed. */
export function toggleFilterValue(
  filter: RequirementsFilter,
  key: RequirementsFilterKey,
  value: string,
): RequirementsFilter {
  const current = (filter[key] ?? []) as string[];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  const result: RequirementsFilter = { ...filter };
  if (next.length > 0) (result as Record<string, string[]>)[key] = next;
  else delete result[key];
  return result;
}

export function clearFilterKey(
  filter: RequirementsFilter,
  key: RequirementsFilterKey,
): RequirementsFilter {
  const result = { ...filter };
  delete result[key];
  return result;
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const strings = value.filter((v): v is string => typeof v === 'string');
  return strings.length > 0 ? strings : undefined;
}

/** A filter read back from storage: unknown fields and values dropped. */
export function normalizeFilter(value: unknown): RequirementsFilter {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const filter: RequirementsFilter = {};
  // Any id: which statuses exist is the team's to say, and one that no
  // longer does simply matches nothing.
  const statuses = stringArray(raw.statuses);
  if (statuses && statuses.length > 0) filter.statuses = statuses;
  const priorityIds = stringArray(raw.priorityIds);
  if (priorityIds) filter.priorityIds = priorityIds;
  const assigneeIds = stringArray(raw.assigneeIds);
  if (assigneeIds) filter.assigneeIds = assigneeIds;
  const sprintIds = stringArray(raw.sprintIds);
  if (sprintIds) filter.sprintIds = sprintIds;
  const tags = stringArray(raw.tags);
  if (tags) filter.tags = tags;
  const championIds = stringArray(raw.championIds);
  if (championIds) filter.championIds = championIds;
  const mergeRequests = stringArray(raw.mergeRequests)?.filter((need): need is MergeRequestNeed =>
    MERGE_REQUEST_NEEDS.includes(need as MergeRequestNeed),
  );
  if (mergeRequests && mergeRequests.length > 0) filter.mergeRequests = mergeRequests;
  const serviceIds = stringArray(raw.serviceIds);
  if (serviceIds) filter.serviceIds = serviceIds;
  const gaps = stringArray(raw.gaps)?.filter((g): g is RequirementGap =>
    GAP_VALUES.includes(g as RequirementGap),
  );
  if (gaps && gaps.length > 0) filter.gaps = gaps;
  return filter;
}
