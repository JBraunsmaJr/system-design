import { createContext, useContext } from 'react';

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
