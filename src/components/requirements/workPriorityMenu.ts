import type { WorkPriorityLevel } from '../../domain/requirements/workPriority';
import type { MenuOption } from './MenuPicker';

const NONE = '__none__';

/** The team's levels as menu options, most urgent first, then "No priority". */
export function workPriorityMenuOptions(levels: readonly WorkPriorityLevel[]): MenuOption[] {
  return [
    ...levels.map((level) => ({ id: level.id, label: level.label, color: level.color })),
    { id: NONE, label: 'No priority' },
  ];
}

/** The level id a menu choice stands for: undefined for "No priority". */
export function workPriorityIdFromOption(optionId: string): string | undefined {
  return optionId === NONE ? undefined : optionId;
}
