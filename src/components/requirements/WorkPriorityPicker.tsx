import { Flag } from 'lucide-react';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { resolveWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { MenuPicker } from './MenuPicker';
import { workPriorityIdFromOption, workPriorityMenuOptions } from './workPriorityMenu';

interface WorkPriorityPickerProps {
  /** Whose levels to offer. Without a team, the defaults. */
  team?: TeamDocument;
  priorityId: string | undefined;
  onChange: (priorityId: string | undefined) => void;
  /** What the menu says when nothing is chosen. Under a "Priority" label
   * that is "Not set"; on its own it has to say what it is. */
  placeholder?: string;
}

/**
 * Sets the priority of a requirement, a ticket or an epic, from the team's
 * own priority levels (workPriority.ts). The same menu every other value on an
 * item uses. An item at a level the team no longer has shows as not set.
 */
export function WorkPriorityPicker({
  team,
  priorityId,
  onChange,
  placeholder = 'Priority',
}: WorkPriorityPickerProps) {
  const levels = workPrioritiesOf(team?.settings);
  const chosen = resolveWorkPriority({ workPriorityId: priorityId }, levels);
  return (
    <MenuPicker
      label="Priority"
      value={chosen?.id ?? ''}
      options={workPriorityMenuOptions(levels)}
      placeholder={placeholder}
      icon={<Flag size={10} aria-hidden />}
      width={170}
      onChange={(id) => onChange(workPriorityIdFromOption(id))}
    />
  );
}
