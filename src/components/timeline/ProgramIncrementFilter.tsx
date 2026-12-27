import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import { FilterMenu } from '../requirements/FilterMenu';

const NONE: readonly string[] = [];

/** Chooses one program increment to show, or all of them (null). */
export function ProgramIncrementFilter({
  programIncrements,
  piId,
  onChange,
  requireOne = false,
}: {
  programIncrements: readonly ProgramIncrement[];
  piId: string | null;
  onChange: (piId: string | null) => void;
  /** Exactly one has to show, so "all" is not offered. */
  requireOne?: boolean;
}) {
  return (
    <FilterMenu
      single
      label="Show"
      anyText="All program increments"
      options={programIncrements.map((p) => ({ value: p.id, label: p.name || 'Untitled PI' }))}
      selected={piId ? [piId] : NONE}
      // Picking the one already showing goes back to all of them, where
      // "all" is on offer.
      onToggle={(id) => onChange(id === piId && !requireOne ? null : id)}
      onClear={() => onChange(null)}
      clearText={requireOne ? null : 'Show all program increments'}
    />
  );
}
