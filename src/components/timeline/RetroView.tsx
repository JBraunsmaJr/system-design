import { formatPlanDate } from '../../domain/timeline/planDates';
import { useMemo, useState } from 'react';
import { CornerUpLeft } from 'lucide-react';
import {
  LATE_REASONS,
  type LateReason,
  lateReasonLabel,
} from '../../domain/requirements/itemHistory';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { type ProgramIncrement, todayISO } from '../../domain/timeline/programIncrements';
import {
  computeRetrospective,
  defaultRetroScope,
  formatRetroDays,
  type RetroCount,
  type RetroStatusTime,
  type RetroTicket,
  retroScopes,
} from '../../domain/timeline/retrospective';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from '../../domain/timeline/teamTypes';
import { FilterMenu } from '../requirements/FilterMenu';
import { StatusIcon } from '../requirements/StatusIcon';
import { computeTrend } from '../../domain/timeline/trend';
import { describeTrend } from '../../domain/demos/planViews';
import { TrendChart } from './TrendChart';

interface RetroViewProps {
  programIncrements: readonly ProgramIncrement[];
  requirements: RequirementsDocument;
  team?: TeamDocument;
  onSelectItem: (itemId: string) => void;
  /** Says why an item was added late, or with no reason takes that back. */
  /** Left out where the plan cannot be changed. */
  onSetReason?: (itemId: string, entryId: string, reason: LateReason | undefined) => void;
}

/** The day an instant fell on, here. */
const shortInstant = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const points = (n: number): string => `${n} ${n === 1 ? 'pt' : 'pts'}`;
const tickets = (n: number): string => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

const STATE_TEXT = { upcoming: 'Not started', running: 'In progress', finished: 'Finished' };

/** Working days per status as one bar, each status its own color. */
function TimeBar({ time }: { time: readonly RetroStatusTime[] }) {
  const total = time.reduce((sum, entry) => sum + entry.days, 0);
  if (total <= 0) return null;
  const text = time
    .map((entry) => `${entry.status.label} ${formatRetroDays(entry.days)}d`)
    .join(' · ');
  return (
    <span className="retro-time" title={`Working days: ${text}`}>
      <span className="retro-time__bar" aria-hidden="true">
        {time.map((entry) => (
          <span
            key={entry.status.id}
            style={{ flexGrow: entry.days, background: entry.status.color }}
          />
        ))}
      </span>
      <span className="retro-time__text">{text}</span>
    </span>
  );
}

function Tile({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: RetroCount;
  hint: string;
  tone?: 'good' | 'watch';
}) {
  return (
    <div className={`retro-tile${tone ? ` retro-tile--${tone}` : ''}`} title={hint}>
      <span className="retro-tile__value">{value.count}</span>
      <span className="retro-tile__label">{label}</span>
      <span className="retro-tile__points">{points(value.points)}</span>
    </div>
  );
}

/**
 * Plan > Retro: what happened to a sprint's, or a program increment's, work
 * between its start and its end (retrospective.ts). About the work, never
 * about who did it.
 */
