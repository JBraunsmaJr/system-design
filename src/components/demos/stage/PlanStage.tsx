import type { CSSProperties } from 'react';
import type { PlanFocus } from '../../../domain/demos/demoBeats';
import {
  formatPlanDate,
  formatPlanDateRange,
  type PlanGantt,
  type PlanLoad,
  type PlanPiSummary,
  type PlanSprintSummary,
  type PlanSummaryLine,
  type PlanView,
} from '../../../domain/demos/planViews';

export interface PlanStageProps {
  plan: PlanView;
  /** The heading: the segment's own title, or what the plan calls itself. */
  title: string;
  focus: PlanFocus | null;
}

/** Past this many sprints there is no room for their names in full. */
const MANY_SPRINTS = 8;

const percent = (fraction: number) => `${(fraction * 100).toFixed(3)}%`;
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function Header({ title, detail, goal }: { title: string; detail: string; goal?: string }) {
  return (
    <header className="demo-plan__header">
      <div className="demo-plan__heading">
        <h1 className="demo-plan__title">{title}</h1>
        <span className="demo-plan__detail">{detail}</span>
      </div>
      {goal && <p className="demo-plan__goal">{goal}</p>}
    </header>
  );
}

/**
 * A Gantt chart drawn to fit the stage: every sprint shown shares the width,
 * and there are only as many rows as can be read from the back of a room.
 * Nothing on it scrolls or can be changed - the Plan tab is where that is.
 */
