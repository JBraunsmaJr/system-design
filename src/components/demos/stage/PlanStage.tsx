import { formatPlanDate, formatPlanDateRange } from '../../../domain/timeline/planDates';
import type { CSSProperties } from 'react';
import { TrendChart } from '../../timeline/TrendChart';
import type { PlanFocus } from '../../../domain/demos/demoBeats';
import {
  MAX_FLAGGED_ITEMS,
  MAX_RETRO_LINES,
  type PlanDetailLine,
  type PlanFeatureRow,
  type PlanFlaggedItem,
  type PlanFeatures,
  type PlanGantt,
  type PlanLoad,
  type PlanPiSummary,
  type PlanRelease,
  type PlanRetro,
  type PlanSprintSummary,
  type PlanSummaryLine,
  type PlanTile,
  type PlanTrend,
  type PlanView,
  releaseEpicPages,
  releaseNextPages,
  releaseSecurityPages,
  releaseOverviewPages,
  retroListPages,
} from '../../../domain/demos/planViews';

export interface PlanStageProps {
  plan: PlanView;
  /** The heading: the segment's own title, or what the plan calls itself. */
  title: string;
  focus: PlanFocus | null;
  /** What the beat before this one drew attention to, when the move from
   * it is animated; null when this beat is shown as it is. */
  before?: { focus: PlanFocus | null } | null;
  /** 0 to 1 through that move. */
  progress?: number;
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

const progressOf = (row: PlanFeatureRow) =>
  row.total > 0 ? `${row.done} of ${plural(row.total, 'item')} done` : 'No work yet';

function FeatureStatus({ row }: { row: PlanFeatureRow }) {
  return (
    <span className={`demo-plan__status demo-plan__status--${row.status}`}>{row.statusLabel}</span>
  );
}

/**
 * Flagged work, a card each: what it is called, why it is flagged, and
 * where it stands - enough to follow without looking the id up elsewhere.
 */
function FlaggedCards({ items, large }: { items: PlanFlaggedItem[]; large?: boolean }) {
  return (
    <ul className={`demo-plan__flagged-items${large ? ' demo-plan__flagged-items--large' : ''}`}>
      {items.map((item) => (
        <li key={item.id} className={`demo-plan__flagged-item demo-plan__status--${item.severity}`}>
          <span className="demo-plan__flagged-head">
            <span className="demo-plan__id">{item.id}</span>
            <span className="demo-plan__name">{item.title}</span>
          </span>
          <span className="demo-plan__flagged-label">{item.label}</span>
          <span className="demo-plan__flagged-facts">{item.facts.join(' · ')}</span>
        </li>
      ))}
    </ul>
  );
}

/** One feature, with everything known about where it stands. */
function FeatureDetail({ row }: { row: PlanFeatureRow }) {
  const facts = [
    row.champions.length > 0 && `Championed by ${row.champions.join(', ')}`,
    progressOf(row),
    row.marker && `Due for ${row.marker}`,
  ].filter(Boolean);
  const hidden = row.flagged.length - MAX_FLAGGED_ITEMS;
  return (
    <div className={`demo-plan__feature demo-plan__status--${row.status}`}>
      <div className="demo-plan__feature-head">
        <FeatureStatus row={row} />
        <span className="demo-plan__id">{row.id}</span>
        <span className="demo-plan__feature-title">{row.title}</span>
      </div>
      <p className="demo-plan__feature-facts">{facts.join(' · ')}</p>
      {row.total > 0 && (
        <span className="demo-plan__feature-bar">
          <span style={{ width: percent(row.done / row.total) }} />
        </span>
      )}
      {row.note && <p className="demo-plan__feature-note">{row.note}</p>}
      {(row.calculated || row.flagged.length > 0) && (
        <section className="demo-plan__section">
          <h2 className="demo-plan__section-title">
            {row.calculated || (row.stated ? 'From the plan' : 'Why')}
          </h2>
          <FlaggedCards items={row.flagged.slice(0, MAX_FLAGGED_ITEMS)} large />
          {hidden > 0 && <p className="demo-plan__more">and {hidden} more</p>}
        </section>
      )}
    </div>
  );
}

const flaggedFocus = (focus: PlanFocus | null | undefined) =>
  focus?.type === 'flagged' ? focus : null;
const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/**
 * Where the features stand: each with its status, its champions, how far
 * along it is and a line saying why - a page of them, when there are more
 * than can be read at once, and nothing beneath them. A beat on one
 * feature shows that feature alone; a beat on a flagged one opens it where
 * it is listed, with the work flagged beneath it nested under it, a card
 * each, and quiets the others.
 *
 * Opening and closing are drawn from `progress`, not by a CSS transition:
 * a frame at any progress is what was on screen there.
 */
function FeaturesStage({
  plan,
  title,
  focus,
  before,
  progress,
}: {
  plan: PlanFeatures;
  title: string;
  focus: PlanFocus | null;
  before: { focus: PlanFocus | null } | null;
  progress: number;
}) {
  const one = focus?.type === 'row' ? plan.everyRow.find((r) => r.id === focus.id) : undefined;
  const open = flaggedFocus(focus);
  // Arriving without a move to animate, the beat is drawn finished.
  const was = before ? flaggedFocus(before.focus) : open;
  const t = before ? Math.min(1, Math.max(0, progress)) : 1;
  const detail = [
    // A segment with a title of its own still says whose features these are.
    plan.group && title !== plan.heading && plan.heading,
    plan.detail,
    plan.pages > 1 && !one && `Page ${plan.page} of ${plan.pages}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="demo-plan demo-plan--summary demo-plan--features">
      <Header title={title} detail={detail} />
      {one ? (
        <FeatureDetail row={one} />
      ) : (
        <>
          <div className="demo-plan__stats">
            {plan.counts.map((c) => (
              <span key={c.status} className={`demo-plan__stat demo-plan__status--${c.status}`}>
                <strong>{c.count}</strong>
                {c.label}
              </span>
            ))}
          </div>
          <ul className="demo-plan__features">
            {plan.rows.map((row) => {
              // How far open the feature is, and how far quieted because
              // another one is: each from where the last beat left it.
              const opened = mix(Number(was?.id === row.id), Number(open?.id === row.id), t);
              const quiet = mix(
                Number(!!was && was.id !== row.id),
                Number(!!open && open.id !== row.id),
                t,
              );
              // Which run of its flagged work. Closing shows what was open;
              // otherwise what is.
              const part =
                (open?.id === row.id ? open : was?.id === row.id ? was : null)?.part ?? 0;
              const run = row.flagged.slice(
                part * MAX_FLAGGED_ITEMS,
                (part + 1) * MAX_FLAGGED_ITEMS,
              );
              const parts = Math.ceil(row.flagged.length / MAX_FLAGGED_ITEMS);
              // Said beneath an open feature: what the plan makes of a
              // stated status, and which run of the work this is.
              const note =
                [row.calculated, parts > 1 && `Flagged work, ${part + 1} of ${parts}`]
                  .filter(Boolean)
                  .join(' · ') ||
                (row.flagged.length === 0 ? 'The plan flags no work beneath it' : '');
              return (
                <li
                  key={row.id}
                  className={`demo-plan__feature-row demo-plan__status--${row.status}${
                    open?.id === row.id ? ' is-open' : ''
                  }`}
                  style={
                    quiet > 0
                      ? { opacity: 1 - 0.55 * quiet, paddingBlock: `${mix(1.2, 0.7, quiet)}cqh` }
                      : undefined
                  }
                >
                  <div className="demo-plan__feature-line">
                    <FeatureStatus row={row} />
                    <span className="demo-plan__feature-main">
                      <span className="demo-plan__feature-name">
                        <span className="demo-plan__id">{row.id}</span>
                        <span className="demo-plan__name">{row.title}</span>
                      </span>
                      {row.why && quiet < 1 && (
                        <span
                          className="demo-plan__fold"
                          style={
                            quiet > 0
                              ? { gridTemplateRows: `${1 - quiet}fr`, opacity: 1 - quiet }
                              : undefined
                          }
                        >
                          <span className="demo-plan__feature-why">{row.why}</span>
                        </span>
                      )}
                    </span>
                    <span className="demo-plan__feature-side">
                      {row.champions.length > 0 && quiet < 1 && (
                        <span
                          className="demo-plan__fold"
                          style={
                            quiet > 0
                              ? { gridTemplateRows: `${1 - quiet}fr`, opacity: 1 - quiet }
                              : undefined
                          }
                        >
                          <span className="demo-plan__feature-who">{row.champions.join(', ')}</span>
                        </span>
                      )}
                      <span>{progressOf(row)}</span>
                    </span>
                  </div>
                  {/* Its flagged work, only while it is open. */}
                  {opened > 0 && (
                    <div
                      className="demo-plan__fold demo-plan__fold--open"
                      style={{ gridTemplateRows: `${opened}fr`, opacity: opened }}
                    >
                      <div className="demo-plan__flagged">
                        {run.length > 0 && <FlaggedCards items={run} />}
                        {note && <p className="demo-plan__flagged-note">{note}</p>}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function Tiles({ tiles }: { tiles: readonly PlanTile[] }) {
  return (
    <div className="demo-plan__tiles">
      {tiles.map((tile) => (
        <div
          key={tile.id}
          className={`demo-plan__tile${tile.tone ? ` demo-plan__tile--${tile.tone}` : ''}`}
        >
          <strong>{tile.count}</strong>
          <span className="demo-plan__tile-label">{tile.label}</span>
          {tile.points !== undefined && (
            <span className="demo-plan__tile-points">{plural(tile.points, 'pt')}</span>
          )}
        </div>
      ))}
    </div>
  );
}

const SECURITY_TONES = {
  good: 'var(--success)',
  open: 'var(--danger)',
  unknown: 'var(--warning)',
} as const;

/** A list with the stage to itself, so each line says all there is to say. */
function DetailLines({ lines }: { lines: readonly Omit<PlanDetailLine, 'note'>[] }) {
  return (
    <ul className="demo-plan__lines">
      {lines.map((line) => (
        // A vulnerability is on a line for each package it was in.
        <li key={`${line.id}|${line.detail}`} className="demo-plan__line">
          <span className="demo-plan__dot" style={{ background: line.color }} />
          <span className="demo-plan__id">{line.id}</span>
          <span className="demo-plan__name">{line.title}</span>
          <span className="demo-plan__line-note">{line.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What a release or a sprint delivered: the figures and its epics, then an epic at a
 * time with the work itself, and what comes next.
 */
function ReleaseStage({
  plan,
  title,
  focus,
}: {
  plan: PlanRelease;
  title: string;
  focus: PlanFocus | null;
}) {
  /** The page a stop is on, and what says so when there are several. */
  const pageOf = <T,>(pages: T[][]) => {
    const part = Math.min(focus?.part ?? 0, pages.length - 1);
    return {
      lines: pages[part],
      said: pages.length > 1 ? ` · Page ${part + 1} of ${pages.length}` : '',
    };
  };
  const epic = focus?.type === 'epic' ? plan.epics.find((e) => e.key === focus.id) : undefined;
  if (epic) {
    const page = pageOf(releaseEpicPages(epic));
    return (
      <div className="demo-plan demo-plan--summary demo-plan--release">
        <Header title={epic.title} detail={title} />
        <section className="demo-plan__section demo-plan__section--alone">
          <h2 className="demo-plan__section-title">
            {[epic.id, epic.count, epic.progress?.text].filter(Boolean).join(' · ')}
            {page.said}
          </h2>
          <DetailLines lines={page.lines} />
        </section>
      </div>
    );
  }
  if (focus?.type === 'security' && plan.security) {
    const { security } = plan;
    const pages = releaseSecurityPages(security);
    if (focus.id === 'resolved' && pages.resolved.length > 0) {
      const page = pageOf(pages.resolved);
      return (
        <div className="demo-plan demo-plan--summary demo-plan--release">
          <Header title="Vulnerabilities resolved" detail={title} />
          <section className="demo-plan__section demo-plan__section--alone">
            <h2 className="demo-plan__section-title">
              {security.resolvedCount} resolved
              {page.said}
            </h2>
            <DetailLines lines={page.lines} />
          </section>
        </div>
      );
    }
    if (focus.id === 'delivered' && pages.delivered.length > 0) {
      const page = pageOf(pages.delivered);
      return (
        <div className="demo-plan demo-plan--summary demo-plan--release">
          <Header title="Security work" detail={title} />
          <section className="demo-plan__section demo-plan__section--alone">
            <h2 className="demo-plan__section-title">
              {security.deliveredCount}
              {page.said}
            </h2>
            <DetailLines lines={page.lines} />
          </section>
        </div>
      );
    }
    if (focus.id === 'outstanding' && pages.packages.length > 0) {
      const page = pageOf(pages.packages);
      const hidden = security.packages.length - pages.packages.flat().length;
      return (
        <div className="demo-plan demo-plan--summary demo-plan--release">
          <Header title="Still outstanding" detail={title} />
          <section className="demo-plan__section demo-plan__section--alone">
            <h2 className="demo-plan__section-title">
              Critical and high, by package
              {page.said}
              {hidden > 0 && ` · ${hidden} more not shown`}
            </h2>
            <ul className="demo-plan__lines">
              {page.lines.map((one) => (
                <li key={one.key} className="demo-plan__line">
                  <span
                    className="demo-plan__dot"
                    style={{ background: one.isCritical ? 'var(--danger)' : 'var(--warning)' }}
                  />
                  <span className="demo-plan__id">{one.isCritical ? 'Critical' : 'High'}</span>
                  <span className="demo-plan__name">{one.name}</span>
                  <span className="demo-plan__line-note">{one.detail}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      );
    }
    const page = pageOf(pages.services);
    return (
      <div className="demo-plan demo-plan--summary demo-plan--release">
        <Header title="Security" detail={title} />
        <section className="demo-plan__section demo-plan__section--alone">
          <h2 className="demo-plan__section-title">
            {security.detail}
            {page.said}
          </h2>
          <ul className="demo-plan__lines">
            {page.lines.map((one) => (
              <li key={one.id} className="demo-plan__line">
                <span className="demo-plan__dot" style={{ background: SECURITY_TONES[one.tone] }} />
                <span className="demo-plan__id" />
                <span className="demo-plan__name">{one.name}</span>
                <span className="demo-plan__line-note">
                  {[one.stands, one.changes].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }
  if (focus?.type === 'next' && plan.next) {
    const page = pageOf(releaseNextPages(plan));
    return (
      <div className="demo-plan demo-plan--summary demo-plan--release">
        <Header
          title={`What’s next: ${plan.next.heading}`}
          detail={plan.next.detail}
          goal={plan.next.goal}
        />
        <section className="demo-plan__section demo-plan__section--alone">
          <h2 className="demo-plan__section-title">
            {plan.next.count}
            {page.said}
          </h2>
          <DetailLines lines={page.lines} />
        </section>
      </div>
    );
  }
  const page = pageOf(releaseOverviewPages(plan));
  return (
    <div className="demo-plan demo-plan--summary demo-plan--release">
      <Header title={title} detail={plan.detail + page.said} goal={plan.goal} />
      <Tiles tiles={plan.tiles} />
      {plan.empty ? (
        <p className="demo-plan__empty">{plan.empty}</p>
      ) : (
        <ul className="demo-plan__release-epics">
          {page.lines.map((one) => (
            <li key={one.key}>
              {one.id && <span className="demo-plan__id">{one.id}</span>}
              <span className="demo-plan__name">{one.title}</span>
              <strong>{one.count}</strong>
              {one.progress && (
                <>
                  <span className="demo-plan__feature-bar">
                    <span style={{ width: percent(one.progress.share) }} />
                  </span>
                  <span className="demo-plan__line-note">{one.progress.text}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A sprint or a PI looked back over: the figures, what they add up to, and
 * the tickets whose story is worth telling - added after the start, and
 * carried over. A beat on one list gives that list the stage, a page at a
 * time. The Retro tab is where reasons are given; nothing here is changed.
 */
function RetroStage({
  plan,
  title,
  focus,
}: {
  plan: PlanRetro;
  title: string;
  focus: PlanFocus | null;
}) {
  const alone = focus?.type === 'list' ? plan.lists.find((l) => l.id === focus.id) : undefined;
  const pages = alone ? retroListPages(alone) : [];
  const part = Math.min(focus?.part ?? 0, Math.max(0, pages.length - 1));
  return (
    <div className="demo-plan demo-plan--summary demo-plan--retro">
      <Header title={title} detail={plan.detail} goal={plan.goal} />
      {plan.empty ? (
        <p className="demo-plan__empty">{plan.empty}</p>
      ) : (
        <>
          <Tiles tiles={plan.tiles} />
          {alone ? (
            <section className="demo-plan__section demo-plan__section--alone">
              <h2 className="demo-plan__section-title">
                {alone.title} · {alone.lines.length}
                {pages.length > 1 && ` · Page ${part + 1} of ${pages.length}`}
              </h2>
              <DetailLines lines={pages[part] ?? []} />
            </section>
          ) : (
            <>
              <div className="demo-plan__facts">
                <p>{plan.facts}</p>
                {plan.good && <p className="demo-plan__facts--good">{plan.good}</p>}
                {plan.reasons && <p>{plan.reasons}</p>}
                {plan.note && <p className="demo-plan__facts--dim">{plan.note}</p>}
              </div>
              {plan.time.length > 0 && (
                <div className="demo-plan__time">
                  <span className="demo-plan__time-bar" aria-hidden="true">
                    {plan.time.map((entry) => (
                      <span
                        key={entry.id}
                        style={{ flexGrow: entry.share, background: entry.color }}
                      />
                    ))}
                  </span>
                  <span className="demo-plan__time-legend">
                    <span>Working days in each status</span>
                    {plan.time.map((entry) => (
                      <span key={entry.id}>
                        <span className="demo-plan__dot" style={{ background: entry.color }} />
                        {entry.label} <em>{entry.days}</em>
                      </span>
                    ))}
                  </span>
                </div>
              )}
              <div className="demo-plan__columns">
                {plan.lists.slice(0, 2).map((list) => (
                  <Lines
                    key={list.id}
                    title={list.title}
                    lines={list.lines.slice(0, MAX_RETRO_LINES)}
                    hidden={Math.max(0, list.lines.length - MAX_RETRO_LINES)}
                    empty={list.empty}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** How the last sprints or program increments went, side by side. */
function TrendStage({ plan, title }: { plan: PlanTrend; title: string }) {
  return (
    <div className="demo-plan demo-plan--summary demo-plan--trend">
      <Header title={title} detail={plan.detail} />
      <TrendChart trend={plan.trend} />
      {plan.facts && (
        <div className="demo-plan__facts">
          <p>{plan.facts}</p>
        </div>
      )}
    </div>
  );
}

/** Part of the plan, as it stands, drawn for an audience. */
export function PlanStage({ plan, title, focus, before = null, progress = 1 }: PlanStageProps) {
  if (plan.view === 'features') {
    return (
      <FeaturesStage plan={plan} title={title} focus={focus} before={before} progress={progress} />
    );
  }
  if (plan.view === 'retro') return <RetroStage plan={plan} title={title} focus={focus} />;
  if (plan.view === 'release') return <ReleaseStage plan={plan} title={title} focus={focus} />;
  if (plan.view === 'trend') return <TrendStage plan={plan} title={title} />;
  if (plan.view === 'pi') return <PiStage plan={plan} title={title} />;
  if (plan.view === 'sprint') return <SprintStage plan={plan} title={title} />;
  return <GanttStage plan={plan} title={title} focus={focus} />;
}
