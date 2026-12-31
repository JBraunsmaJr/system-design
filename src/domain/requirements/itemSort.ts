/**
 * The order of items within a group, by any column of the table.
 *
 * An item with nothing in that column comes last whichever way it is sorted:
 * someone sorting by points wants the big or the small ones, not the ones
 * nobody has estimated. Items that are equal keep the document's own order.
 *
 * Pure: no React, no store.
 */
import type { LinkedNodeRef } from '../canvas/subDiagramTree';
import type { MergeRequestNeed } from '../timeline/boardMergeRequests';
import { MERGE_REQUEST_NEEDS } from '../timeline/boardMergeRequests';
import type { ProgramIncrement } from '../timeline/programIncrements';
import type { TeamDocument } from '../timeline/teamTypes';
import { DECISION_STATUSES, isDecisionItem } from './decisionRecords';
import { LIFECYCLES } from './requirementAttributes';
import { isExpectedOnDiagram } from './requirementsFilter';
import { isItemWorkable } from './requirementsRegistry';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes';
import { isVerifiable, summarizeVerification } from './verification';
import { resolveStatus, type Workflow } from './workflow';
import { hasWorkPriority, type WorkPriorityLevel, workPriorityRank } from './workPriority';

/** `manual` is the document's own order. */
export const SORT_KEYS = [
  'manual',
  'priority',
  'status',
  'sprint',
  'assignee',
  'points',
  'merge-requests',
  'id',
  'title',
  'type',
  'diagram',
  'verification',
] as const;
export type RequirementsSortBy = (typeof SORT_KEYS)[number];

export interface SortContext {
  doc: RequirementsDocument;
  workflow: Workflow;
  priorityLevels: readonly WorkPriorityLevel[];
  programIncrements: readonly ProgramIncrement[];
  team?: TeamDocument;
  linkedNodesByItemId?: ReadonlyMap<string, readonly LinkedNodeRef[]>;
  mergeRequestNeedOf?: (item: RequirementItem) => MergeRequestNeed | null;
}

type SortValue = number | string | undefined;

/** Its place in a list, or nothing where it is not in it. */
const placeIn = <T>(list: readonly T[], value: T): number | undefined => {
  const index = list.indexOf(value);
  return index === -1 ? undefined : index;
};

/** What is most in need of a look first. */
const VERIFICATION_ORDER = ['failing', 'warning', 'neutral', 'ok'] as const;

function valueOf(
  by: RequirementsSortBy,
  context: SortContext,
): (item: RequirementItem) => SortValue {
  const { doc, workflow, priorityLevels } = context;
  switch (by) {
    case 'manual':
      return () => undefined;
    case 'id':
      return (item) => item.id;
    case 'title':
      return (item) => item.title.trim() || undefined;
    case 'type': {
      const labels = new Map(doc.itemTypes.map((type) => [type.id, type.label]));
      return (item) => labels.get(item.typeId);
    }
    case 'priority':
      return (item) => {
        if (!hasWorkPriority(doc, item)) return undefined;
        const rank = workPriorityRank(item, priorityLevels);
        return rank < priorityLevels.length ? rank : undefined;
      };
    case 'status': {
      const places = new Map(workflow.map((status, index) => [status.id, index]));
      const lifecycles = LIFECYCLES.map(({ id }) => id);
      const decisions = DECISION_STATUSES.map(({ id }) => id);
      return (item) => {
        if (isItemWorkable(doc, item)) return places.get(resolveStatus(workflow, item.status).id);
        if (isDecisionItem(item)) return placeIn(decisions, item.decisionStatus ?? decisions[0]);
        if (isVerifiable(doc, item)) return placeIn(lifecycles, item.lifecycle ?? lifecycles[0]);
        return undefined;
      };
    }
    case 'sprint': {
      const sprints = context.programIncrements.flatMap((pi) => pi.sprints.map(({ id }) => id));
      const places = new Map(sprints.map((id, index) => [id, index]));
      return (item) => (item.sprintId ? places.get(item.sprintId) : undefined);
    }
    case 'assignee': {
      const names = new Map((context.team?.members ?? []).map(({ id, name }) => [id, name]));
      return (item) => (item.assigneeId ? names.get(item.assigneeId) : undefined);
    }
    case 'points':
      return (item) => item.points;
    case 'merge-requests':
      return (item) => {
        const need = context.mergeRequestNeedOf?.(item);
        return need && need !== 'none' ? placeIn(MERGE_REQUEST_NEEDS, need) : undefined;
      };
    case 'diagram':
      // The ones missing from it are what someone sorts by this to find.
      return (item) =>
        isExpectedOnDiagram(doc, item)
          ? (context.linkedNodesByItemId?.get(item.id)?.length ?? 0)
          : undefined;
    case 'verification':
      return (item) =>
        isVerifiable(doc, item)
          ? placeIn(VERIFICATION_ORDER, summarizeVerification(item).tone)
          : undefined;
  }
}

const compare = (a: number | string, b: number | string): number =>
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : // AR-9 before AR-10.
      String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

/** `items` in that order. */
export function sortItemsBy(
  items: readonly RequirementItem[],
  by: RequirementsSortBy,
  isDescending: boolean,
  context: SortContext,
): RequirementItem[] {
  if (by === 'manual') return [...items];
  const read = valueOf(by, context);
  const values = new Map(items.map((item) => [item, read(item)]));
  return [...items].sort((one, other) => {
    const a = values.get(one);
    const b = values.get(other);
    if (a === undefined || b === undefined)
      return Number(a === undefined) - Number(b === undefined);
    return isDescending ? compare(b, a) : compare(a, b);
  });
}

export interface Sort {
  by: RequirementsSortBy;
  isDescending: boolean;
}

/** What choosing a column's heading does: that column, then the other way
 * around, then the document's own order again. */
export function nextSort(now: Sort, by: RequirementsSortBy): Sort {
  if (now.by !== by) return { by, isDescending: false };
  return now.isDescending ? { by: 'manual', isDescending: false } : { by, isDescending: true };
}
