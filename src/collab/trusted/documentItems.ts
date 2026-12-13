/**
 * A document's official work items: what promoting does to the document,
 * and how its copies are kept in step (docs/workspace-plan.md).
 *
 * Promoting makes a document's work items the workspace's. The document
 * keeps each one as a copy: the same entry it always had, now under the
 * workspace's id for it (`ENG-412`) and marked with its number. Every
 * relationship and every `#reference` in the document follows the new id,
 * exactly as they do when an item is converted to another type.
 *
 * The copy is what the document shows when the store is away, what a saved
 * file contains, and what lets the editor's views stay as they are: they
 * read items from the document, official or not. `mirrorOfficialItems`
 * brings the copies up to what the workspace holds.
 *
 * A copy is found again by its number, never by where the document stores
 * it: loading a file gives every entry a new storage key.
 */
import * as Y from 'yjs';
import {
  copyPatchFor,
  officialId,
  type OfficialItem,
  type OfficialLink,
  type OfficialType,
} from '../../domain/requirements/promotion.ts';
import { isEpicItem } from '../../domain/requirements/requirementsHierarchy.ts';
import {
  ITEM_MARKDOWN_FIELDS,
  PARENT_OF_RELATIONSHIP_TYPE_ID,
  getBlockingEdges,
  updateItemReferencesInText,
} from '../../domain/requirements/requirementsRegistry.ts';
import type {
  RequirementRelationship,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';

/**
 * The map, in a document, that records its promotion: `workspaceId` and
 * `key` once it has been promoted, and `seq`, the item sequence its copies
 * were last brought up to.
 */
export const WORKSPACE_PROMOTION_MAP = 'workspacePromotion';

const BLOCKS_RELATIONSHIP_TYPE_ID = 'blocks';

export interface DocumentPromotion {
  workspaceId: string;
  /** The workspace's key at the time: the KEY of the ids in the document. */
  key: string;
}

/** Where the document has been promoted to, or null if it has not been. */
export function promotionOf(doc: Y.Doc): DocumentPromotion | null {
  const map = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP);
  const workspaceId = map.get('workspaceId');
  const key = map.get('key');
  return typeof workspaceId === 'string' && typeof key === 'string' ? { workspaceId, key } : null;
}

export function onPromotionChange(doc: Y.Doc, listener: () => void): () => void {
  const map = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP);
  map.observe(listener);
  return () => map.unobserve(listener);
}

/** The item sequence the copies were last brought up to, or -1. See
 * copiedCadenceSeq (documentCadence.ts) for why it is recorded. */
export function copiedItemSeq(doc: Y.Doc): number {
  const seq = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP).get('seq');
  return typeof seq === 'number' ? seq : -1;
}

/** The key the document stores each item under, by the item's id. */
export function itemKeys(doc: Y.Doc): Map<string, string> {
  const items = doc.getMap<Y.Map<unknown>>('items');
  const keys = new Map<string, string>();
  for (const storageKey of doc.getArray<string>('itemOrder').toArray()) {
    const id = items.get(storageKey)?.get('id');
    if (typeof id === 'string' && !keys.has(id)) keys.set(id, storageKey);
  }
  return keys;
}

/** Gives the item stored under `storageKey` a new id, and takes every
 * relationship and reference in the document to it. Inside a transaction. */
function renameItem(doc: Y.Doc, storageKey: string, newId: string): string | null {
  const items = doc.getMap<Y.Map<unknown>>('items');
  const entry = items.get(storageKey);
  const oldId = entry?.get('id');
  if (!entry || typeof oldId !== 'string') return null;
  if (oldId === newId) return oldId;
  entry.set('id', newId);
  const relationships = doc.getMap<RequirementRelationship>('relationships');
  for (const [relationshipId, relationship] of relationships.entries()) {
    if (relationship.fromItemId !== oldId && relationship.toItemId !== oldId) continue;
    relationships.set(relationshipId, {
      ...relationship,
      fromItemId: relationship.fromItemId === oldId ? newId : relationship.fromItemId,
      toItemId: relationship.toItemId === oldId ? newId : relationship.toItemId,
    });
  }
  for (const otherKey of doc.getArray<string>('itemOrder').toArray()) {
    const other = items.get(otherKey);
    if (!other) continue;
    for (const field of ITEM_MARKDOWN_FIELDS) {
      const text = other.get(field);
      if (typeof text !== 'string') continue;
      if (text.includes(`#${oldId}`) || text.includes(`#ref:${oldId}`)) {
        other.set(field, updateItemReferencesInText(text, oldId, newId));
      }
    }
  }
  return oldId;
}

/**
 * Records in the document what the store answered a promotion with: each
 * item named in `numbers` (by storage key) takes the workspace's id and its
 * number. Resolves to the ids that changed, so that whatever is kept beside
 * the document by item id - comments - can follow.
 *
 * Safe to apply twice, and by two people: the same answer writes the same
 * values.
 */
