import { type Dispatch, type SetStateAction, useMemo } from 'react';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';

/**
 * What an open item's dialog (RequirementDetailModal) does to the items,
 * for any view that opens one. `setOpenItemId` is the view's own record of
 * which item is open: it follows an item that is converted to another type,
 * whose id can change, and is cleared when the item is deleted.
 *
 * Changing an item's fields is not here: a board asks why work was added
 * late, and other views do not.
 */
export function useItemDialogActions(
  store: RequirementsStore,
  setOpenItemId: Dispatch<SetStateAction<string | null>>,
) {
  return useMemo(
    () => ({
      onSelectItem: (id: string) => setOpenItemId(id),
      onConvertItemType: (id: string, newTypeId: string) => {
        const newId = store.convertItemType(id, newTypeId);
        if (newId) setOpenItemId((open) => (open === id ? newId : open));
      },
      onDeleteItem: (id: string) => {
        store.deleteItem(id);
        setOpenItemId((open) => (open === id ? null : open));
      },
      onCreateAndAssignCategory: (itemId: string, label: string) => {
        const trimmed = label.trim();
        if (trimmed) store.createAndAssignCategory(itemId, trimmed);
      },
      onDeleteCategory: store.deleteCategory,
      onAddRelationship: store.addRelationship,
      onDeleteRelationship: store.deleteRelationship,
    }),
    [store, setOpenItemId],
  );
}
