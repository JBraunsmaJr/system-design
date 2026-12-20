import { isEpicItem } from './requirementsHierarchy.ts';
import { DEFAULT_WORKFLOW, resolveStatus, type Workflow } from './workflow';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes';
import { isItemWorkable } from './requirementsRegistry';
import { withTagAdded, withTagRemoved } from './requirementTags';
import { hasWorkPriority, priorityIdOf, priorityPatch } from './workPriority';

/**
 * Bulk edits in the Requirements view, as the patches they make - see
 * RequirementsStore.updateItems, which applies a whole list as one undo
 * step.
 */
export type BulkItemUpdate = { id: string; patch: Partial<RequirementItem> };

/**
 * The patches a bulk change makes. Pure, so what each action does to a
 * mixed selection is easy to check: status, sprint and assignee only apply
 * to WORKABLE items (the same ones whose cards show those pickers); a
 * priority applies to those, to epics and to requirements; a category and tags apply to
 * everything. Items the change wouldn't alter
 * are left out, so the edit touches only what it changes.
 */
export const bulkPatches = {
  status(
    doc: RequirementsDocument,
    items: RequirementItem[],
    status: RequirementItem['status'],
    workflow: Workflow = DEFAULT_WORKFLOW,
  ): BulkItemUpdate[] {
    return items
      .filter((i) => isItemWorkable(doc, i) && resolveStatus(workflow, i.status).id !== status)
      .map((i) => ({ id: i.id, patch: { status } }));
  },
  sprint(
    doc: RequirementsDocument,
    items: RequirementItem[],
    sprintId: string | undefined,
  ): BulkItemUpdate[] {
    return items
      .filter((i) => isItemWorkable(doc, i) && i.sprintId !== sprintId)
      .map((i) => ({ id: i.id, patch: { sprintId } }));
  },
  priority(
    doc: RequirementsDocument,
    items: RequirementItem[],
    workPriorityId: string | undefined,
  ): BulkItemUpdate[] {
    return items
      .filter((i) => hasWorkPriority(doc, i) && priorityIdOf(i) !== workPriorityId)
      .map((i) => ({ id: i.id, patch: priorityPatch(workPriorityId) }));
  },
  /** The release work ships in, or an epic targets: a release's id, `none`
   * for no release, or undefined for not chosen. */
  release(
    doc: RequirementsDocument,
    items: RequirementItem[],
    releaseId: string | undefined,
  ): BulkItemUpdate[] {
    return items
      .filter((i) => (isItemWorkable(doc, i) || isEpicItem(doc, i)) && i.releaseId !== releaseId)
      .map((i) => ({ id: i.id, patch: { releaseId } }));
  },
  assignee(
    doc: RequirementsDocument,
    items: RequirementItem[],
    assigneeId: string | undefined,
  ): BulkItemUpdate[] {
    return items
      .filter((i) => isItemWorkable(doc, i) && i.assigneeId !== assigneeId)
      .map((i) => ({ id: i.id, patch: { assigneeId } }));
  },
  category(items: RequirementItem[], categoryId: string | undefined): BulkItemUpdate[] {
    return items
      .filter((i) => i.categoryId !== categoryId)
      .map((i) => ({ id: i.id, patch: { categoryId } }));
  },
  addTag(items: RequirementItem[], tag: string): BulkItemUpdate[] {
    return items.flatMap((i) => {
      const tags = withTagAdded(i.tags, tag);
      return (tags?.length ?? 0) === (i.tags?.length ?? 0) ? [] : [{ id: i.id, patch: { tags } }];
    });
  },
  removeTag(items: RequirementItem[], tag: string): BulkItemUpdate[] {
    return items.flatMap((i) => {
      const tags = withTagRemoved(i.tags, tag);
      return (tags?.length ?? 0) === (i.tags?.length ?? 0) ? [] : [{ id: i.id, patch: { tags } }];
    });
  },
};
