import {
  filteredProgramIncrement,
  selectProgramIncrement,
  toggleSprint,
  visibleSprintIds,
  type BoardFilter,
} from '../../domain/timeline/boardFilter';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import { FilterMenu } from '../requirements/FilterMenu';

interface BoardFilterBarProps {
  programIncrements: readonly ProgramIncrement[];
  filter: BoardFilter;
  onChange: (filter: BoardFilter) => void;
  /** Focus mode: exactly one program increment shows, so "all" is not offered. */
  requireOne?: boolean;
}

const NONE: readonly string[] = [];

/**
 * Narrows the board to one program increment and, within it, to any set of
 * sprints - one sprint for a team that plans sprint by sprint, several side
 * by side for one that plans further ahead. The sprints are a checklist in
 * a menu, the same control as the other filters: a button per sprint took a
 * toolbar line of its own. The rules live in
 * boardFilter.ts; this only draws them.
 */
export function BoardFilterBar({
  programIncrements,
  filter,
  onChange,
  requireOne = false,
}: BoardFilterBarProps) {
  if (programIncrements.length === 0) return null;
  const pi = filteredProgramIncrement(programIncrements, filter);
  const shown = pi ? visibleSprintIds(pi, filter) : null;

  return (
    <div className="board-filter">
      <FilterMenu
        single
        label="Show"
        anyText="All program increments"
        options={programIncrements.map((p) => ({ value: p.id, label: p.name || 'Untitled PI' }))}
        selected={pi ? [pi.id] : NONE}
        // Picking the one already showing goes back to all of them, where
        // "all" is on offer.
        onToggle={(piId) =>
          onChange(selectProgramIncrement(piId === pi?.id && !requireOne ? null : piId))
        }
        onClear={() => onChange(selectProgramIncrement(null))}
        clearText={requireOne ? null : 'Show all program increments'}
      />

      {pi && pi.sprints.length > 1 && (
        // Nothing checked is every sprint, so a sprint added later shows
        // without anyone having to check it (boardFilter.ts).
        <FilterMenu
          label="Sprints"
          anyText="All"
          options={pi.sprints.map((sprint) => ({
            value: sprint.id,
            label: sprint.name || 'Untitled sprint',
          }))}
          selected={
            shown === null ? NONE : pi.sprints.filter((x) => shown.has(x.id)).map((x) => x.id)
          }
          onToggle={(sprintId) => onChange(toggleSprint(filter, pi, sprintId))}
          onClear={() => onChange(selectProgramIncrement(pi.id))}
        />
      )}
    </div>
  );
}
