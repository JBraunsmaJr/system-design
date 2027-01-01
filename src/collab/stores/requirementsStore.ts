import { type Promotion, withItemsPromoted } from '../../domain/requirements/workspaceItems';
import {
  createdEntry,
  type LateReason,
  withHistory,
  withHistoryReason,
  withSprintsRemapped,
} from '../../domain/requirements/itemHistory';
import type {
  RequirementItem,
  RequirementItemType,
  RequirementRelationship,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes';
import {
  type CommentKind,
  type CommentStatus,
  type ItemComment,
  withCommentAdded,
  withCommentChanged,
  withCommentsMoved,
  withCommentsRemoved,
} from '../../domain/requirements/comments';
import {
  addRelationship as addRelationshipPure,
  buildChildItemParts,
  countItemsUsingType,
  createCategory,
  defaultStatusForType,
  generateItemId,
  getNextAvailableIdForType,
  isPrefixTaken,
  updateItemReferencesInItems,
  updateItemReferencesInRelationships,
  withBlockerSide,
} from '../../domain/requirements/requirementsRegistry';

/** updateItems' input as one patch per id - later entries for the same id
 * win field by field, as calling updateItem for each in order would. */
export function mergedPatches(
  updates: { id: string; patch: Partial<RequirementItem> }[],
): Map<string, Partial<RequirementItem>> {
  const byId = new Map<string, Partial<RequirementItem>>();
  for (const { id, patch } of updates) byId.set(id, { ...byId.get(id), ...patch });
  return byId;
}

/**
 * RequirementsStore is the same kind of seam TeamStore is (see
 * teamStore.ts for the fuller rationale) - the narrow, named-operation
 * contract everything that reads or mutates the requirements document
 * works against, so a local implementation (this file) and a
 * collaborative, Yjs-backed one (yjsRequirementsStore.ts) can be swapped
 * behind it without any consuming code needing to change.
 *
 */
/** `item` with the reason on one of its history entries set, when it is the
 * item meant. */
function reasonSet(
  item: RequirementItem,
  itemId: string,
  entryId: string,
  reason: LateReason | undefined,
): RequirementItem {
  if (item.id !== itemId || !item.history) return item;
  return { ...item, history: withHistoryReason(item.history, entryId, reason) };
}

/** `doc` with the items and links it does not already have. */
function withItemsImported(
  doc: RequirementsDocument,
  items: RequirementItem[],
  relationships: RequirementRelationship[],
): RequirementsDocument {
  const haveItems = new Set(doc.items.map((item) => item.id));
  const haveLinks = new Set(doc.relationships.map((r) => r.id));
  return {
    ...doc,
    items: [...doc.items, ...items.filter((item) => !haveItems.has(item.id))],
    relationships: [...doc.relationships, ...relationships.filter((r) => !haveLinks.has(r.id))],
  };
}

export interface RequirementsStore {
  /**
   * Detaches every observer this store attached to the document (WS1 Step 1).
   *
   * The Yjs implementations register observeDeep handlers at construction and
   * previously had no way to remove them. That was survivable while a store
   * was built once per session, but the unified document model builds one per
   * DOCUMENT - so opening and closing documents would accumulate live
   * observers on documents still in memory, each rebuilding a snapshot on
   * every change.
   *
   * Safe to call more than once. Implementations that hold no document
   * resources may no-op.
   */
  destroy(): void;

  getSnapshot(): RequirementsDocument;
  subscribe(listener: () => void): () => void;

  /** Creates a new, empty item of the given type and returns its
   * generated id (e.g. "REQ-6"), the same shape callers need today to
   * scroll to / focus the new item immediately after creating it. `body`
   * is what it starts with, a template's text (withItemTemplates.ts).
   * Returns '' when nothing was made, as when a workspace has no id to
   * give yet (workspaceOwnStore.ts). */
  addItem(typeId: string, body?: string): string;
  /** Creates a new item of `typeId` (with `title`, if given) already
   * linked as a child of `parentId` via "Parent of" - one operation, so
   * it lands as a single undo step and a collaborator never sees the
   * item without its link. Returns the new item's id, or null (creating
   * nothing) if the parent or the type doesn't exist. */
  addChildItem(parentId: string, typeId: string, title?: string, body?: string): string | null;
  updateItem(id: string, patch: Partial<Omit<RequirementItem, 'id' | 'typeId'>>): void;

  /** Several updateItem calls as ONE operation - a single undo step and a
   * single change notification - for bulk edits from the Requirements
   * view. Ids that don't exist are skipped. */
  updateItems(
    updates: { id: string; patch: Partial<Omit<RequirementItem, 'id' | 'typeId'>> }[],
  ): void;
  /**
   * Says why an item was added to a sprint that had already begun: sets, or
   * with no reason clears, the reason on one of its sprint history entries
   * (itemHistory.ts). The one way a history entry is ever changed.
   */
  setItemHistoryReason(itemId: string, entryId: string, reason: LateReason | undefined): void;
  /** Converts an existing item to a different type, adjusting its ID and workable fields as needed, retroactively updating all references. `body`, when given, replaces its text in the same step */
  convertItemType(id: string, newTypeId: string, body?: string): string | undefined;
  /** Converts all items using fromTypeId to toTypeId, regenerating their IDs and updating references, and returns the count of converted items */
  convertAllItemsOfType(fromTypeId: string, toTypeId: string): number;
  /** Also removes any relationship touching this item on either side -
   * matching all three existing deleteItem call sites' "orphaned
   * reference" cleanup. */
  deleteItem(id: string): void;

  /** Assigns itemId to an existing category matching label
   * (case-insensitive), or creates a new one first if none matches. */
  createAndAssignCategory(itemId: string, label: string): void;
  /** Removes the category and clears categoryId on every item that
   * referenced it, so no item is left pointing at a category that no
   * longer exists. Deliberately never blocked on usage: a category is an
   * optional label, and losing it leaves the item itself untouched. */
  deleteCategory(categoryId: string): void;

  /** Returns false (and does nothing) if prefix is already taken by
   * another type - matching onAddCustomType's existing validate-and-
   * reject behavior, rather than silently creating a colliding prefix. */
  /** `id` is for a type that came with a workspace's item (ensureItemType);
   * any other is given one. */
  addCustomType(
    label: string,
    prefix: string,
    color: string,
    isWorkable: boolean,
    id?: string,
  ): boolean;
  updateType(
    typeId: string,
    patch: Partial<Pick<RequirementItemType, 'label' | 'color' | 'isWorkable'>>,
  ): void;
  /** Returns false (and does nothing) if any item still uses this type.
   *
   * This used to cascade instead - deleting the type also deleted every
   * item of that type and every relationship touching one of them. That
   * turned a tidy-up action into silent, unrecoverable data loss, so the
   * contract is now refuse-and-report: the caller checks
   * countItemsUsingType to disable the affordance up front, and this
   * guard is the backstop for the case the caller can't see (a
   * collaborator adding an item of this type between the UI rendering
   * and the click landing).
   *
   * Because a type can now only be removed when nothing references it,
   * there is nothing left to cascade to - the item and relationship
   * cleanup this used to do is gone rather than merely unreachable. */
  deleteCustomType(typeId: string): boolean;

  addCustomRelationshipType(
    label: string,
    inverseLabel: string,
    color: string,
    isBlocking: boolean,
    /** For a blocking type, which end has to be finished first. See
     * RelationshipType.blockerSide; "from" when omitted. */
    blockerSide?: 'from' | 'to',
  ): void;
  /** Also removes every relationship of this type (items themselves are
   * untouched) - matching onDeleteCustomRelationshipType's existing
   * cascade. */
  deleteCustomRelationshipType(typeId: string): void;
  /**
   * Changes which end of a custom blocking type has to be finished first.
   * Every relationship of the type is read the new way from then on.
   * Returns false, changing nothing, where it cannot be done (see
   * withBlockerSide): chiefly when it would make a circular dependency.
   */
  setRelationshipTypeBlockerSide(typeId: string, blockerSide: 'from' | 'to'): boolean;

  /** Runs the same validation as the existing pure addRelationship
   * helper (duplicate check, cycle prevention for blocking types) and
   * returns an error string instead of committing if it fails. */
  addRelationship(typeId: string, fromItemId: string, toItemId: string): string | null;
  deleteRelationship(relationshipId: string): void;

  /** Clears sprintId on every item currently assigned to any of the
   * given sprint ids - used when deleting a sprint (one id) or a whole
   * PI (every sprint id it contained), matching TimelineView's existing
   * onDeleteSprint / onDeletePI cleanup. */
  unassignItemsFromSprints(sprintIds: string[]): void;
  /**
   * Gives items' sprints their new ids, or none where `map` says null, when
   * a document's schedule becomes its workspace's (scheduleAdoption.ts).
   * Not a change to the work: nothing is added to any history, and it is
   * not an undo step of its own meaning.
   */
  remapSprints(map: Readonly<Record<string, string | null>>): void;

  /**
   * Adds whole items, under the ids they already have, with links between
   * them. Items and links whose id is already here are skipped. How an item
   * arrives in a workspace when it is promoted, and how a document takes a
   * copy of a workspace item (workspaceItems.ts). Not an undo step.
   */
  importItems(items: RequirementItem[], relationships?: RequirementRelationship[]): void;
  /**
   * Replaces promoted items by their copies under their new ids, rewriting
   * what referred to the old ones (withItemsPromoted). Not an undo step:
   * promotion is one way.
   */
  markPromoted(
    promotions: readonly Promotion[],
    takenAt: string,
    movedRelationshipIds?: readonly string[],
  ): void;

  /*
   * Comments kept in the document (comments.ts). None of these is an undo
   * step: a comment is not taken back with Ctrl+Z, and removing one is
   * confirmed first instead. Deleting or converting an item does not touch
   * its comments here - whoever does that removes or moves them (see
   * useItemComments), since a workspace document's are not in the document
   * at all.
   */
  /** Adds a comment. One already there under its id is kept, and a reply
   * to a thread that is not there is not added. */
  addComment(comment: ItemComment): void;
  /** Changes a thread's kind, or resolves or reopens it. */
  updateComment(id: string, change: { kind?: CommentKind; status?: CommentStatus }): void;
  removeComments(ids: string[]): void;
  /** Points an item's comments at its new id. */
  moveComments(fromItemId: string, toItemId: string): void;
}

function nextCustomTypeId(doc: RequirementsDocument): string {
  let n = 1;
  while (doc.itemTypes.some((t) => t.id === `custom-${n}`)) n++;
  return `custom-${n}`;
}

export function createLocalRequirementsStore(
  initial: RequirementsDocument = EMPTY_REQUIREMENTS_DOCUMENT,
): RequirementsStore {
  let doc: RequirementsDocument = initial;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const change = (next: RequirementsDocument) => {
    if (next === doc) return;
    doc = next;
    notify();
  };

  return {
    getSnapshot: () => doc,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    addItem: (typeId, body = '') => {
      const { id, nextSequence } = generateItemId(doc, typeId);
      const newItem: RequirementItem = {
        id,
        typeId,
        title: '',
        body,
        status: defaultStatusForType(doc, typeId),
        history: [createdEntry()],
      };
      doc = { ...doc, items: [...doc.items, newItem], nextSequence };
      notify();
      return id;
    },

    addChildItem: (parentId, typeId, title, body) => {
      const parts = buildChildItemParts(doc, parentId, typeId, title, body);
      if (!parts) return null;
      doc = {
        ...doc,
        items: [...doc.items, parts.item],
        relationships: [...doc.relationships, parts.relationship],
        nextSequence: parts.nextSequence,
      };
      notify();
      return parts.item.id;
    },

    updateItem: (id, patch) => {
      doc = { ...doc, items: doc.items.map((i) => (i.id === id ? withHistory(i, patch) : i)) };
      notify();
    },

    setItemHistoryReason: (itemId, entryId, reason) => {
      doc = { ...doc, items: doc.items.map((i) => reasonSet(i, itemId, entryId, reason)) };
      notify();
    },

    updateItems: (updates) => {
      if (updates.length === 0) return;
      const patchById = mergedPatches(updates);
      doc = {
        ...doc,
        items: doc.items.map((i) => {
          const patch = patchById.get(i.id);
          return patch ? withHistory(i, patch) : i;
        }),
      };
      notify();
    },

    convertItemType: (id, newTypeId, body) => {
      const itemToConvert = doc.items.find((i) => i.id === id);
      if (!itemToConvert) return undefined;
      if (itemToConvert.typeId === newTypeId) return id;
      const targetType = doc.itemTypes.find((t) => t.id === newTypeId);
      if (!targetType) return undefined;

      const newId = getNextAvailableIdForType(doc, newTypeId);
      const isWorkable = targetType.isWorkable;

      let updatedItems = doc.items.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          id: newId,
          body: body ?? item.body,
          typeId: newTypeId,
          status: isWorkable ? (item.status ?? 'todo') : undefined,
          points: isWorkable ? item.points : undefined,
          assigneeId: isWorkable ? item.assigneeId : undefined,
          sprintId: isWorkable ? item.sprintId : undefined,
        };
      });

      updatedItems = updateItemReferencesInItems(updatedItems, id, newId);
      const updatedRelationships = updateItemReferencesInRelationships(
        doc.relationships,
        id,
        newId,
      );

      doc = {
        ...doc,
        items: updatedItems,
        relationships: updatedRelationships,
      };
      notify();
      return newId;
    },

    convertAllItemsOfType: (fromTypeId, toTypeId) => {
      if (fromTypeId === toTypeId) return 0;
      const targetType = doc.itemTypes.find((t) => t.id === toTypeId);
      if (!targetType) return 0;

      const itemsToConvert = doc.items.filter((i) => i.typeId === fromTypeId);
      if (itemsToConvert.length === 0) return 0;

      const isWorkable = targetType.isWorkable;
      const conversions: { oldId: string; newId: string }[] = [];
      const occupiedIds = new Set<string>();

      let updatedItems = doc.items.map((item) => {
        if (item.typeId !== fromTypeId) return item;
        const newId = getNextAvailableIdForType(doc, toTypeId, occupiedIds);
        occupiedIds.add(newId);
        conversions.push({ oldId: item.id, newId });
        return {
          ...item,
          id: newId,
          typeId: toTypeId,
          status: isWorkable ? (item.status ?? 'todo') : undefined,
          points: isWorkable ? item.points : undefined,
          assigneeId: isWorkable ? item.assigneeId : undefined,
          sprintId: isWorkable ? item.sprintId : undefined,
        };
      });

      let updatedRelationships = doc.relationships;
      for (const { oldId, newId } of conversions) {
        updatedItems = updateItemReferencesInItems(updatedItems, oldId, newId);
        updatedRelationships = updateItemReferencesInRelationships(
          updatedRelationships,
          oldId,
          newId,
        );
      }

      doc = {
        ...doc,
        items: updatedItems,
        relationships: updatedRelationships,
      };
      notify();
      return conversions.length;
    },

    deleteItem: (id) => {
      doc = {
        ...doc,
        items: doc.items.filter((i) => i.id !== id),
        relationships: doc.relationships.filter((r) => r.fromItemId !== id && r.toItemId !== id),
      };
      notify();
    },

    createAndAssignCategory: (itemId, label) => {
      const { category, categories } = createCategory(doc, label);
      doc = {
        ...doc,
        categories,
        items: doc.items.map((i) => (i.id === itemId ? { ...i, categoryId: category.id } : i)),
      };
      notify();
    },

    deleteCategory: (categoryId) => {
      doc = {
        ...doc,
        categories: doc.categories.filter((c) => c.id !== categoryId),
        items: doc.items.map((i) =>
          i.categoryId === categoryId ? { ...i, categoryId: undefined } : i,
        ),
      };
      notify();
    },

    addCustomType: (label, prefix, color, isWorkable, id) => {
      if (isPrefixTaken(doc, prefix)) return false;
      const newType: RequirementItemType = {
        id: id ?? nextCustomTypeId(doc),
        label,
        prefix: prefix.toUpperCase(),
        color,
        isBuiltIn: false,
        isWorkable,
      };
      doc = { ...doc, itemTypes: [...doc.itemTypes, newType] };
      notify();
      return true;
    },

    updateType: (typeId, patch) => {
      doc = {
        ...doc,
        itemTypes: doc.itemTypes.map((t) => (t.id === typeId ? { ...t, ...patch } : t)),
      };
      notify();
    },

    deleteCustomType: (typeId) => {
      if (countItemsUsingType(doc, typeId) > 0) return false;
      doc = { ...doc, itemTypes: doc.itemTypes.filter((t) => t.id !== typeId) };
      notify();
      return true;
    },

    addCustomRelationshipType: (label, inverseLabel, color, isBlocking, blockerSide) => {
      const newType = {
        id: `rel-type-${Date.now().toString(36)}`,
        label,
        inverseLabel,
        color,
        isBuiltIn: false,
        isBlocking,
        ...(isBlocking && blockerSide ? { blockerSide } : {}),
      };
      doc = { ...doc, relationshipTypes: [...doc.relationshipTypes, newType] };
      notify();
    },

    deleteCustomRelationshipType: (typeId) => {
      doc = {
        ...doc,
        relationshipTypes: doc.relationshipTypes.filter((t) => t.id !== typeId),
        relationships: doc.relationships.filter((r) => r.typeId !== typeId),
      };
      notify();
    },

    setRelationshipTypeBlockerSide: (typeId, blockerSide) => {
      const next = withBlockerSide(doc, typeId, blockerSide);
      if (!next) return false;
      if (next !== doc) {
        doc = next;
        notify();
      }
      return true;
    },

    addRelationship: (typeId, fromItemId, toItemId) => {
      const result = addRelationshipPure(doc, typeId, fromItemId, toItemId);
      if (result.error) return result.error;
      doc = { ...doc, relationships: result.relationships };
      notify();
      return null;
    },

    deleteRelationship: (relationshipId) => {
      doc = { ...doc, relationships: doc.relationships.filter((r) => r.id !== relationshipId) };
      notify();
    },

    unassignItemsFromSprints: (sprintIds) => {
      const sprintIdSet = new Set(sprintIds);
      doc = {
        ...doc,
        items: doc.items.map((item) =>
          item.sprintId && sprintIdSet.has(item.sprintId)
            ? withHistory(item, { sprintId: undefined })
            : item,
        ),
      };
      notify();
    },

    remapSprints: (map) => {
      doc = { ...doc, items: doc.items.map((item) => withSprintsRemapped(item, map)) };
      notify();
    },

    importItems: (items, relationships = []) => {
      doc = withItemsImported(doc, items, relationships);
      notify();
    },

    markPromoted: (promotions, takenAt, movedRelationshipIds) => {
      doc = withItemsPromoted(doc, promotions, takenAt, movedRelationshipIds);
      notify();
    },

    addComment: (comment) => change(withCommentAdded(doc, comment)),
    updateComment: (id, patch) => change(withCommentChanged(doc, id, patch)),
    removeComments: (ids) => change(withCommentsRemoved(doc, ids)),
    moveComments: (from, to) => change(withCommentsMoved(doc, from, to)),
  };
}

