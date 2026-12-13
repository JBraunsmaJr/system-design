/**
 * Promoting a document's plan (pure) - see docs/workspace-plan.md.
 *
 * A plan starts in a document. Promoting it makes the document's workable
 * items and its epics official: they become work items the workspace owns,
 * each with an id the workspace gives it (`ENG-412`). Descriptive items -
 * requirements, goals, risks, decisions - stay the document's.
 *
 * What the document holds of an official item afterward is a copy, marked
 * with the item's number (`officialNumber`). In a document that has been
 * promoted, a workable item or an epic without one is a **draft**: planned
 * here, not yet official.
 *
 * This module works out what a promotion sends and how an official item
 * reads as a document item. Nothing here talks to a store or a document.
 */
import { isEpicItem } from './requirementsHierarchy.ts';
import {
  PARENT_OF_RELATIONSHIP_TYPE_ID,
  getBlockingEdges,
  getItemType,
} from './requirementsRegistry.ts';
import type {
  RequirementItem,
  RequirementItemType,
  RequirementStatus,
  RequirementsDocument,
} from './requirementsTypes.ts';

/** A link between two official items: `from` is the parent of `to`, or has
 * to be finished before it. */
export type OfficialRelationship = 'parent-of' | 'blocks';

/** The fields of an official work item, as the store names them. */
export interface OfficialFields {
  title: string;
  body: string;
  status: RequirementStatus;
  sprintId?: string;
  assigneeId?: string;
  priorityId?: string;
  championIds?: string[];
  points?: number;
  milestoneId?: string;
  tags?: string[];
  featureStatus?: RequirementItem['featureStatus'];
  featureStatusNote?: string;
  featureStatusSetAt?: string;
  refs?: Array<{ docId: string; itemKey: string }>;
}

export interface OfficialItem extends OfficialFields {
  number: number;
  typeId: string;
  origin?: { docId: string; itemKey: string };
  seq: number;
}

export interface OfficialType {
  id: string;
  name: string;
  color: string;
  isEpic: boolean;
}

export interface OfficialLink {
  from: number;
  to: number;
  relationship: OfficialRelationship;
}

/** What a promotion sends (the store's `Promotion`). */
export interface PromotionPayload {
  docId: string;
  types: Array<Omit<OfficialType, 'id'>>;
  items: Array<OfficialFields & { itemKey: string; typeName: string }>;
  /** An end is a document item by its key, or an official item by number. */
  links: Array<{ from: string | number; to: string | number; relationship: OfficialRelationship }>;
}

/** `ENG-412`. */
export const officialId = (key: string, number: number) => `${key}-${number}`;

/** Whether items of this kind are promoted: work, and epics. */
export function isPromotable(
  doc: Pick<RequirementsDocument, 'itemTypes'>,
  item: RequirementItem,
): boolean {
  const workable = doc.itemTypes.find((type) => type.id === item.typeId)?.isWorkable ?? false;
  return workable || isEpicItem(doc, item);
}

export const isOfficial = (item: Pick<RequirementItem, 'officialNumber'>) =>
  item.officialNumber !== undefined;

/** The items a promotion would make official: promotable, and not yet. */
export function draftsOf(doc: RequirementsDocument): RequirementItem[] {
  return doc.items.filter((item) => !isOfficial(item) && isPromotable(doc, item));
}

/** Whether any of the document's items is official. */
export function hasOfficialItems(doc: Pick<RequirementsDocument, 'items'>): boolean {
  return doc.items.some(isOfficial);
}

/**
 * `itemIds`, with the draft ancestors of each: promoting one item takes the
 * epics above it along, so that an official item never hangs from a draft.
 * In the document's order.
 */
export function withDraftAncestors(doc: RequirementsDocument, itemIds: string[]): string[] {
  const drafts = new Set(draftsOf(doc).map((item) => item.id));
  const parentOf = new Map<string, string>();
  for (const relationship of doc.relationships) {
    if (relationship.typeId !== PARENT_OF_RELATIONSHIP_TYPE_ID) continue;
    if (!parentOf.has(relationship.toItemId)) {
      parentOf.set(relationship.toItemId, relationship.fromItemId);
    }
  }
  const wanted = new Set<string>();
  for (const id of itemIds) {
    let at: string | undefined = id;
    while (at !== undefined && drafts.has(at) && !wanted.has(at)) {
      wanted.add(at);
      at = parentOf.get(at);
    }
  }
  return doc.items.filter((item) => wanted.has(item.id)).map((item) => item.id);
}