export function applyPromotion(
  doc: Y.Doc,
  promotion: DocumentPromotion & {
    numbers: Record<string, number>;
    /** The item sequence the store answered at. Recorded so that someone
     * else with the document open, who has not heard of the new items yet,
     * leaves the copies alone until they have. */
    seq: number;
  },
): Array<{ from: string; to: string }> {
  const renamed: Array<{ from: string; to: string }> = [];
  const items = doc.getMap<Y.Map<unknown>>('items');
  doc.transact(() => {
    const record = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP);
    if (record.get('workspaceId') !== promotion.workspaceId) {
      record.set('workspaceId', promotion.workspaceId);
    }
    if (record.get('key') !== promotion.key) record.set('key', promotion.key);
    if (copiedItemSeq(doc) < promotion.seq) record.set('seq', promotion.seq);
    for (const [storageKey, number] of Object.entries(promotion.numbers)) {
      const entry = items.get(storageKey);
      if (!entry) continue;
      const to = officialId(promotion.key, number);
      const from = renameItem(doc, storageKey, to);
      if (entry.get('officialNumber') !== number) entry.set('officialNumber', number);
      if (from !== null && from !== to) renamed.push({ from, to });
    }
  });
  return renamed;
}

/** The id of a relationship the mirror writes: the same on every browser,
 * so that two of them writing it at once write one relationship. */
const mirroredRelationshipId = (link: OfficialLink) =>
  `official:${link.relationship}:${link.from}:${link.to}`;

/**
 * Brings the document's copies up to what the workspace holds: each copy's
 * fields and type, and the parent and blocking links between two copies.
 * Items the document has no copy of are not added: they are another
 * document's, or the workspace's alone. A copy whose number the workspace
 * does not know as this document's stops being a copy.
 *
 * `workspace` must be everything the workspace holds, not a part of it.
 *
 * `requirements` is the document's own store, unwrapped. Nothing is written
 * where nothing differs, so mirroring an up-to-date document is no change,
 * and two browsers mirroring at once write the same values.
 */
export function mirrorOfficialItems(
  doc: Y.Doc,
  /** Null for the workspace plan page's document, which holds every item
   * of the workspace whichever document it came from. */
  docId: string | null,
  requirements: RequirementsStore,
  workspace: {
    seq: number;
    key: string;
    types: OfficialType[];
    items: OfficialItem[];
    links: OfficialLink[];
  },
): void {
  const snapshot: RequirementsDocument = requirements.getSnapshot();
  const copies = snapshot.items.filter((item) => item.officialNumber !== undefined);
  if (copies.length === 0) return;
  const official = new Map(workspace.items.map((item) => [item.number, item]));
  const typeName = new Map(workspace.types.map((type) => [type.id, type.name.toLowerCase()]));
  const ownTypeByName = new Map(
    snapshot.itemTypes.map((type) => [type.label.toLowerCase(), type.id]),
  );
  const keys = itemKeys(doc);
  const items = doc.getMap<Y.Map<unknown>>('items');

  doc.transact(() => {
    const idOf = new Map<number, string>();
    for (const copy of copies) {
      const number = copy.officialNumber!;
      const item = official.get(number);
      const storageKey = keys.get(copy.id);
      let id = copy.id;
      // The id, should the copy have lost it (a file edited by hand).
      const wanted = officialId(workspace.key, number);
      if (storageKey && id !== wanted && !keys.has(wanted)) {
        renameItem(doc, storageKey, wanted);
        id = wanted;
      }
      const entry = storageKey ? items.get(storageKey) : undefined;
      // A number the workspace does not know as this document's: the
      // copy came in a file from somewhere else, or its item was removed.
      // It is then the document's own again, and a draft.
      if (!item || (docId !== null && item.origin?.docId !== docId)) {
        entry?.delete('officialNumber');
        continue;
      }
      idOf.set(number, id);
      if (!entry) continue;

      const ownTypeId = ownTypeByName.get(typeName.get(item.typeId) ?? '');
      if (ownTypeId && entry.get('typeId') !== ownTypeId) entry.set('typeId', ownTypeId);
      const isEpic = isEpicItem(snapshot, { ...copy, typeId: ownTypeId ?? copy.typeId });
      const patch = copyPatchFor(copy, item, isEpic);
      for (const [field, value] of Object.entries(patch)) entry.set(field, value);
    }

    // Links between two copies: the workspace's, no more and no fewer.
    const relationships = doc.getMap<RequirementRelationship>('relationships');
    const numberOf = new Map([...idOf].map(([number, id]) => [id, number]));
    const wanted = new Map<string, OfficialLink>();
    for (const link of workspace.links) {
      if (idOf.has(link.from) && idOf.has(link.to)) {
        wanted.set(`${link.relationship}\u0000${link.from}\u0000${link.to}`, link);
      }
    }
    const current = [...relationships.values()];
    const blockingTypes = [...doc.getMap('relationshipTypes').values()] as Parameters<
      typeof getBlockingEdges
    >[1];
    const held = new Set<string>();
    const consider = (
      relationship: RequirementRelationship,
      fromId: string,
      toId: string,
      kind: OfficialLink['relationship'],
    ) => {
      const from = numberOf.get(fromId);
      const to = numberOf.get(toId);
      if (from === undefined || to === undefined) return;
      const key = `${kind}\u0000${from}\u0000${to}`;
      if (wanted.has(key) && !held.has(key)) held.add(key);
      else relationships.delete(relationship.id);
    };
    for (const relationship of current) {
      if (relationship.typeId === PARENT_OF_RELATIONSHIP_TYPE_ID) {
        consider(relationship, relationship.fromItemId, relationship.toItemId, 'parent-of');
      }
    }
    for (const edge of getBlockingEdges(current, blockingTypes)) {
      consider(edge.relationship, edge.blockerId, edge.blockedId, 'blocks');
    }
    for (const [key, link] of wanted) {
      if (held.has(key)) continue;
      const id = mirroredRelationshipId(link);
      relationships.set(id, {
        id,
        typeId:
          link.relationship === 'parent-of'
            ? PARENT_OF_RELATIONSHIP_TYPE_ID
            : BLOCKS_RELATIONSHIP_TYPE_ID,
        fromItemId: idOf.get(link.from)!,
        toItemId: idOf.get(link.to)!,
      });
    }

    const record = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP);
    if (copiedItemSeq(doc) < workspace.seq) record.set('seq', workspace.seq);
  });
}

