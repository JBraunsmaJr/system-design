import { useLayoutEffect, useRef, useState } from 'react';
import type { BreakdownEdge } from '../../../domain/timeline/breakdown';

interface Point {
  x: number;
  y: number;
}

const CORNER = 7;
/** Half the room between two rows (breakdown.css), where a line passes cards. */
const BETWEEN_ROWS = 6;

/** A line along right angles, its corners rounded. */
function roundedPath(points: readonly Point[]): string {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [before, at, after] = [points[i - 1], points[i], points[i + 1]];
    const into = Math.hypot(at.x - before.x, at.y - before.y);
    const out = Math.hypot(after.x - at.x, after.y - at.y);
    const r = Math.min(CORNER, into / 2, out / 2);
    if (r < 0.5) {
      d += `L${at.x} ${at.y}`;
      continue;
    }
    const from = {
      x: at.x - ((at.x - before.x) / into) * r,
      y: at.y - ((at.y - before.y) / into) * r,
    };
    const to = { x: at.x + ((after.x - at.x) / out) * r, y: at.y + ((after.y - at.y) / out) * r };
    d += `L${from.x} ${from.y}Q${at.x} ${at.y} ${to.x} ${to.y}`;
  }
  const last = points[points.length - 1];
  return `${d}L${last.x} ${last.y}`;
}

/** From the right of one card to the left of another. `lane` keeps lines
 * that share a gap between columns apart. */
function route(from: DOMRect, to: DOMRect, gap: number, lane: number): string {
  const start = { x: from.right, y: from.top + from.height / 2 };
  const end = { x: to.left - 2, y: to.top + to.height / 2 };
  const shift = ((lane % 5) - 2) * 5;
  const leave = start.x + gap / 2 + shift;
  const isNext = end.x > start.x && end.x - start.x <= gap + 2;
  if (isNext) {
    return Math.abs(start.y - end.y) < 1
      ? roundedPath([start, end])
      : roundedPath([start, { x: leave, y: start.y }, { x: leave, y: end.y }, end]);
  }
  // Past other cards, or back: along the gap above the row it goes to.
  const arrive = end.x - gap / 2 + shift;
  const across = to.top - BETWEEN_ROWS;
  return roundedPath([
    start,
    { x: leave, y: start.y },
    { x: leave, y: across },
    { x: arrive, y: across },
    { x: arrive, y: end.y },
    end,
  ]);
}

export interface BreakdownLinesProps {
  edges: readonly BreakdownEdge[];
  /** Something that is another whenever the cards may have moved. */
  layout: unknown;
  /** Lines between epics are drawn only for the chain, except problems. */
  hideCrossing: boolean;
  /** The gap between two columns, in pixels. */
  gap: number;
  /** The items whose lines stand out. */
  chain: ReadonlySet<string> | null;
}

const RANK = { done: 0, waiting: 1, problem: 2 } as const;

/**
 * The lines from each blocker to what waits on it, drawn over the element
 * this is put in, which has the cards. They are laid out by the browser, so
 * they are measured where they are, and again whenever what they are in
 * changes size - but not when only which lines show, or stand out, changes.
 */
export function BreakdownLines({ edges, layout, hideCrossing, gap, chain }: BreakdownLinesProps) {
  const [paths, setPaths] = useState<ReadonlyMap<string, string>>(new Map());
  const svgRef = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    const content = svgRef.current?.parentElement;
    if (!content) return;
    const measure = () => {
      const origin = content.getBoundingClientRect();
      const cards = new Map<string, DOMRect>();
      for (const card of content.querySelectorAll<HTMLElement>('[data-breakdown-item]')) {
        const box = card.getBoundingClientRect();
        cards.set(
          card.dataset.breakdownItem!,
          new DOMRect(box.x - origin.x, box.y - origin.y, box.width, box.height),
        );
      }
      const laneOf = new Map<string, number>();
      const next = new Map<string, string>();
      for (const { key, blockerId, blockedId } of edges) {
        const from = cards.get(blockerId);
        const to = cards.get(blockedId);
        if (!from || !to) continue;
        if (!laneOf.has(blockerId)) laneOf.set(blockerId, laneOf.size);
        next.set(key, route(from, to, gap, laneOf.get(blockerId)!));
      }
      setPaths(next);
    };
    // It reports once as it starts, and that is the first measurement.
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [edges, gap, layout]);

  const isLit = (edge: BreakdownEdge) =>
    chain !== null && chain.has(edge.blockerId) && chain.has(edge.blockedId);
  // What matters most is drawn last, over the rest.
  const drawn = edges
    .filter((edge) => !hideCrossing || !edge.crosses || edge.kind === 'problem' || isLit(edge))
    .sort((a, b) => Number(isLit(a)) - Number(isLit(b)) || RANK[a.kind] - RANK[b.kind]);
  return (
    <svg ref={svgRef} className={`breakdown__lines${chain ? ' has-chain' : ''}`} aria-hidden="true">
      <defs>
        {Object.keys(RANK).map((kind) => (
          <marker
            key={kind}
            id={`breakdown-arrow-${kind}`}
            className={`breakdown__arrow is-${kind}`}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="8"
            markerHeight="8"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0 0L8 4L0 8z" />
          </marker>
        ))}
      </defs>
      {drawn.map((edge) => {
        const d = paths.get(edge.key);
        return (
          d && (
            <path
              key={edge.key}
              d={d}
              data-edge={edge.key}
              className={`breakdown__line is-${edge.kind}${isLit(edge) ? ' is-lit' : ''}`}
              markerEnd={`url(#breakdown-arrow-${edge.kind})`}
            />
          )
        );
      })}
    </svg>
  );
}
