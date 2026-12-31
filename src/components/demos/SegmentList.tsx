import {
  CalendarClock,
  CalendarRange,
  Code2,
  GripVertical,
  Image as ImageIcon,
  Presentation,
  Route,
  TriangleAlert,
} from 'lucide-react';
import type { Scenario } from '../../domain/canvas/types';
import {
  type DemoBeat,
  isMissingReference,
  segmentDisplayTitle,
} from '../../domain/demos/demoBeats';
import {
  type DemoSegment,
  type DemoSegmentKind,
  SEGMENT_KIND_LABELS,
} from '../../domain/demos/demoTypes';
import type { PlanSources } from '../../domain/demos/planViews';
import { useDragReorder } from './useDragReorder';

const KIND_ICONS: Record<DemoSegmentKind, typeof Code2> = {
  scenario: Route,
  slide: Presentation,
  code: Code2,
  image: ImageIcon,
  plan: CalendarRange,
  timeline: CalendarClock,
};

export interface SegmentListProps {
  segments: readonly DemoSegment[];
  beats: readonly DemoBeat[];
  scenarios: readonly Scenario[];
  plan: PlanSources;
  activeSegmentId: string | null;
  readOnly: boolean;
  onSelect: (segmentId: string) => void;
  /** Moves a segment so that it ends up at index `to`. */
  onMove: (segmentId: string, to: number) => void;
}

/**
 * A demo's segments in playing order. Choosing one opens it; dragging one
 * (or Alt+Up / Alt+Down on it) changes the order.
 */
export function SegmentList({
  segments,
  beats,
  scenarios,
  plan,
  activeSegmentId,
  readOnly,
  onSelect,
  onMove,
}: SegmentListProps) {
  const { listRef, itemProps, rowState, dragging } = useDragReorder({
    count: segments.length,
    disabled: readOnly,
    onMove: (from, to) => {
      const moved = segments[from];
      if (moved) onMove(moved.id, to);
    },
  });

  return (
    <ol ref={listRef} className={`demos-segments${dragging ? ' is-reordering' : ''}`}>
      {segments.map((s, i) => {
        const Icon = KIND_ICONS[s.kind];
        const count = beats.filter((b) => b.segmentId === s.id).length;
        const broken = beats.some((b) => b.segmentId === s.id && isMissingReference(b));
        return (
          <li key={s.id} className={`demos-segments__row${rowState(i)}`}>
            <button
              type="button"
              className={`demos-segment${s.id === activeSegmentId ? ' is-active' : ''}`}
              onClick={() => onSelect(s.id)}
              aria-current={s.id === activeSegmentId ? 'true' : undefined}
              aria-keyshortcuts={readOnly ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
              title={readOnly ? undefined : 'Drag to reorder, or press Alt+Up / Alt+Down'}
              {...itemProps(i)}
            >
              {/* Says the row can be dragged. The whole row is the handle;
                  this is where the eye and the hand look for one. */}
              {!readOnly && segments.length > 1 && (
                <GripVertical size={14} className="demos-segment__grip" aria-hidden="true" />
              )}
              <Icon size={14} aria-hidden="true" />
              <span className="demos-segment__text">
                <span className="demos-segment__title">
                  {segmentDisplayTitle(s, scenarios, i, plan)}
                </span>
                <span className="demos-segment__meta">
                  {SEGMENT_KIND_LABELS[s.kind]}
                  {count > 1 && ` · ${count} beats`}
                </span>
              </span>
              {broken && (
                <TriangleAlert
                  size={13}
                  className="demos-segment__broken"
                  aria-label="Points at something that no longer exists"
                />
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
