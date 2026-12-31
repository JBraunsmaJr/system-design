import { Fragment, useRef } from 'react';
import type { TimelineBeat } from '../../../domain/demos/demoBeats';
import { hasBegun, type TimelineEntry } from '../../../domain/demos/timelineEntries';
import { useFitToStage } from './useFitToStage';

/** The year beside an entry: only where it changes. */
function yearShown(entries: readonly TimelineEntry[], index: number): number | null {
  const { year } = entries[index];
  const before = entries.slice(0, index).findLast((entry) => entry.year !== null);
  return year === before?.year ? null : year;
}

/**
 * A page of a timeline: dates down the side, what happened beside them. The
 * entries are evenly spaced, whatever the time between them.
 */
export function TimelineStage({
  beat,
  onFit,
}: {
  beat: TimelineBeat;
  onFit?: (fits: boolean) => void;
}) {
  const { segment, shown, active, todayAt, today } = beat;
  const { entries, page, pages } = shown;
  const ref = useRef<HTMLDivElement>(null);
  useFitToStage(ref, shown, onFit);
  const title = segment.title.trim();
  return (
    <div ref={ref} className="demo-timeline">
      {(title || pages > 1) && (
        <header className="demo-timeline__header">
          <h1 className="demo-slide__title">{title}</h1>
          {pages > 1 && (
            <span className="demo-timeline__page">
              {page} of {pages}
            </span>
          )}
        </header>
      )}
      <ol
        className="demo-timeline__entries"
        style={{
          gridTemplateRows: entries
            .map((_, i) => (i === todayAt ? 'auto minmax(auto, 1fr)' : 'minmax(auto, 1fr)'))
            .join(' '),
          // A few entries keep together rather than spread over the slide.
          maxHeight: `${entries.length * 17}cqh`,
        }}
      >
        {entries.map((entry, i) => {
          const begun = today ? hasBegun(entry, today) : true;
          const state = [
            active !== null && active !== i ? ' is-dim' : '',
            active === i ? ' is-active' : '',
            begun === null ? ' is-undated' : begun ? '' : ' is-ahead',
          ].join('');
          return (
            <Fragment key={i}>
              {i === todayAt && (
                <li className="demo-timeline__today">
                  <span>Today</span>
                </li>
              )}
              <li className={`demo-timeline__entry${state}`}>
                <span className="demo-timeline__year">{yearShown(entries, i)}</span>
                <span className="demo-timeline__when">{entry.when}</span>
                <span className="demo-timeline__dot" aria-hidden="true" />
                <span className="demo-timeline__text" data-fit>
                  {entry.text}
                </span>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}