/**
 * A RequirementsStore that owns no state of its own - same purpose and
 * reasoning as createAdapterTeamStore in teamStore.ts. Requirements is
 * mutated by THREE separate views today (RequirementsView, TimelineView,
 * BreakdownView), each with its own inline transforms - this adapter
 * gives all three a single, shared, named-operation interface instead,
 * constructed once in App.tsx and passed to all three, while
 * `requirements` itself stays exactly where it already lives in the
 * undoable DiagramSnapshot, updated through the same setRequirements
 * function as before. Every operation here is the exact same transform
 * the local implementation above uses, just applied to externally-owned
 * state via setSnapshot instead of an internal closure variable.
 */
export function createAdapterRequirementsStore(
  getSnapshot: () => RequirementsDocument,
  setSnapshot: (updater: (prev: RequirementsDocument) => RequirementsDocument) => void,
): RequirementsStore {
  return {
    getSnapshot,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: () => () => {},

    addItem: (typeId, body = '') => {
      const { id, nextSequence } = generateItemId(getSnapshot(), typeId);
      const newItem: RequirementItem = {
        id,
        typeId,
        title: '',
        body,
        status: defaultStatusForType(getSnapshot(), typeId),
        history: [createdEntry()],
      };
      setSnapshot((prev) => ({ ...prev, items: [...prev.items, newItem], nextSequence }));
      return id;
    },

    // One setSnapshot call, so App.tsx's undo history records the item
    // and its link as a single step.
    addChildItem: (parentId, typeId, title, body) => {
      const parts = buildChildItemParts(getSnapshot(), parentId, typeId, title, body);
      if (!parts) return null;
      setSnapshot((prev) => ({
        ...prev,
        items: [...prev.items, parts.item],
        relationships: [...prev.relationships, parts.relationship],
        nextSequence: parts.nextSequence,
      }));
      return parts.item.id;
    },

    updateItem: (id, patch) => {
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((i) => (i.id === id ? withHistory(i, patch) : i)),
      }));
    },

    setItemHistoryReason: (itemId, entryId, reason) => {
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((i) => reasonSet(i, itemId, entryId, reason)),
      }));
    },

    // One setSnapshot call: one undo step for the whole bulk edit.
    updateItems: (updates) => {
      if (updates.length === 0) return;
      const patchById = mergedPatches(updates);
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((i) => {
          const patch = patchById.get(i.id);
          return patch ? withHistory(i, patch) : i;
        }),
      }));
    },

    convertItemType: (id, newTypeId, body) => {
      let resultId: string | undefined = undefined;
      setSnapshot((prev) => {
        const itemToConvert = prev.items.find((i) => i.id === id);
        if (!itemToConvert) return prev;
        if (itemToConvert.typeId === newTypeId) {
          resultId = id;
          return prev;
        }
        const targetType = prev.itemTypes.find((t) => t.id === newTypeId);
        if (!targetType) return prev;

        const newId = getNextAvailableIdForType(prev, newTypeId);
        resultId = newId;
        const isWorkable = targetType.isWorkable;

        let updatedItems = prev.items.map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            id: newId,
            body: body ?? item.body,
            typeId: newTypeId,
            status: isWorkable ? (item.status ?? 'todo') : undefined,
            points: isWorkable ? item.points : undefined,
            assigneeId: isWorkable ? item.assigneeId : undefined,
            sprintId: isWorkable ? item.sprintId : undefined,
          };
        });

        updatedItems = updateItemReferencesInItems(updatedItems, id, newId);
        const updatedRelationships = updateItemReferencesInRelationships(
          prev.relationships,
          id,
          newId,
        );

        return {
          ...prev,
          items: updatedItems,
          relationships: updatedRelationships,
        };
      });
      return resultId;
    },

    convertAllItemsOfType: (fromTypeId, toTypeId) => {
      if (fromTypeId === toTypeId) return 0;
      const snapshot = getSnapshot();
      const targetType = snapshot.itemTypes.find((t) => t.id === toTypeId);
      if (!targetType) return 0;

      const matchingItems = snapshot.items.filter((i) => i.typeId === fromTypeId);
      if (matchingItems.length === 0) return 0;
      const count = matchingItems.length;

      setSnapshot((prev) => {
        const currentTargetType = prev.itemTypes.find((t) => t.id === toTypeId);
        if (!currentTargetType) return prev;

        const itemsToConvert = prev.items.filter((i) => i.typeId === fromTypeId);
        if (itemsToConvert.length === 0) return prev;

        const isWorkable = currentTargetType.isWorkable;
        const conversions: { oldId: string; newId: string }[] = [];
        const occupiedIds = new Set<string>();

        let updatedItems = prev.items.map((item) => {
          if (item.typeId !== fromTypeId) return item;
          const newId = getNextAvailableIdForType(prev, toTypeId, occupiedIds);
          occupiedIds.add(newId);
          conversions.push({ oldId: item.id, newId });
          return {
            ...item,
            id: newId,
            typeId: toTypeId,
            status: isWorkable ? (item.status ?? 'todo') : undefined,
            points: isWorkable ? item.points : undefined,
            assigneeId: isWorkable ? item.assigneeId : undefined,
            sprintId: isWorkable ? item.sprintId : undefined,
          };
        });

        let updatedRelationships = prev.relationships;
        for (const { oldId, newId } of conversions) {
          updatedItems = updateItemReferencesInItems(updatedItems, oldId, newId);
          updatedRelationships = updateItemReferencesInRelationships(
            updatedRelationships,
            oldId,
            newId,
          );
        }

        return {
          ...prev,
          items: updatedItems,
          relationships: updatedRelationships,
        };
      });
      return count;
    },

    deleteItem: (id) => {
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.id !== id),
        relationships: prev.relationships.filter((r) => r.fromItemId !== id && r.toItemId !== id),
      }));
    },

    createAndAssignCategory: (itemId, label) => {
      setSnapshot((prev) => {
        const { category, categories } = createCategory(prev, label);
        return {
          ...prev,
          categories,
          items: prev.items.map((i) => (i.id === itemId ? { ...i, categoryId: category.id } : i)),
        };
      });
    },

    deleteCategory: (categoryId) => {
      setSnapshot((prev) => ({
        ...prev,
        categories: prev.categories.filter((c) => c.id !== categoryId),
        items: prev.items.map((i) =>
          i.categoryId === categoryId ? { ...i, categoryId: undefined } : i,
        ),
      }));
    },

    addCustomType: (label, prefix, color, isWorkable, id) => {
      if (isPrefixTaken(getSnapshot(), prefix)) return false;
      const newType: RequirementItemType = {
        id: id ?? nextCustomTypeId(getSnapshot()),
        label,
        prefix: prefix.toUpperCase(),
        color,
        isBuiltIn: false,
        isWorkable,
      };
      setSnapshot((prev) => ({ ...prev, itemTypes: [...prev.itemTypes, newType] }));
      return true;
    },

    updateType: (typeId, patch) => {
      setSnapshot((prev) => ({
        ...prev,
        itemTypes: prev.itemTypes.map((t) => (t.id === typeId ? { ...t, ...patch } : t)),
      }));
    },

    deleteCustomType: (typeId) => {
      if (countItemsUsingType(getSnapshot(), typeId) > 0) return false;
      setSnapshot((prev) => ({
        ...prev,
        itemTypes: prev.itemTypes.filter((t) => t.id !== typeId),
      }));
      return true;
    },

    addCustomRelationshipType: (label, inverseLabel, color, isBlocking, blockerSide) => {
      const newType = {
        id: `rel-type-${Date.now().toString(36)}`,
        label,
        inverseLabel,
        color,
        isBuiltIn: false,
        isBlocking,
        ...(isBlocking && blockerSide ? { blockerSide } : {}),
      };
      setSnapshot((prev) => ({ ...prev, relationshipTypes: [...prev.relationshipTypes, newType] }));
    },

    deleteCustomRelationshipType: (typeId) => {
      setSnapshot((prev) => ({
        ...prev,
        relationshipTypes: prev.relationshipTypes.filter((t) => t.id !== typeId),
        relationships: prev.relationships.filter((r) => r.typeId !== typeId),
      }));
    },

    setRelationshipTypeBlockerSide: (typeId, blockerSide) => {
      let done = false;
      setSnapshot((prev) => {
        const next = withBlockerSide(prev, typeId, blockerSide);
        done = next !== null;
        return next ?? prev;
      });
      return done;
    },

    addRelationship: (typeId, fromItemId, toItemId) => {
      const result = addRelationshipPure(getSnapshot(), typeId, fromItemId, toItemId);
      if (result.error) return result.error;
      setSnapshot((prev) => ({ ...prev, relationships: result.relationships }));
      return null;
    },

    deleteRelationship: (relationshipId) => {
      setSnapshot((prev) => ({
        ...prev,
        relationships: prev.relationships.filter((r) => r.id !== relationshipId),
      }));
    },

    unassignItemsFromSprints: (sprintIds) => {
      const sprintIdSet = new Set(sprintIds);
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.sprintId && sprintIdSet.has(item.sprintId)
            ? withHistory(item, { sprintId: undefined })
            : item,
        ),
      }));
    },

    remapSprints: (map) => {
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((item) => withSprintsRemapped(item, map)),
      }));
    },

    importItems: (items, relationships = []) => {
      setSnapshot((prev) => withItemsImported(prev, items, relationships));
    },

    markPromoted: (promotions, takenAt, movedRelationshipIds) => {
      setSnapshot((prev) => withItemsPromoted(prev, promotions, takenAt, movedRelationshipIds));
    },

    addComment: (comment) => setSnapshot((prev) => withCommentAdded(prev, comment)),
    updateComment: (id, patch) => setSnapshot((prev) => withCommentChanged(prev, id, patch)),
    removeComments: (ids) => setSnapshot((prev) => withCommentsRemoved(prev, ids)),
    moveComments: (from, to) => setSnapshot((prev) => withCommentsMoved(prev, from, to)),
  };
}
