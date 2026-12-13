import { createContext } from 'react';
import type { ItemPromotion } from '../../collab/trusted/useWorkspaceItems';

/**
 * What an item's draft marker needs (DraftMarker.tsx), from wherever the
 * item is shown. Null in a document that has not been promoted, where
 * nothing is a draft.
 */
export const ItemPromotionContext = createContext<ItemPromotion | null>(null);
