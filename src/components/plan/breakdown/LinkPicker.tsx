import { Link2 } from 'lucide-react';
import type { RequirementItem } from '../../../domain/requirements/requirementsTypes';
import { MenuPicker } from '../../requirements/MenuPicker';

/** Picks an item to link to. Not shown when there is none to pick. */
export function LinkPicker({
  label,
  placeholder,
  items,
  onPick,
}: {
  label: string;
  placeholder: string;
  items: readonly RequirementItem[];
  onPick: (itemId: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <MenuPicker
      label={label}
      value=""
      options={items.map((item) => ({
        id: item.id,
        label: `${item.id} ${item.title || 'Untitled'}`,
      }))}
      placeholder={placeholder}
      icon={<Link2 size={11} />}
      width={280}
      onChange={onPick}
    />
  );
}
