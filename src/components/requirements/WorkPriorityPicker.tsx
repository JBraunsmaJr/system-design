import { Flag } from 'lucide-react';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { resolveWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { ValuePicker } from './ValuePicker';
import { workPriorityIdFromOption, workPriorityMenuOptions } from './workPriorityMenu';

interface WorkPriorityPickerProps {
  /** Whose levels to offer. Without a team, the defaults. */
  team?: TeamDocument;
  priorityId: string | undefined;
  onChange: (priorityId: string | undefined) => void;
  /** What the menu says when nothing is chosen. Under a "Priority" label
   * that is "Not set"; on its own it has to say what it is. */
  placeholder?: string;
  /** See ValuePicker. */
  labeled?: boolean;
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
  labeled,
}: WorkPriorityPickerProps) {
  const levels = workPrioritiesOf(team?.settings);
  const chosen = resolveWorkPriority({ workPriorityId: priorityId }, levels);
  return (
    <ValuePicker
      label="Priority"
      value={chosen?.id ?? ''}
      options={workPriorityMenuOptions(levels)}
      placeholder={placeholder}
      icon={<Flag size={10} aria-hidden />}
      width={170}
      labeled={labeled}
      onChange={(id) => onChange(workPriorityIdFromOption(id))}
    />
  );
}
