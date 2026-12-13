/**
 * An item store in which a change to an official work item goes to the
 * workspace instead of staying in the document (docs/workspace-plan.md).
 *
 * The document keeps each official item as a copy (documentItems.ts). A
 * change to one is sent to the workspace and made to the copy at once, so
 * the views answer immediately; if the workspace refuses it, the mirror
 * puts the copy back. Everything else - an item that is the document's own,
 * a field the workspace does not keep - passes through untouched.
 *
 * Used by the editor for a promoted document (useWorkspaceItems.ts) and by
 * the workspace plan page, where every item is official.
 */
import { splitOfficialPatch, type OfficialLink } from '../../domain/requirements/promotion.ts';
import {
  PARENT_OF_RELATIONSHIP_TYPE_ID,
  blockerSideOf,
} from '../../domain/requirements/requirementsRegistry.ts';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { WorkItemsRefusal, WorkspaceItems } from './workspaceItems.ts';

export interface RouteOfficialItemsOptions {
  /** The store the views would otherwise be given: what a change to an
   * item of the document's own goes through. */
  requirementsStore: RequirementsStore;
  /** The document's own store, unwrapped: a change to a copy is not a step
   * in the document's undo history. */
  raw: RequirementsStore;
  items: WorkspaceItems;
  readOnly: boolean;
  workspaceName: string | null;
  onRefused(why: WorkItemsRefusal): void;
  /** Tells the person something they asked for is not done here. */
  say(message: string, description: string): void;
}

export function routeOfficialItems(options: RouteOfficialItemsOptions): RequirementsStore {
  const { requirementsStore, raw, items, readOnly, workspaceName, onRefused, say } = options;
  const where = workspaceName ?? 'the workspace';
  const numberOf = (id: string) =>
    raw.getSnapshot().items.find((item) => item.id === id)?.officialNumber;
  /** Whether a change to an official item may be made now. Says why not. */
  const mayChange = (): boolean => {
    if (readOnly) {
      onRefused('view-only');
      return false;
    }
    if (!items.isOnline()) {
      onRefused('offline');
      return false;
    }
    return true;
  };

  /** One item's patch: the workspace's part sent, the copy changed at
   * once, and the document's own part left to the document. */
  const update = (id: string, patch: Partial<RequirementItem>): Partial<RequirementItem> | null => {
    const number = numberOf(id);
    if (number === undefined) return patch;
    const { official, own } = splitOfficialPatch(patch);
    if (Object.keys(official).length > 0) {
      if (!mayChange() || !items.patch(number, official))
        return Object.keys(own).length ? own : null;
      const copy: Record<string, unknown> = {};
      for (const field of Object.keys(patch))
        if (!(field in own)) copy[field] = patch[field as keyof RequirementItem];
      raw.updateItem(id, copy);
    }
    return Object.keys(own).length ? own : null;
  };

  /** The link a relationship between two official items is, if the
   * workspace keeps that kind. */
  const linkOf = (typeId: string, fromId: string, toId: string): OfficialLink | null => {
    const from = numberOf(fromId);
    const to = numberOf(toId);
    if (from === undefined || to === undefined) return null;
    if (typeId === PARENT_OF_RELATIONSHIP_TYPE_ID) return { from, to, relationship: 'parent-of' };
    const type = raw.getSnapshot().relationshipTypes.find((entry) => entry.id === typeId);
    if (!type?.isBlocking) return null;
    return blockerSideOf(type) === 'from'
      ? { from, to, relationship: 'blocks' }
      : { from: to, to: from, relationship: 'blocks' };
  };

  return {
    ...requirementsStore,
    updateItem: (id, patch) => {
      const own = update(id, patch);
      if (own) requirementsStore.updateItem(id, own);
    },
    updateItems: (updates) => {
      const own: typeof updates = [];
      for (const { id, patch } of updates) {
        const rest = update(id, patch);
        if (rest) own.push({ id, patch: rest });
      }
      if (own.length > 0) requirementsStore.updateItems(own);
    },
    deleteItem: (id) => {
      if (numberOf(id) === undefined) return requirementsStore.deleteItem(id);
      say(
        'An official item is not deleted',
        `${id} belongs to ${where}. Set its status to Canceled to take it out of the plan.`,
      );
    },
    convertItemType: (id, newTypeId) => {
      if (numberOf(id) === undefined) return requirementsStore.convertItemType(id, newTypeId);
      say(
        'An official item keeps its type here',
        `${id} belongs to ${where}, and its type is not changed from a document.`,
      );
      return undefined;
    },
    convertAllItemsOfType: (fromTypeId, toTypeId) => {
      const official = raw
        .getSnapshot()
        .items.some((item) => item.typeId === fromTypeId && item.officialNumber !== undefined);
      if (!official) return requirementsStore.convertAllItemsOfType(fromTypeId, toTypeId);
      say(
        'Some of these items are official',
        'Official items keep their type here, so the items of this type were not converted.',
      );
      return 0;
    },
    addRelationship: (typeId, fromItemId, toItemId) => {
      const link = linkOf(typeId, fromItemId, toItemId);
      if (!link) return requirementsStore.addRelationship(typeId, fromItemId, toItemId);
      if (!mayChange()) return null;
      // Checked against the document first, which knows the same rules
      // and answers at once.
      const added = raw.addRelationship(typeId, fromItemId, toItemId);
      if (added !== null) items.link(link);
      return added;
    },
    deleteRelationship: (relationshipId) => {
      const relationship = raw
        .getSnapshot()
        .relationships.find((entry) => entry.id === relationshipId);
      const link = relationship
        ? linkOf(relationship.typeId, relationship.fromItemId, relationship.toItemId)
        : null;
      if (!link) return requirementsStore.deleteRelationship(relationshipId);
      if (!mayChange()) return;
      raw.deleteRelationship(relationshipId);
      items.unlink(link);
    },
  };
}
