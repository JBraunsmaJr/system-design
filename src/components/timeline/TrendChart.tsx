import type { CSSProperties } from 'react';
import { formatPlanDateRange } from '../../domain/timeline/planDates';
import { type Trend, type TrendEntry, trendValue } from '../../domain/timeline/trend';

interface TrendChartProps {
  trend: Trend;
  /** The one looked at elsewhere on the page. */
  selectedId?: string;
  onSelect?: (scopeId: string) => void;
}

const UNKNOWN = { none: 'No work', unrecorded: 'Not recorded' };
const amount = (value: number) => String(Math.round(value * 10) / 10);

/**
 * What was committed to and finished, sprint by sprint or PI by PI (trend.ts).
 * Sized in ems, so that it is the same chart on the Retro tab and, from
 * across a room, on a demo's stage.
 */
export function TrendChart({ trend, selectedId, onSelect }: TrendChartProps) {
  const { entries, unit, average } = trend;
  const top = Math.max(
    1,
    ...entries.flatMap((entry) =>
      entry.known === 'yes'
        ? [trendValue(trend, entry.committed), trendValue(trend, entry.done)]
        : [],
    ),
  );
  const height = (value: number) => `${(value / top) * 100}%`;
  const unitOf = (value: number) =>
    unit === 'points' ? (value === 1 ? 'pt' : 'pts') : value === 1 ? 'ticket' : 'tickets';

  const said = (entry: TrendEntry) => {
    const { name, piName, startDate, endDate } = entry.scope;
    const committed = trendValue(trend, entry.committed);
    const done = trendValue(trend, entry.done);
    const what =
      entry.known === 'yes'
        ? `${amount(committed)} ${unitOf(committed)} committed, ${amount(done)} finished${entry.state === 'running' ? ' so far' : ''}`
        : UNKNOWN[entry.known];
    return `${piName ? `${piName}: ` : ''}${name}, ${formatPlanDateRange(startDate, endDate)}. ${what}`;
  };

  return (
    <div className="trend-chart">
      <div className="trend-chart__legend">
        <span>
          <span className="trend-chart__key trend-chart__key--committed" />
          Committed
        </span>
        <span>
          <span className="trend-chart__key trend-chart__key--done" />
          Finished
        </span>
        {average && (
          <span>
            <span className="trend-chart__key trend-chart__key--average" />
            Average finished {amount(average.done)}
          </span>
        )}
        <span className="trend-chart__unit">In {unit}</span>
      </div>
      <ol
        className="trend-chart__columns"
        style={average ? ({ '--average': height(average.done) } as CSSProperties) : undefined}
      >
        {entries.map((entry, index) => {
          const { id, name, piName } = entry.scope;
          const isNewPi = piName !== undefined && piName !== entries[index - 1]?.scope.piName;
          const body = (
            <>
              <span className="trend-chart__plot">
                {average && <span className="trend-chart__average" />}
                {entry.known === 'yes' ? (
                  <span className="trend-chart__bars">
                    {(['committed', 'done'] as const).map((which) => {
                      const value = trendValue(trend, entry[which]);
                      return (
                        <span
                          key={which}
                          className={`trend-chart__bar trend-chart__bar--${which}`}
                          style={{ height: height(value) }}
                        >
                          <span className="trend-chart__value">{amount(value)}</span>
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  <span className="trend-chart__unknown">{UNKNOWN[entry.known]}</span>
                )}
              </span>
              <span className="trend-chart__name">{name}</span>
              <span className="trend-chart__detail">
                {entry.state === 'running' ? 'In progress' : isNewPi ? piName : ' '}
              </span>
            </>
          );
          return (
            <li key={id} className={entry.state === 'running' ? 'is-running' : undefined}>
              {onSelect ? (
                <button
                  type="button"
                  title={said(entry)}
                  aria-label={said(entry)}
                  aria-current={id === selectedId ? 'true' : undefined}
                  onClick={() => onSelect(id)}
                >
                  {body}
                </button>
              ) : (
                <div title={said(entry)}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