function compact<T extends object>(value: T): T {
  const result = {} as Record<string, unknown>;
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === '') continue;
    if (Array.isArray(entry) && entry.length === 0) continue;
    result[key] = entry;
  }
  return result as T;
}

/** What an item sends as an official one. An epic has no status of its
 * own, and is sent as to do. */
export function officialFieldsOf(doc: RequirementsDocument, item: RequirementItem): OfficialFields {
  const workable = getItemType(doc, item.typeId)?.isWorkable ?? false;
  return compact({
    title: item.title.trim() || 'Untitled',
    body: item.body ?? '',
    status: workable ? (item.status ?? 'todo') : 'todo',
    sprintId: item.sprintId,
    assigneeId: item.assigneeId,
    priorityId: item.workPriorityId,
    championIds: item.championIds,
    points: item.points,
    milestoneId: item.targetMilestoneId,
    tags: item.tags,
    featureStatus: item.featureStatus,
    featureStatusNote: item.featureStatus ? item.featureStatusNote : undefined,
    featureStatusSetAt: item.featureStatus ? item.featureStatusSetAt : undefined,
  }) as OfficialFields;
}

/**
 * The links among `doc`'s items that the workspace keeps: parent-of, and
 * every blocking relationship as "blocker before blocked". Only between
 * items that are, or are about to be, official (`inScope`). One parent per
 * item, the first the document lists, and each link once.
 */
export function officialLinksOf(
  doc: RequirementsDocument,
  inScope: (itemId: string) => boolean,
): Array<{ fromId: string; toId: string; relationship: OfficialRelationship }> {
  const links: Array<{ fromId: string; toId: string; relationship: OfficialRelationship }> = [];
  const seen = new Set<string>();
  const parented = new Set<string>();
  const add = (fromId: string, toId: string, relationship: OfficialRelationship) => {
    if (fromId === toId || !inScope(fromId) || !inScope(toId)) return;
    const key = `${relationship}\u0000${fromId}\u0000${toId}`;
    if (seen.has(key)) return;
    if (relationship === 'parent-of') {
      if (parented.has(toId)) return;
      parented.add(toId);
    }
    seen.add(key);
    links.push({ fromId, toId, relationship });
  };
  for (const relationship of doc.relationships) {
    if (relationship.typeId === PARENT_OF_RELATIONSHIP_TYPE_ID) {
      add(relationship.fromItemId, relationship.toItemId, 'parent-of');
    }
  }
  for (const edge of getBlockingEdges(doc.relationships, doc.relationshipTypes)) {
    add(edge.blockerId, edge.blockedId, 'blocks');
  }
  return links;
}

/**
 * What promoting `itemIds` sends. `keyOf` gives the key the document stores
 * an item under. Items that are not drafts are left out; so is a link that
 * touches none of the items being promoted, which the workspace has
 * already or does not keep.
 */