export function RetroView({
  programIncrements,
  requirements,
  team = EMPTY_TEAM_DOCUMENT,
  onSelectItem,
  onSetReason,
}: RetroViewProps) {
  const [today] = useState(todayISO);
  const [now] = useState(() => Date.now());
  const scopes = useMemo(() => retroScopes(programIncrements), [programIncrements]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const scope = scopes.find((s) => s.id === chosenId) ?? defaultRetroScope(scopes, today);
  const retro = useMemo(
    () => (scope ? computeRetrospective(scope, { requirements, team, now }) : null),
    [scope, requirements, team, now],
  );
  // The same kind as is looked at: sprints, or program increments for a
  // longer view.
  const kind = scope?.kind ?? 'sprint';
  const trend = useMemo(
    () => computeTrend(kind, programIncrements, { requirements, team, now }),
    [kind, programIncrements, requirements, team, now],
  );

  if (!scope || !retro) {
    return (
      <div className="features retro">
        <p className="features__empty">
          A retrospective looks back over a sprint. Add a program increment with sprints on the
          Board, and it shows here what was committed to, what changed and where time went.
        </p>
      </div>
    );
  }

  const row = (ticket: RetroTicket, extra?: React.ReactNode) => (
    <li key={ticket.item.id} className="feature-row retro-row">
      <div className="feature-row__main">
        <button
          type="button"
          className="feature-row__title"
          onClick={() => onSelectItem(ticket.item.id)}
        >
          <span className="feature-row__id">{ticket.item.id}</span>
          {ticket.item.title || 'Untitled'}
        </button>
        {extra}
        <span
          className="feature-status retro-row__status"
          style={{ '--status': ticket.statusAtEnd.color } as React.CSSProperties}
        >
          <StatusIcon category={ticket.statusAtEnd.category} size={11} />
          {ticket.statusAtEnd.label}
        </span>
      </div>
      <div className="feature-row__progress">
        <span>{points(ticket.pointsAtEnd ?? ticket.item.points ?? 0)}</span>
        {ticket.pointsAtStart !== undefined &&
          ticket.pointsAtEnd !== undefined &&
          ticket.pointsAtStart !== ticket.pointsAtEnd && (
            <span title="The estimate changed after the start">
              was {points(ticket.pointsAtStart)}
            </span>
          )}
        {ticket.addedAt && <span>added {shortInstant(ticket.addedAt)}</span>}
        {ticket.removedAt && <span>removed {shortInstant(ticket.removedAt)}</span>}
        {ticket.startedEarly && <span>started early</span>}
        {ticket.returns > 0 && (
          <span className="retro-row__returns" title="Times it went backward through the workflow">
            <CornerUpLeft size={11} aria-hidden="true" />
            sent back {ticket.returns === 1 ? 'once' : `${ticket.returns} times`}
          </span>
        )}
        <TimeBar time={ticket.time} />
      </div>
    </li>
  );

  const reasonMenu = (ticket: RetroTicket) =>
    !ticket.addedEntryId ? null : onSetReason ? (
      <FilterMenu
        single
        label="Reason"
        anyText="No reason given"
        clearText="No reason given"
        options={LATE_REASONS.map((r) => ({ value: r.id, label: r.label, detail: r.description }))}
        selected={ticket.reason ? [ticket.reason] : []}
        onToggle={(value) =>
          onSetReason(
            ticket.item.id,
            ticket.addedEntryId!,
            value === ticket.reason ? undefined : (value as LateReason),
          )
        }
        onClear={() => onSetReason(ticket.item.id, ticket.addedEntryId!, undefined)}
      />
    ) : (
      ticket.reason && <span>{LATE_REASONS.find((r) => r.id === ticket.reason)?.label}</span>
    );

  const section = (
    id: string,
    title: string,
    hint: string,
    list: RetroTicket[],
    extra?: (ticket: RetroTicket) => React.ReactNode,
  ) =>
    list.length > 0 && (
      <section className="retro-section" data-section={id}>
        <h3 className="features__group-title">
          {title} <span className="retro-section__count">{list.length}</span>
        </h3>
        <p className="retro-section__hint">{hint}</p>
        <ul className="features__list retro-list">
          {list.map((ticket) => row(ticket, extra?.(ticket)))}
        </ul>
      </section>
    );

  const stayed = retro.tickets.filter((t) => t.removedAt === undefined);
  const added = retro.tickets.filter((t) => t.addedAt !== undefined);
  const finished = retro.state === 'finished';
  const totalDays = retro.timeByStatus.reduce((sum, entry) => sum + entry.days, 0);
  const noun = scope.kind === 'pi' ? 'program increment' : 'sprint';

  return (
    <div className="features retro">
      <div className="features__toolbar">
        <FilterMenu
          single
          label="Looking at"
          options={scopes.map((s) => ({
            value: s.id,
            label: s.kind === 'pi' ? s.name : `${s.piName}: ${s.name}`,
            detail: `${formatPlanDate(s.startDate)} to ${formatPlanDate(s.endDate)}`,
          }))}
          selected={[scope.id]}
          onToggle={(id) => setChosenId(id)}
          onClear={() => setChosenId(null)}
          clearText={null}
        />
        <span className="retro__dates" role="status">
          {formatPlanDate(scope.startDate)} to {formatPlanDate(scope.endDate)} ·{' '}
          {STATE_TEXT[retro.state]}
        </span>
      </div>

      <div className="features__scroll">
        <div className="retro__body">
          {!retro.hasHistory && retro.tickets.length > 0 && (
            <p className="retro__note">
              Nothing has been recorded for this {noun} yet. Changes are recorded from now on, so
              what is in it counts as committed and is shown as it stands today.
            </p>
          )}
          {retro.tickets.length === 0 && (
            <p className="features__empty">No work was planned into this {noun}.</p>
          )}

          {retro.tickets.length > 0 && (
            <>
              <div className="retro-tiles">
                <Tile
                  label="Committed"
                  value={retro.committed}
                  hint={`In the ${noun} by the end of its first day`}
                />
                <Tile
                  label="Added after the start"
                  value={retro.added}
                  hint="Came in after the first day"
                  tone={retro.added.count > 0 ? 'watch' : undefined}
                />
                <Tile label="Removed" value={retro.removed} hint="Taken out before the end" />
                <Tile
                  label="Done"
                  value={retro.done}
                  hint="Finished, and still in it at the end"
                  tone="good"
                />
                <Tile
                  label={finished ? 'Carried over' : 'Still open'}
                  value={
                    finished
                      ? retro.carriedOver
                      : {
                          count: stayed.filter((t) => t.outcome === 'open').length,
                          points: stayed
                            .filter((t) => t.outcome === 'open')
                            .reduce((sum, t) => sum + (t.pointsAtEnd ?? t.item.points ?? 0), 0),
                        }
                  }
                  hint={
                    finished ? `Still open when the ${noun} ended` : 'Not yet finished or dropped'
                  }
                  tone={finished && retro.carriedOver.count > 0 ? 'watch' : undefined}
                />
                <Tile label="Dropped" value={retro.dropped} hint="Closed without being finished" />
                {retro.deprioritized.count > 0 && (
                  <Tile
                    label="Deprioritized"
                    value={retro.deprioritized}
                    hint={`Set aside while it was in the ${noun}`}
                    tone="watch"
                  />
                )}
              </div>

              <p className="retro__line">
                <strong>{points(retro.pointsAtStart)}</strong> at the start,{' '}
                <strong>{points(retro.pointsAtEnd)}</strong>{' '}
                {finished ? 'at the end' : 'as of today'}
                {retro.reestimated > 0 &&
                  ` · ${tickets(retro.reestimated)} re-estimated after the start`}
              </p>

              {(retro.addedAndDone.count > 0 || retro.startedEarly.count > 0) && (
                <p className="retro__line retro__line--good">
                  {[
                    retro.addedAndDone.count > 0 &&
                      `${tickets(retro.addedAndDone.count)} added and finished within the ${noun}`,
                    retro.startedEarly.count > 0 &&
                      `${tickets(retro.startedEarly.count)} started before it began`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}

              {trend.entries.filter((entry) => entry.known === 'yes').length > 1 && (
                <section className="retro-section" data-section="trend">
                  <h3 className="features__group-title">
                    {kind === 'pi' ? 'Program increments over time' : 'Sprints over time'}
                  </h3>
                  <p className="retro-section__hint">{describeTrend(trend)}</p>
                  <TrendChart trend={trend} selectedId={scope.id} onSelect={setChosenId} />
                </section>
              )}

              {totalDays > 0 && (
                <section className="retro-section" data-section="time">
                  <h3 className="features__group-title">Where time went</h3>
                  <p className="retro-section__hint">
                    Working days in each status, across every ticket. Assignee&apos;s time off is
                    automatically accounted for.
                  </p>
                  <ul className="retro-stages">
                    {retro.timeByStatus.map((entry) => (
                      <li key={entry.status.id} className="retro-stage">
                        <span className="retro-stage__label">
                          <StatusIcon category={entry.status.category} size={12} />
                          {entry.status.label}
                        </span>
                        <span className="retro-stage__track">
                          <span
                            className="retro-stage__fill"
                            style={{
                              width: `${(entry.days / totalDays) * 100}%`,
                              background: entry.status.color,
                            }}
                          />
                        </span>
                        <span className="retro-stage__days">
                          {formatRetroDays(entry.days)} {entry.days === 1 ? 'day' : 'days'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {added.length > 0 && (
                <p className="retro__reasons" data-section="reasons">
                  Why work was added:{' '}
                  {retro.reasons
                    .map((entry) => `${lateReasonLabel(entry.reason)} ${entry.count}`)
                    .join(' · ')}
                </p>
              )}
              {section(
                'added',
                'Added after the start',
                'Say why, now or later. It is never required.',
                added,
                reasonMenu,
              )}
              {section(
                'deprioritized',
                'Deprioritized',
                finished
                  ? `Set aside while it was in the ${noun}.`
                  : `Set aside. What is still in the ${noun} can be moved off it on the Board.`,
                retro.tickets.filter((t) => t.deprioritized !== undefined),
                (ticket) => (
                  <span className="retro-row__aside">
                    {ticket.deprioritized!.label}
                    {ticket.deprioritized!.at && ` · ${shortInstant(ticket.deprioritized!.at)}`}
                  </span>
                ),
              )}
              {section(
                'carried',
                finished ? 'Carried over' : 'Still open',
                finished ? `Still open when the ${noun} ended.` : 'Not yet finished.',
                stayed.filter((t) => t.outcome === 'open' && t.addedAt === undefined),
              )}
              {section(
                'removed',
                'Removed',
                'Taken out before the end.',
                retro.tickets.filter((t) => t.removedAt !== undefined && t.addedAt === undefined),
              )}
              {section(
                'done',
                'Done',
                'Finished.',
                stayed.filter((t) => t.outcome === 'done' && t.addedAt === undefined),
              )}
              {section(
                'dropped',
                'Dropped',
                'Closed without being finished.',
                stayed.filter((t) => t.outcome === 'dropped' && t.addedAt === undefined),
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
