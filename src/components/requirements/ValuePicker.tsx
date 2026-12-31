import { useCanEdit } from './canEditContext';
import { MenuPicker, type MenuPickerProps } from './MenuPicker';

/**
 * A MenuPicker for something set on an item. Someone who cannot change the
 * item sees what is chosen, or nothing where nothing is.
 */
export function ValuePicker({
  labeled = false,
  ...picker
}: MenuPickerProps & {
  /** It has its name beside it, so nothing chosen is still worth saying. */
  labeled?: boolean;
}) {
  const canEdit = useCanEdit();
  const isChosen = picker.options.some((option) => option.id === picker.value);
  if (!canEdit && !isChosen && !labeled) return null;
  return <MenuPicker {...picker} readOnly={!canEdit} />;
}