function GanttStage({
  plan,
  title,
  focus,
}: {
  plan: PlanGantt;
  title: string;
  focus: PlanFocus | null;
}) {
  const focusSprint = focus?.type === 'sprint' ? focus.id : null;
  const focusRow = focus?.type === 'row' ? focus.id : null;
  const lit = plan.sprints.find((s) => s.id === focusSprint);
  const notes = [
    plan.hiddenRows > 0 &&
      `and ${plural(plan.hiddenRows, `more ${plan.rowNoun}`, `more ${plan.rowNoun}s`)}`,
    plan.unscheduled > 0 && `${plural(plan.unscheduled, 'item')} not in a sprint yet`,
  ].filter(Boolean);

  return (
    <div className="demo-plan demo-plan--gantt">
      <Header title={title} detail={formatPlanDateRange(plan.startDate, plan.endDate)} />
      <div className={`demo-plan__chart${focus ? ' has-focus' : ''}`}>
        {/* Drawn behind the rows, over the time columns only. */}
        <div className="demo-plan__grid" aria-hidden="true">
          {plan.sprints.map((s) => (
            <span
              key={s.id}
              className="demo-plan__column"
              style={{ left: percent(s.start), width: percent(s.width) }}
            />
          ))}
          {lit && (
            <span
              className="demo-plan__column is-lit"
              style={{ left: percent(lit.start), width: percent(lit.width) }}
            />
          )}
          {plan.markers.map((m) => (
            <span
              key={m.id}
              className="demo-plan__marker-line"
              style={{ left: percent(m.at), borderColor: m.color }}
            />
          ))}
          {plan.today !== undefined && (
            <span className="demo-plan__today" style={{ left: percent(plan.today) }}>
              <span>Today</span>
            </span>
          )}
        </div>

        {plan.markers.length > 0 && (
          <div className="demo-plan__row demo-plan__row--markers">
            <span className="demo-plan__label demo-plan__label--dim">Markers</span>
            <div
              className="demo-plan__track"
              style={{ '--lanes': plan.markerLanes } as CSSProperties}
            >
              {plan.markers.map((m) => (
                <span
                  key={m.id}
                  className={`demo-plan__marker demo-plan__marker--${m.side}`}
                  style={{ left: percent(m.at), '--lane': m.lane, color: m.color } as CSSProperties}
                  title={`${m.name}: ${formatPlanDate(m.date)}`}
                >
                  <span className="demo-plan__diamond" />
                  <span className="demo-plan__marker-name">
                    {m.name} <em>{formatPlanDate(m.date)}</em>
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {plan.pis.length > 1 && (
          <div className="demo-plan__row demo-plan__row--band">
            <span className="demo-plan__label" />
            <div className="demo-plan__track">
              {plan.pis.map((pi) => (
                <span
                  key={pi.id}
                  className="demo-plan__pi"
                  style={{ left: percent(pi.start), width: percent(pi.width) }}
                >
                  {pi.name}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="demo-plan__row demo-plan__row--band">
          <span className="demo-plan__label demo-plan__label--dim">
            {plan.rowNoun === 'epic' ? 'Epic' : plan.rowNoun === 'item' ? 'Item' : 'Work'}
          </span>
          <div className="demo-plan__track">
            {plan.sprints.map((s) => (
              <span
                key={s.id}
                className={`demo-plan__sprint${s.id === focusSprint ? ' is-lit' : ''}`}
                style={{ left: percent(s.start), width: percent(s.width) }}
                title={`${s.name}: ${formatPlanDateRange(s.startDate, s.endDate)}`}
              >
                <span className="demo-plan__sprint-name">
                  {plan.sprints.length > MANY_SPRINTS ? s.shortName : s.name}
                </span>
                <span className="demo-plan__sprint-date">{formatPlanDate(s.startDate)}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="demo-plan__rows">
          {plan.rows.length === 0 && (
            <p className="demo-plan__empty">Nothing is scheduled in these sprints yet</p>
          )}
          {plan.rows.map((row) => {
            const dimmed =
              (focusRow !== null && focusRow !== row.id) ||
              (focusSprint !== null && !row.sprintIds.includes(focusSprint));
            const share = row.total > 0 ? row.done / row.total : 0;
            return (
              <div
                key={row.id}
                className={`demo-plan__row demo-plan__row--item${dimmed ? ' is-dimmed' : ''}${
                  focusRow === row.id ? ' is-lit' : ''
                }`}
              >
                <span className="demo-plan__label">
                  <span className="demo-plan__id" style={{ color: row.color }}>
                    {row.id}
                  </span>
                  <span className="demo-plan__name">{row.title}</span>
                </span>
                <div className="demo-plan__track">
                  <span
                    className={`demo-plan__bar${row.openEnded ? ' is-open-ended' : ''}`}
                    style={
                      {
                        left: percent(row.start),
                        width: percent(row.width),
                        '--bar': row.color,
                      } as CSSProperties
                    }
                  >
                    <span className="demo-plan__bar-done" style={{ width: percent(share) }} />
                    {row.kind === 'epic' && row.total > 0 && (
                      <span className="demo-plan__bar-text">
                        {row.done} / {row.total} done
                      </span>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {notes.length > 0 && <p className="demo-plan__note">{notes.join(' · ')}</p>}
    </div>
  );
}

function Lines({
  title,
  lines,
  hidden,
  empty,
}: {
  title: string;
  lines: PlanSummaryLine[];
  hidden: number;
  empty: string;
}) {
  return (
    <section className="demo-plan__section">
      <h2 className="demo-plan__section-title">{title}</h2>
      {lines.length === 0 ? (
        <p className="demo-plan__empty">{empty}</p>
      ) : (
        <ul className="demo-plan__lines">
          {lines.map((line) => (
            <li key={line.id} className="demo-plan__line">
              <span className="demo-plan__dot" style={{ background: line.color }} />
              <span className="demo-plan__id">{line.id}</span>
              <span className="demo-plan__name">{line.title}</span>
              {line.note && <span className="demo-plan__line-note">{line.note}</span>}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="demo-plan__more">and {hidden} more</p>}
    </section>
  );
}

/** Planned against capacity, with what is done filled in. */
function Load({ load }: { load: PlanLoad }) {
  const scale = Math.max(load.planned, load.capacity, 1);
  const over = load.capacity > 0 && load.planned > load.capacity;
  return (
    <div className={`demo-plan__load${over ? ' is-over' : ''}`}>
      <span className="demo-plan__load-name">
        {load.name} <em>{load.dates}</em>
      </span>
      <span className="demo-plan__meter">
        <span className="demo-plan__meter-planned" style={{ width: percent(load.planned / scale) }}>
          <span
            className="demo-plan__meter-done"
            style={{ width: percent(load.planned > 0 ? load.done / load.planned : 0) }}
          />
        </span>
        {load.capacity > 0 && (
          <span
            className="demo-plan__meter-capacity"
            style={{ left: percent(load.capacity / scale) }}
          />
        )}
      </span>
      <span className="demo-plan__load-text">
        {load.capacity > 0
          ? `${load.planned} of ${load.capacity} pts`
          : `${plural(load.planned, 'pt')} planned`}
      </span>
    </div>
  );
}

function PiStage({ plan, title }: { plan: PlanPiSummary; title: string }) {
  return (
    <div className="demo-plan demo-plan--summary">
      <Header title={title} detail={plan.dates} goal={plan.goal} />
      <div className="demo-plan__columns">
        <div className="demo-plan__column-stack">
          <Lines
            title="Objectives"
            lines={plan.objectives}
            hidden={plan.hiddenObjectives}
            empty="No objectives for this PI yet"
          />
          {plan.objectivesTotal && <p className="demo-plan__total">{plan.objectivesTotal}</p>}
        </div>
        <div className="demo-plan__column-stack">
          <section className="demo-plan__section">
            <h2 className="demo-plan__section-title">Planned against capacity</h2>
            {plan.sprints.map((load) => (
              <Load key={load.id} load={load} />
            ))}
          </section>
          {plan.markers.length > 0 && (
            <section className="demo-plan__section">
              <h2 className="demo-plan__section-title">Markers</h2>
              <ul className="demo-plan__lines">
                {plan.markers.map((m) => (
                  <li key={m.id} className="demo-plan__line">
                    <span className="demo-plan__diamond" style={{ color: m.color }} />
                    <span className="demo-plan__name">{m.name}</span>
                    <span className="demo-plan__line-note">{m.date}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function SprintStage({ plan, title }: { plan: PlanSprintSummary; title: string }) {
  return (
    <div className="demo-plan demo-plan--summary">
      <Header title={title} detail={`${plan.piName} · ${plan.dates}`} goal={plan.goal} />
      <div className="demo-plan__stats">
        <span className="demo-plan__stat">
          <strong>
            {plan.doneCount} of {plan.total}
          </strong>
          items done
        </span>
        <span className="demo-plan__stat demo-plan__stat--wide">
          <Load load={plan.load} />
        </span>
      </div>
      <div className="demo-plan__columns">
        <Lines
          title="Done"
          lines={plan.done}
          hidden={plan.hiddenDone}
          empty="Nothing is done yet"
        />
        <Lines
          title={plan.over ? 'Carried over' : 'Still to do'}
          lines={plan.remaining}
          hidden={plan.hiddenRemaining}
          empty={plan.total === 0 ? 'Nothing is planned into this sprint' : 'Everything is done'}
        />
      </div>
    </div>
  );
}

/** Part of the plan, as it stands, drawn for an audience. */
export function PlanStage({ plan, title, focus }: PlanStageProps) {
  if (plan.view === 'pi') return <PiStage plan={plan} title={title} />;
  if (plan.view === 'sprint') return <SprintStage plan={plan} title={title} />;
  return <GanttStage plan={plan} title={title} focus={focus} />;
}