/** The number of each of the document's copies, by item id. */
export function officialNumbers(
  snapshot: Pick<RequirementsDocument, 'items'>,
): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const item of snapshot.items) {
    if (item.officialNumber !== undefined) numbers.set(item.id, item.officialNumber);
  }
  return numbers;
}

/**
 * Makes a document hold the whole of a workspace's plan: a copy of every
 * official item, whichever document it came from or none. This is the
 * document the workspace plan page shows with the editor's own views; it
 * lives in memory only and is never saved.
 *
 * Adds a type the document lacks, a copy for each item it lacks, removes a
 * copy whose item the workspace no longer has, and then brings every copy
 * up to the workspace's as mirrorOfficialItems does.
 */
export function mirrorWorkspacePlan(
  doc: Y.Doc,
  workspaceId: string,
  requirements: RequirementsStore,
  workspace: {
    seq: number;
    key: string;
    types: OfficialType[];
    items: OfficialItem[];
    links: OfficialLink[];
  },
): void {
  // Types first: a copy names one of the document's, found by name.
  let known = new Set(requirements.getSnapshot().itemTypes.map((type) => type.label.toLowerCase()));
  for (const type of workspace.types) {
    if (known.has(type.name.toLowerCase())) continue;
    const letters = type.name.toUpperCase().replace(/[^A-Z0-9]/g, '') || 'TYPE';
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const prefix = `${letters.slice(0, 6)}${attempt === 0 ? '' : attempt}`;
      if (requirements.addCustomType(type.name, prefix, type.color, true)) break;
    }
    known = new Set(requirements.getSnapshot().itemTypes.map((entry) => entry.label.toLowerCase()));
  }

  const snapshot = requirements.getSnapshot();
  const ownTypeByName = new Map(
    snapshot.itemTypes.map((type) => [type.label.toLowerCase(), type.id]),
  );
  const typeName = new Map(workspace.types.map((type) => [type.id, type.name.toLowerCase()]));
  const fallbackTypeId = snapshot.itemTypes.find((type) => type.isWorkable)?.id;
  const held = new Map<number, string>();
  for (const item of snapshot.items) {
    if (item.officialNumber !== undefined) held.set(item.officialNumber, item.id);
  }
  const official = new Set(workspace.items.map((item) => item.number));
  const gone = [...held].filter(([number]) => !official.has(number)).map(([, id]) => id);
  const missing = workspace.items.filter((item) => !held.has(item.number));

  if (gone.length > 0 || missing.length > 0) {
    const items = doc.getMap<Y.Map<unknown>>('items');
    const order = doc.getArray<string>('itemOrder');
    doc.transact(() => {
      for (const item of missing) {
        const typeId = ownTypeByName.get(typeName.get(item.typeId) ?? '') ?? fallbackTypeId;
        if (!typeId) continue;
        const entry = new Y.Map<unknown>();
        entry.set('id', officialId(workspace.key, item.number));
        entry.set('typeId', typeId);
        entry.set('title', item.title);
        entry.set('body', item.body);
        entry.set('officialNumber', item.number);
        const storageKey = `official-${item.number}`;
        items.set(storageKey, entry);
        order.push([storageKey]);
      }
      const record = doc.getMap<unknown>(WORKSPACE_PROMOTION_MAP);
      if (record.get('workspaceId') !== workspaceId) record.set('workspaceId', workspaceId);
      if (record.get('key') !== workspace.key) record.set('key', workspace.key);
    });
    for (const id of gone) requirements.deleteItem(id);
  }
  mirrorOfficialItems(doc, null, requirements, workspace);

  // A type the workspace no longer has by that name (renamed, removed) and
  // that no copy has any more. Refused by the store while one does.
  const wanted = new Set(workspace.types.map((type) => type.name.toLowerCase()));
  for (const type of requirements.getSnapshot().itemTypes) {
    if (!type.isBuiltIn && !wanted.has(type.label.toLowerCase())) {
      requirements.deleteCustomType(type.id);
    }
  }
}
