/**
 * How the last sprints, or program increments, went side by side: what was
 * committed to and what was finished in each.
 *
 * Every figure is the retrospective's own (retrospective.ts), so the two can
 * never disagree. What was not recorded is not shown as nothing: a sprint
 * from before changes were recorded says so, and is left out of the average,
 * as is one still running. About the team's work, never about who did it.
 *
 * Pure: no React, no store.
 */
import type { ProgramIncrement } from './programIncrements.ts';
import {
  computeRetrospective,
  isoDateOf,
  type RetroCount,
  type RetroScope,
  retroScopes,
  type RetroSources,
  type RetroState,
  startOfDay,
} from './retrospective.ts';

export type TrendKind = RetroScope['kind'];

/** How many are shown when nobody says. */
export const DEFAULT_TREND_LENGTH = 6;
export const TREND_LENGTHS: readonly number[] = [4, 6, 8, 12];

export interface TrendEntry {
  scope: RetroScope;
  state: RetroState;
  /** 'none': no work was planned into it. 'unrecorded': there was, and
   * nothing about it was recorded before it ended. */
  known: 'yes' | 'none' | 'unrecorded';
  committed: RetroCount;
  done: RetroCount;
}

export interface Trend {
  kind: TrendKind;
  /** Oldest first. */
  entries: TrendEntry[];
  /** Points, unless nothing shown has any: then tickets are counted. */
  unit: 'points' | 'tickets';
  /** Over the finished ones that were recorded; null when there are none. */
  average: { committed: number; done: number; over: number } | null;
}

/** One entry's figure in the unit the trend is told in. */
export const trendValue = (trend: Pick<Trend, 'unit'>, count: RetroCount): number =>
  trend.unit === 'points' ? count.points : count.count;

export function computeTrend(
  kind: TrendKind,
  programIncrements: readonly ProgramIncrement[],
  sources: RetroSources,
  length = DEFAULT_TREND_LENGTH,
): Trend {
  const today = isoDateOf(sources.now);
  const begun = retroScopes(programIncrements)
    .filter((scope) => scope.kind === kind && scope.startDate <= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(-Math.max(1, length));

  const entries = begun.map((scope): TrendEntry => {
    const retro = computeRetrospective(scope, sources);
    const endMs = startOfDay(scope.endDate) + 24 * 60 * 60 * 1000;
    const isRecorded = retro.tickets.some((ticket) =>
      ticket.item.history?.some((entry) => Date.parse(entry.at) < endMs),
    );
    return {
      scope,
      state: retro.state,
      known: retro.tickets.length === 0 ? 'none' : isRecorded ? 'yes' : 'unrecorded',
      committed: retro.committed,
      done: retro.done,
    };
  });

  const known = entries.filter((entry) => entry.known === 'yes');
  const unit = known.some((entry) => entry.committed.points > 0 || entry.done.points > 0)
    ? 'points'
    : 'tickets';
  const finished = known.filter((entry) => entry.state === 'finished');
  const mean = (of: (entry: TrendEntry) => RetroCount) =>
    finished.reduce((sum, entry) => sum + trendValue({ unit }, of(entry)), 0) / finished.length;
  return {
    kind,
    entries,
    unit,
    average:
      finished.length > 0
        ? {
            committed: mean((entry) => entry.committed),
            done: mean((entry) => entry.done),
            over: finished.length,
          }
        : null,
  };
}
