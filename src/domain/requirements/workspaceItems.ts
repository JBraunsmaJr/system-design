/**
 * Work that belongs to a workspace, as a document sees it.
 *
 * A ticket, an epic or an objective can belong to the workspace rather than to one
 * document (docs/workspace-ticketing.md). A document that uses one keeps a
 * small copy of it among its own items, marked with `workspace`: its id,
 * its type and a few fields (COPIED_FIELDS), as they were when the copy was
 * taken. The copy is what makes a link from a document item to a
 * workspace item an ordinary link inside the document, and it is what the
 * document shows - read-only, and said to be possibly out of date - when
 * the store cannot be reached. While it can, the workspace's own item is
 * laid over the copy (workspaceItemsStore.ts) and edits go to the workspace.
 *
 * Promotion is how an item gets there: it is given an id from the
 * workspace's own sequence, written to the workspace, and replaced in the
 * document by its copy under the new id, with everything that referred to
 * the old id rewritten. It is one way.
 *
 * Pure: no React, no store.
 */
import {
  ITEM_MARKDOWN_FIELDS,
  updateItemReferencesInItems,
  updateItemReferencesInRelationships,
  updateItemReferencesInText,
} from './requirementsRegistry.ts';
import { isObjectiveType } from './objectives.ts';
import { buildHierarchyIndex, isEpicType } from './requirementsHierarchy.ts';
import type {
  RequirementItem,
  RequirementItemType,
  RequirementRelationship,
  RequirementsDocument,
} from './requirementsTypes.ts';

/** On an item in a document: it is a copy of a workspace item. */
export interface WorkspaceCopy {
  /** When the copy was last brought up to date, as an ISO instant. */
  takenAt: string;
  /**
   * Set only on what a view is given, never stored: whether the workspace's
   * own item is what is showing. False means this is the copy.
   */
  live?: boolean;
  /**
   * Set only on what a view is given, never stored: the workspace no
   * longer has the item. What shows is the last the document knew of it.
   */
  removed?: boolean;
}

export const isWorkspaceItem = (item: Pick<RequirementItem, 'workspace'>): boolean =>
  item.workspace !== undefined;

/** Showing the copy, not the workspace's own item: it cannot be changed. */
export const isStaleWorkspaceItem = (item: Pick<RequirementItem, 'workspace'>): boolean =>
  item.workspace !== undefined && item.workspace.live !== true;

export function parseWorkspaceCopy(raw: unknown): WorkspaceCopy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { takenAt } = raw as Record<string, unknown>;
  return typeof takenAt === 'string' && !Number.isNaN(Date.parse(takenAt))
    ? { takenAt }
    : undefined;
}

export function parseFormerIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = [...new Set(raw.filter((id): id is string => typeof id === 'string' && id !== ''))];
  return ids.length > 0 ? ids.slice(0, 20) : undefined;
}

/** What a copy keeps of an item. */
export const COPIED_FIELDS = [
  'title',
  'status',
  'points',
  'sprintId',
  'assigneeId',
  'releaseId',
  'foundInReleaseId',
  // An objective is nothing without its increment and its value.
  'objectivePiId',
  'objectiveCommitment',
  'businessValue',
  'realizedBusinessValue',
] as const;

/** The copy of `item`, as of `takenAt`, under a type the document has. */
export function workspaceCopyOf(
  item: RequirementItem,
  typeId: string,
  takenAt: string,
): RequirementItem {
  const copy: RequirementItem = {
    id: item.id,
    typeId,
    title: item.title,
    body: '',
    workspace: { takenAt },
  };
  for (const field of COPIED_FIELDS) {
    if (item[field] !== undefined)
      (copy as unknown as Record<string, unknown>)[field] = item[field];
  }
  // So the id people remember finds it without the workspace too.
  if (item.formerIds && item.formerIds.length > 0) copy.formerIds = [...item.formerIds];
  return copy;
}

/**
 * What a copy should be changed to so that it says what `live` says, or
 * null when it already does. `takenAt` moves on only with a change, so a
 * copy that is right is not rewritten by everyone who opens the document.
 */
export function copyRefresh(
  copy: RequirementItem,
  live: RequirementItem,
  takenAt: string,
): Partial<RequirementItem> | null {
  const patch: Record<string, unknown> = {};
  for (const field of COPIED_FIELDS) {
    if (copy[field] !== live[field]) patch[field] = live[field];
  }
  if (Object.keys(patch).length === 0) return null;
  return { ...patch, workspace: { takenAt } };
}

