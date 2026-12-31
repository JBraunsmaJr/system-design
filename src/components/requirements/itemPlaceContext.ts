import { createContext, useContext } from 'react';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';

/**
 * Where the items on screen live, for making links to them (CopyItemLink).
 * Null where items cannot be linked to.
 */
export interface ItemPlace {
  /** The open document, or null in a workspace's own view. */
  docId: string | null;
  /** The workspace the document is in, or whose view this is. Null for a
   * document that is only in this browser. */
  workspaceId: string | null;
}

export const ItemPlaceContext = createContext<ItemPlace | null>(null);

export const useItemPlace = (): ItemPlace | null => useContext(ItemPlaceContext);

/** The workspace's own view, where every item is a ticket and there is no
 * diagram. */
export const isWorkspaceView = (place: ItemPlace | null): boolean => place?.docId === null;

/** Whether an item shown there belongs to the workspace, and not only to the
 * document: one the workspace no longer has is only in the document. */
export const isTheWorkspaces = (
  item: Pick<RequirementItem, 'workspace'>,
  place: ItemPlace | null,
): boolean =>
  !!place?.workspaceId &&
  (place.docId === null || (item.workspace !== undefined && item.workspace.removed !== true));
