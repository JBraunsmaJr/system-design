import { CANCELED_STATUS, REQUIREMENT_STATUSES } from './requirementsRegistry';
import type { ProgramIncrement } from '../timeline/programIncrements';
import type { TeamDocument } from '../timeline/teamTypes';
import type { WorkPriorityLevel } from './workPriority';

/** One choice in a filter menu. */
export interface FilterMenuOption {
  value: string;
  label: string;
  color?: string;
  /** A short secondary line, e.g. a sprint's PI. */
  detail?: string;
}

/** `withCanceled` where there are official work items, which alone can be. */
export function statusOptions(withCanceled = false): FilterMenuOption[] {
  const statuses = withCanceled ? [...REQUIREMENT_STATUSES, CANCELED_STATUS] : REQUIREMENT_STATUSES;
  return statuses.map((s) => ({ value: s.id, label: s.label, color: s.color }));
}

export function priorityOptions(levels: readonly WorkPriorityLevel[]): FilterMenuOption[] {
  return levels.map((level) => ({ value: level.id, label: level.label, color: level.color }));
}

export function memberOptions(team: TeamDocument | undefined): FilterMenuOption[] {
  return (team?.members ?? []).map((m) => ({
    value: m.id,
    label: m.name || 'Unnamed',
    color: m.avatarColor,
    detail: m.role,
  }));
}

export function sprintOptions(programIncrements: ProgramIncrement[]): FilterMenuOption[] {
  return programIncrements.flatMap((pi) =>
    pi.sprints.map((s) => ({ value: s.id, label: s.name || 'Unnamed sprint', detail: pi.name })),
  );
}
