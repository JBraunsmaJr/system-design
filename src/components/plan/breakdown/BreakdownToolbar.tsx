import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { ProgramIncrement } from '../../../domain/timeline/programIncrements';
import type { BreakdownPrefs } from '../../../domain/timeline/planBoardPrefs';
import { ProgramIncrementFilter } from '../../timeline/ProgramIncrementFilter';

function Check({
  isOn,
  onChange,
  children,
}: {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="breakdown__check">
      <input type="checkbox" checked={isOn} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

export function BreakdownToolbar({
  programIncrements,
  piId,
  prefs,
  onChangePrefs,
  onAddObjective,
  allOpen,
  onFoldAll,
}: {
  programIncrements: readonly ProgramIncrement[];
  /** The increment showing; null for all of them. */
  piId: string | null;
  prefs: BreakdownPrefs;
  onChangePrefs: (patch: BreakdownPrefs) => void;
  /** Left out for someone who may not add one. */
  onAddObjective?: () => void;
  allOpen: boolean;
  /** Folds or unfolds everything. Left out when there is nothing to. */
  onFoldAll?: () => void;
}) {
  return (
    <div className="breakdown__toolbar">
      {onAddObjective && (
        <button type="button" className="timeline-view__add-pi" onClick={onAddObjective}>
          <Plus size={13} />
          Objective
        </button>
      )}
      {programIncrements.length > 0 && (
        <ProgramIncrementFilter
          programIncrements={programIncrements}
          piId={piId}
          onChange={(id) => onChangePrefs({ piId: id })}
        />
      )}
      <Check
        isOn={prefs.onlyBlocked ?? false}
        onChange={(onlyBlocked) => onChangePrefs({ onlyBlocked })}
      >
        Only blocked
      </Check>
      <Check isOn={prefs.hideDone ?? false} onChange={(hideDone) => onChangePrefs({ hideDone })}>
        Hide done
      </Check>
      {onFoldAll && (
        <button type="button" className="breakdown__fold-all" onClick={onFoldAll}>
          {allOpen ? 'Fold all' : 'Unfold all'}
        </button>
      )}
      <span className="breakdown__space" />
      <span className="breakdown__key is-problem">Out of order</span>
      <span className="breakdown__key is-waiting">Waiting</span>
      <span className="breakdown__key is-done">Blocker finished</span>
    </div>
  );
}