export function buildPromotion(
  doc: RequirementsDocument,
  itemIds: string[],
  keyOf: (itemId: string) => string | undefined,
  docId: string,
): PromotionPayload {
  const drafts = new Map(draftsOf(doc).map((item) => [item.id, item]));
  const promoting = itemIds
    .map((id) => drafts.get(id))
    .filter((item): item is RequirementItem => item !== undefined && keyOf(item.id) !== undefined);
  const promotingIds = new Set(promoting.map((item) => item.id));
  const byId = new Map(doc.items.map((item) => [item.id, item]));
  const numberOf = (id: string) => byId.get(id)?.officialNumber;

  const types = new Map<string, RequirementItemType>();
  for (const item of promoting) {
    const type = getItemType(doc, item.typeId);
    if (type) types.set(type.id, type);
  }

  // What each item refers to among the document's descriptive items.
  const refsOf = (item: RequirementItem) => {
    const refs: Array<{ docId: string; itemKey: string }> = [];
    for (const relationship of doc.relationships) {
      const otherId =
        relationship.fromItemId === item.id
          ? relationship.toItemId
          : relationship.toItemId === item.id
            ? relationship.fromItemId
            : undefined;
      const other = otherId === undefined ? undefined : byId.get(otherId);
      if (!other || isOfficial(other) || isPromotable(doc, other)) continue;
      const itemKey = keyOf(other.id);
      if (itemKey && !refs.some((ref) => ref.itemKey === itemKey)) refs.push({ docId, itemKey });
    }
    return refs.slice(0, 50);
  };

  const end = (id: string): string | number => numberOf(id) ?? keyOf(id)!;
  return {
    docId,
    types: [...types.values()].map((type) => ({
      name: type.label,
      color: type.color,
      isEpic: !type.isWorkable,
    })),
    items: promoting.map((item) => ({
      ...compact({ ...officialFieldsOf(doc, item), refs: refsOf(item) }),
      itemKey: keyOf(item.id)!,
      typeName: getItemType(doc, item.typeId)?.label ?? item.typeId,
    })),
    links: officialLinksOf(doc, (id) => promotingIds.has(id) || numberOf(id) !== undefined)
      .filter((link) => promotingIds.has(link.fromId) || promotingIds.has(link.toId))
      .map((link) => ({
        from: end(link.fromId),
        to: end(link.toId),
        relationship: link.relationship,
      })),
  };
}

/** The fields of a document item that an official item decides. */
export type OfficialItemPatch = Partial<
  Pick<
    RequirementItem,
    | 'title'
    | 'body'
    | 'status'
    | 'sprintId'
    | 'assigneeId'
    | 'workPriorityId'
    | 'championIds'
    | 'points'
    | 'targetMilestoneId'
    | 'tags'
    | 'featureStatus'
    | 'featureStatusNote'
    | 'featureStatusSetAt'
  >
>;

/** How the store's names for fields map to the document's. */
const DOCUMENT_FIELD: { [K in Exclude<keyof OfficialFields, 'refs'>]: keyof OfficialItemPatch } = {
  title: 'title',
  body: 'body',
  status: 'status',
  sprintId: 'sprintId',
  assigneeId: 'assigneeId',
  priorityId: 'workPriorityId',
  championIds: 'championIds',
  points: 'points',
  milestoneId: 'targetMilestoneId',
  tags: 'tags',
  featureStatus: 'featureStatus',
  featureStatusNote: 'featureStatusNote',
  featureStatusSetAt: 'featureStatusSetAt',
};
const OFFICIAL_FIELD = new Map(
  Object.entries(DOCUMENT_FIELD).map(([official, own]) => [own as string, official]),
);

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * What to change on the document's copy so that it reads as `official`
 * does: only the fields that differ, with `undefined` for one the official
 * item does not have. Empty when the copy is up to date. An epic's copy
 * keeps having no status.
 */
export function copyPatchFor(
  copy: RequirementItem,
  official: OfficialFields,
  isEpic: boolean,
): OfficialItemPatch {
  const patch: Record<string, unknown> = {};
  for (const [officialField, ownField] of Object.entries(DOCUMENT_FIELD)) {
    if (ownField === 'status' && isEpic) continue;
    const value = official[officialField as keyof OfficialFields];
    if (!same(copy[ownField], value)) patch[ownField] = value;
  }
  return patch as OfficialItemPatch;
}

/**
 * A change to a document item, split in two: what the workspace decides for
 * an official item, in the store's names with `null` for a field being
 * cleared, and what stays the document's own (its category, say).
 */
export function splitOfficialPatch(patch: Partial<RequirementItem>): {
  official: Record<string, unknown>;
  own: Partial<RequirementItem>;
} {
  const official: Record<string, unknown> = {};
  const own: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(patch)) {
    const officialField = OFFICIAL_FIELD.get(field);
    if (!officialField) {
      own[field] = value;
      continue;
    }
    const empty =
      value === undefined || value === null || (Array.isArray(value) && value.length === 0);
    if (officialField === 'title') official.title = String(value ?? '').trim() || 'Untitled';
    else if (officialField === 'body') official.body = String(value ?? '');
    else if (officialField === 'status') official.status = value ?? 'todo';
    else official[officialField] = empty || value === '' ? null : value;
  }
  return { official, own: own as Partial<RequirementItem> };
}