export interface Promotion {
  from: string;
  to: string;
}

/**
 * A document after some of its items were promoted: each is now the copy
 * of its workspace item, under its new id, and everything that named the
 * old id - links, and "#ID" in any item's text - names the new one. Links
 * that moved to the workspace with the items (`movedRelationshipIds`) are
 * gone from the document.
 */
export function withItemsPromoted(
  doc: RequirementsDocument,
  promotions: readonly Promotion[],
  takenAt: string,
  movedRelationshipIds: readonly string[] = [],
): RequirementsDocument {
  const moved = new Set(movedRelationshipIds);
  const newIdOf = new Map(promotions.map((p) => [p.from, p.to]));
  let items = doc.items.map((item) => {
    const to = newIdOf.get(item.id);
    if (!to) return item;
    const formerIds = [...(item.formerIds ?? []), item.id];
    return workspaceCopyOf({ ...item, id: to, formerIds }, item.typeId, takenAt);
  });
  let relationships = doc.relationships.filter((r) => !moved.has(r.id));
  for (const { from, to } of promotions) {
    items = updateItemReferencesInItems(items, from, to);
    relationships = updateItemReferencesInRelationships(relationships, from, to);
  }
  return { ...doc, items, relationships };
}

/** `text` with every promoted id replaced by its new one. */
export function withPromotedReferences(text: string, promotions: readonly Promotion[]): string {
  let out = text;
  for (const { from, to } of promotions) out = updateItemReferencesInText(out, from, to);
  return out;
}

/** `item`'s text fields with every promoted id replaced by its new one. */
export function withPromotedText<T extends RequirementItem>(
  item: T,
  promotions: readonly Promotion[],
): T {
  let next = item;
  for (const field of ITEM_MARKDOWN_FIELDS) {
    const text = item[field];
    if (!text) continue;
    const updated = withPromotedReferences(text, promotions);
    if (updated !== text) next = { ...next, [field]: updated };
  }
  return next;
}

/**
 * Whether items of a type can belong to a workspace: work, epics, and the
 * objectives they deliver, since the program increments an objective is for
 * are the workspace's. Requirements, decisions, risks and the rest stay in
 * documents.
 */
export function canBelongToWorkspace(
  type: Pick<RequirementItemType, 'id' | 'label' | 'prefix' | 'isWorkable'>,
): boolean {
  return type.isWorkable || isEpicType(type) || isObjectiveType(type);
}

/** Whether an item can be promoted. */
export function canPromote(
  item: RequirementItem,
  type: Pick<RequirementItemType, 'id' | 'label' | 'prefix' | 'isWorkable'> | undefined,
): boolean {
  return type !== undefined && !isWorkspaceItem(item) && canBelongToWorkspace(type);
}

/** Links whose two ends are both among `ids`. */
export function relationshipsAmong(
  relationships: readonly RequirementRelationship[],
  ids: ReadonlySet<string>,
): RequirementRelationship[] {
  return relationships.filter((r) => ids.has(r.fromItemId) && ids.has(r.toItemId));
}

/** Everything under `ids` in the hierarchy, at any depth, nearest first. */
function descendants(
  doc: Pick<RequirementsDocument, 'items' | 'relationships'>,
  ids: readonly string[],
): string[] {
  const { childrenByParentId } = buildHierarchyIndex(doc);
  const seen = new Set(ids);
  const found: string[] = [];
  const queue = [...ids];
  while (queue.length > 0) {
    for (const child of childrenByParentId.get(queue.shift()!) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

/**
 * The items under `ids` that could be promoted with them and are not among
 * them: what promoting an epic offers to take along.
 */
export function promotableDescendants(
  doc: Pick<RequirementsDocument, 'items' | 'relationships' | 'itemTypes'>,
  ids: readonly string[],
): string[] {
  const typeOf = new Map(doc.itemTypes.map((type) => [type.id, type]));
  const itemOf = new Map(doc.items.map((item) => [item.id, item]));
  return descendants(doc, ids).filter((id) => {
    const item = itemOf.get(id);
    return item !== undefined && canPromote(item, typeOf.get(item.typeId));
  });
}

/**
 * Of a workspace item: how many of the work items and epics under it are
 * still this document's own. An epic in the workspace with tickets left in
 * a document counts them all the same; this is how many were not moved.
 */
export function countNotPromotedUnder(
  doc: Pick<RequirementsDocument, 'items' | 'relationships' | 'itemTypes'>,
  itemId: string,
): number {
  return promotableDescendants(doc, [itemId]).length;
}
