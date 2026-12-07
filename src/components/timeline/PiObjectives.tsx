import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import {
  businessValueOf,
  describeObjectivesSummary,
  getObjectiveCommitmentMeta,
  realizedBusinessValueOf,
  summarizeObjectives,
} from '../../domain/requirements/objectives';

interface PiObjectivesProps {
  piId: string;
  requirements: RequirementsDocument;
  onSelectItem: (itemId: string) => void;
  /** Adds an objective to this PI. Left out where the document has no
   * Objective type to add one of. */
  onAddObjective?: () => void;
}

/**
 * A program increment's objectives on its card: each with whether it is
 * committed or a stretch, the business value given at planning and the
 * value realized at the end, and what they add up to (see objectives.ts for
 * how). Folded by default like the sprint list beside it; the totals are on
 * the heading either way. Clicking an objective opens it.
 */
export function PiObjectives({
  piId,
  requirements,
  onSelectItem,
  onAddObjective,
}: PiObjectivesProps) {
  const [isCollapsed, setIsCollapsed] = useState(true);
  const summary = summarizeObjectives(requirements, piId);
  const count = summary.objectives.length;
  const dash = <span className="pi-objectives__none">-</span>;

  return (
    <>
      <button
        type="button"
        className="pi-card__sprints-toggle"
        onClick={() => setIsCollapsed(!isCollapsed)}
        aria-expanded={!isCollapsed}
      >
        {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
        Objectives
        <span className="pi-card__sprints-toggle-count">
          {count === 0
            ? 'none yet'
            : `${count} objective${count === 1 ? '' : 's'} · ${describeObjectivesSummary(summary)}`}
        </span>
      </button>

      {!isCollapsed && (
        <>
          {count > 0 && (
            <div className="pi-objectives" role="table" aria-label="Objectives">
              <div className="pi-objectives__row pi-objectives__row--head" role="row">
                <span role="columnheader">Objective</span>
                <span role="columnheader">Commitment</span>
                <span role="columnheader" title="Business value given at PI planning, from 1 to 10">
                  Business value
                </span>
                <span
                  role="columnheader"
                  title="Value realized, scored at the end of the PI from 0 to 10"
                >
                  Realized
                </span>
              </div>
              {summary.objectives.map((item) => {
                const commitment = getObjectiveCommitmentMeta(item.objectiveCommitment);
                const planned = businessValueOf(item);
                const realized = realizedBusinessValueOf(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="row"
                    className="pi-objectives__row"
                    onClick={() => onSelectItem(item.id)}
                    title={item.businessValueNote || 'Open this objective'}
                  >
                    <span role="cell" className="pi-objectives__title">
                      <span className="pi-objectives__id">{item.id}</span>
                      {item.title || 'Untitled'}
                    </span>
                    <span role="cell" style={{ color: commitment.color }}>
                      {commitment.label}
                    </span>
                    <span role="cell">{planned ?? dash}</span>
                    <span role="cell">{realized ?? dash}</span>
                  </button>
                );
              })}
              <div className="pi-objectives__row pi-objectives__row--total" role="row">
                <span role="cell">
                  Total
                  {summary.stretchCount > 0 && (
                    <span className="pi-objectives__total-note">
                      {' '}
                      (planned counts committed objectives only)
                    </span>
                  )}
                </span>
                <span role="cell">
                  {summary.achievedPercent === undefined
                    ? dash
                    : `${summary.achievedPercent}% achieved`}
                </span>
                <span role="cell">{summary.plannedValue}</span>
                <span role="cell">{summary.evaluatedCount > 0 ? summary.realizedValue : dash}</span>
              </div>
            </div>
          )}
          {onAddObjective && (
            <button type="button" className="pi-card__add-sprint" onClick={onAddObjective}>
              <Plus size={12} />
              Objective
            </button>
          )}
        </>
      )}
    </>
  );
}
