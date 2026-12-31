import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReleaseStop } from '../../../domain/demos/demoBeats';
import type { PlanRelease } from '../../../domain/demos/planViews';
import { PlanStage } from './PlanStage';

/**
 * One stop of a release, drawn on the stage exactly as a demo shows it, with
 * the way to the stops around it. For the release's own dialog: the Demos
 * tab has a preview of its own.
 */
export default function ReleasePreview({
  plan,
  stops,
  index,
  onGoTo,
}: {
  plan: PlanRelease;
  stops: readonly ReleaseStop[];
  index: number;
  onGoTo: (index: number) => void;
}) {
  return (
    <>
      <div className="release-demo__stage">
        <div className="demo-stage is-still">
          <div className="demo-stage__content">
            <PlanStage plan={plan} title={plan.heading} focus={stops[index].focus} />
          </div>
        </div>
      </div>
      <div className="release-demo__steps">
        <button
          type="button"
          className="demos-icon-button"
          onClick={() => onGoTo(index - 1)}
          disabled={index === 0}
          aria-label="Previous beat"
        >
          <ChevronLeft size={16} />
        </button>
        <span>
          {index + 1} / {stops.length}
        </span>
        <button
          type="button"
          className="demos-icon-button"
          onClick={() => onGoTo(index + 1)}
          disabled={index >= stops.length - 1}
          aria-label="Next beat"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </>
  );
}
