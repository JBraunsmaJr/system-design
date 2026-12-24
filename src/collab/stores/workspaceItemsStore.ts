/**
 * A document's items with its workspace's laid over them.
 *
 * A document keeps a copy of each workspace item it uses
 * (workspaceItems.ts). This store is the document's own, except that where
 * the workspace's item can be read it shows in place of the copy, and a
 * change to it goes to the workspace - never to the copy. Where it cannot
 * be read the copy shows, and cannot be changed.
 *
 * So everything that shows a plan sees one list of items and does not have
 * to know which are whose.
 *
 *  - A workspace item keeps the type the document files it under, and the
 *    document's category of the same name, if it has one.
 *  - Links: one between two workspace items is the workspace's, and is made
 *    and removed there. Any other is the document's.
 *  - Deleting a workspace item here removes the document's copy of it, and
 *    with it the document's links to it. The item stays in the workspace.
 *  - A workspace item's text names this document's own items by a link that
 *    says which document it means (documentReferences.ts). Here it reads and
 *    is edited as plain "#REQ-3"; a change goes to the workspace as links.
 *  - A workspace item's type is not converted from a document.
 *  - An item the workspace no longer has shows as the document last knew
 *    it, marked as removed, until its copy is deleted from the document.
 */
import type {
  RequirementItem,
  RequirementRelationship,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes.ts';
import {
  changedText,
  withDocumentLinks,
  withoutDocumentLinks,
} from '../../domain/requirements/documentReferences.ts';
import { ITEM_MARKDOWN_FIELDS } from '../../domain/requirements/requirementsRegistry.ts';
import type { RequirementsStore } from './requirementsStore.ts';
import type { DocumentIdentity } from './workspacePromotion.ts';

export interface WorkspaceItemsSource {
  /** The workspace's items, while they can be read. Null: only the
   * document's copies are shown. */
  store: RequirementsStore | null;
  /** The document these are laid over. */
  document: DocumentIdentity;
  /**
   * Whether `store` is known to be what the workspace holds now. False
   * while it is only what this browser kept from last time: it shows, said
   * to be possibly out of date. True when left out.
   */
  current?: boolean;
  /** Whether workspace items may be changed now: not by a viewer, and not
   * while the store is out of reach. */
  editable: boolean;
  /** A change to a workspace item was refused. */
  onRefused(): void;
}

type Patch = Partial<Omit<RequirementItem, 'id' | 'typeId'>>;

export function withWorkspaceItems(
  document: RequirementsStore,
  source: WorkspaceItemsSource,
): RequirementsStore {
  const work = source.store;
  let seenDocument: RequirementsDocument | null = null;
  let seenWork: RequirementsDocument | null = null;
  let merged: RequirementsDocument | null = null;
  // So an item that did not change keeps its object, which the cards'
  // memoization depends on.
  let laidOver = new Map<
    string,
    { copy: RequirementItem; live: RequirementItem; categoryId?: string; item: RequirementItem }
  >();

  let removed = new Map<string, { copy: RequirementItem; item: RequirementItem }>();

  function getSnapshot(): RequirementsDocument {
    const doc = document.getSnapshot();
    const ws = work ? work.getSnapshot() : null;
    if (merged && doc === seenDocument && ws === seenWork) return merged;
    seenDocument = doc;
    seenWork = ws;
    if (!doc.items.some((item) => item.workspace)) {
      laidOver = new Map();
      removed = new Map();
      merged = doc;
      return doc;
    }
    const liveById = new Map((ws?.items ?? []).map((item) => [item.id, item]));
    const labelOfWorkCategory = new Map((ws?.categories ?? []).map((c) => [c.id, c.label]));
    const documentCategoryByLabel = new Map(
      doc.categories.map((c) => [c.label.toLowerCase(), c.id]),
    );
    const next = new Map<
      string,
      { copy: RequirementItem; live: RequirementItem; categoryId?: string; item: RequirementItem }
    >();
    const copies = new Set<string>();
    const nextRemoved = new Map<string, { copy: RequirementItem; item: RequirementItem }>();
    const here = { docId: source.document.docId, items: doc.items };
    const items = doc.items.map((copy) => {
      if (!copy.workspace) return copy;
      copies.add(copy.id);
      const live = liveById.get(copy.id);
      if (!live) {
        // The workspace answered and has no such item: it was deleted there.
        if (!ws || source.current === false) return copy;
        const was = removed.get(copy.id);
        const gone =
          was && was.copy === copy
            ? was
            : {
                copy,
                item: { ...copy, workspace: { takenAt: copy.workspace.takenAt, removed: true } },
              };
        nextRemoved.set(copy.id, gone);
        return gone.item;
      }
      const label = live.categoryId ? labelOfWorkCategory.get(live.categoryId) : undefined;
      const categoryId = label ? documentCategoryByLabel.get(label.toLowerCase()) : undefined;
      const text = changedText(live, (value) => withoutDocumentLinks(value, here));
      const was = laidOver.get(copy.id);
      const entry =
        was &&
        was.copy === copy &&
        was.live === live &&
        was.categoryId === categoryId &&
        ITEM_MARKDOWN_FIELDS.every((field) => was.item[field] === (text?.[field] ?? live[field]))
          ? was
          : {
              copy,
              live,
              categoryId,
              item: {
                ...live,
                ...text,
                typeId: copy.typeId,
                categoryId,
                workspace: { takenAt: copy.workspace.takenAt, live: source.current !== false },
              },
            };
      next.set(copy.id, entry);
      return entry.item;
    });
    laidOver = next;
    removed = nextRemoved;
    const have = new Set(doc.relationships.map((r) => r.id));
    const theirs = (ws?.relationships ?? []).filter(
      (r) => !have.has(r.id) && copies.has(r.fromItemId) && copies.has(r.toItemId),
    );
    merged = {
      ...doc,
      items,
      relationships: theirs.length > 0 ? [...doc.relationships, ...theirs] : doc.relationships,
    };
    return merged;
  }

  const isCopy = (id: string) =>
    document.getSnapshot().items.some((item) => item.id === id && item.workspace !== undefined);
  /** The workspace's store, when a change may go to it; else says so. */
  const writable = (): RequirementsStore | null => {
    if (work && source.editable) return work;
    source.onRefused();
    return null;
  };

  /** A patch as the workspace takes it: nothing about the copy, and the
   * category by its name, since the two have categories of their own. */
  function sendPatch(target: RequirementsStore, id: string, patch: Patch): void {
    const { categoryId, workspace: _workspace, ...rest } = patch as Patch & { typeId?: string };
    void _workspace;
    delete (rest as { typeId?: string }).typeId;
    if (Object.keys(rest).length > 0) {
      const { items } = document.getSnapshot();
      const { docId, title } = source.document;
      target.updateItem(id, {
        ...rest,
        ...changedText(rest, (text) => withDocumentLinks(text, { docId, title: title(), items })),
      });
    }
    if (!('categoryId' in patch)) return;
    const label = document.getSnapshot().categories.find((c) => c.id === categoryId)?.label;
    if (label) target.createAndAssignCategory(id, label);
    else target.updateItem(id, { categoryId: undefined });
  }

  return {
    ...document,
    getSnapshot,
    subscribe(listener) {
      const offDocument = document.subscribe(listener);
      const offWork = work ? work.subscribe(listener) : null;
      return () => {
        offDocument();
        offWork?.();
      };
    },

    updateItem(id, patch) {
      if (!isCopy(id)) return document.updateItem(id, patch);
      const target = writable();
      if (target) sendPatch(target, id, patch);
    },

    updateItems(updates) {
      const own = updates.filter((update) => !isCopy(update.id));
      const theirs = updates.filter((update) => isCopy(update.id));
      if (own.length > 0) document.updateItems(own);
      if (theirs.length === 0) return;
      const target = writable();
      if (!target) return;
      for (const update of theirs) sendPatch(target, update.id, update.patch);
    },

    setItemHistoryReason(itemId, entryId, reason) {
      if (!isCopy(itemId)) return document.setItemHistoryReason(itemId, entryId, reason);
      writable()?.setItemHistoryReason(itemId, entryId, reason);
    },

    createAndAssignCategory(itemId, label) {
      if (!isCopy(itemId)) return document.createAndAssignCategory(itemId, label);
      // In the document too, so the workspace item shows under it here.
      const target = writable();
      if (!target) return;
      const has = document
        .getSnapshot()
        .categories.some((c) => c.label.toLowerCase() === label.trim().toLowerCase());
      if (!has) document.createAndAssignCategory(itemId, label);
      target.createAndAssignCategory(itemId, label);
    },

    convertItemType(id, newTypeId, body) {
      if (!isCopy(id)) return document.convertItemType(id, newTypeId, body);
      source.onRefused();
      return undefined;
    },

    convertAllItemsOfType(fromTypeId, toTypeId) {
      // Copies are filed under the new type without being renumbered: their
      // ids are the workspace's.
      for (const item of document.getSnapshot().items) {
        if (item.workspace && item.typeId === fromTypeId) {
          document.updateItem(item.id, { typeId: toTypeId } as Patch);
        }
      }
      return document.convertAllItemsOfType(fromTypeId, toTypeId);
    },

    addRelationship(typeId, fromItemId, toItemId) {
      const both = isCopy(fromItemId) && isCopy(toItemId);
      const known = work?.getSnapshot().relationshipTypes.some((type) => type.id === typeId);
      if (both && work && source.editable && known) {
        return work.addRelationship(typeId, fromItemId, toItemId);
      }
      return document.addRelationship(typeId, fromItemId, toItemId);
    },

    deleteRelationship(relationshipId) {
      const own = document.getSnapshot().relationships.some((r) => r.id === relationshipId);
      if (own) return document.deleteRelationship(relationshipId);
      writable()?.deleteRelationship(relationshipId);
    },
  };
}

/** The links a merged snapshot shows that are the workspace's. */
export function workspaceRelationships(
  merged: RequirementsDocument,
  document: RequirementsDocument,
): RequirementRelationship[] {
  const own = new Set(document.relationships.map((r) => r.id));
  return merged.relationships.filter((r) => !own.has(r.id));
}
