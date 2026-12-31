import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Scenario } from '../../../domain/canvas/types';
import { bannerOf } from '../../../domain/classification/marking';
import { planDemoBeats } from '../../../domain/demos/demoBeats';
import { beatIndexOf, type LiveState } from '../../../domain/demos/livePresentation';
import type { DemosDocument } from '../../../domain/demos/demoTypes';
import type { PlanSources } from '../../../domain/demos/planViews';
import { placeOfBeat } from '../../../domain/demos/feedback';
import { useWorkspaceMarkingSource } from '../../classification/workspaceMarkingContext';
import { DemoPlayer } from '../DemoPlayer';
import type { DemoFeedback } from '../feedback/useDemoFeedback';
import type { StageDiagram } from '../stage/ScenarioStage';

export interface LiveFollowerProps {
  /** The presentation being followed; null once it has ended. */
  state: LiveState | null;
  demos: DemosDocument;
  scenarios: Scenario[];
  /** This person's copy of the plan, for plan segments. */
  plan: PlanSources;
  diagram: StageDiagram;
  /** Where feedback goes; following is when most of it is left. */
  feedback: DemoFeedback;
  onClose: () => void;
}

/**
 * Follows someone else's presentation: the demo they are presenting, on the
 * beat they are on, shown from this person's own copy of the document.
 */
export default function LiveFollower({
  state,
  demos,
  scenarios,
  plan,
  diagram,
  feedback,
  onClose,
}: LiveFollowerProps) {
  // Kept after the presentation ends, so the last beat stays on screen with
  // a note that it is over rather than vanishing.
  // Feedback is read as it is left, so everyone following sees what has
  // already been said.
  const { marking: workspaceMarking } = useWorkspaceMarkingSource();
  const { watch } = feedback;
  useEffect(() => watch(), [watch]);
  const [last, setLast] = useState(state);
  if (state && state !== last) setLast(state);
  const shown = state ?? last;

  const demo = shown ? demos.demos.find((d) => d.id === shown.position.demoId) : undefined;
  const beats = useMemo(
    () =>
      demo ? planDemoBeats(demo, { scenarios, media: demos.media, demos: demos.demos, plan }) : [],
    [demo, scenarios, demos.media, demos.demos, plan],
  );

  if (!shown || !demo) {
    // The position can arrive before the demo does: the presenter's copy of
    // the document is a moment ahead of everyone else's.
    return (
      <div className="demo-player demo-player--waiting" role="dialog" aria-modal="true">
        <p>
          {shown && state
            ? `Waiting for the demo ${shown.presenterName} is presenting to arrive…`
            : 'The presentation has ended.'}
        </p>
        <button type="button" className="demo-player__button" onClick={onClose}>
          <X size={14} />
          Close
        </button>
      </div>
    );
  }

  const index = Math.max(beatIndexOf(beats, shown.position), 0);
  return (
    <DemoPlayer
      // A different demo is a different presentation of the player.
      key={demo.id}
      demoTitle={demo.title || 'Untitled demo'}
      beats={beats}
      marking={bannerOf(demo, workspaceMarking)}
      startIndex={index}
      diagram={diagram}
      onExit={onClose}
      follow={{ index, presenterName: shown.presenterName, ended: state === null }}
      feedback={{
        error: feedback.error,
        items: feedback.items.filter((item) => item.place.demoId === demo.id),
        onLeave: (at, text, quote) =>
          beats[at]
            ? feedback.leave({ text, place: placeOfBeat(demo, beats[at], quote) })
            : Promise.resolve(false),
      }}
    />
  );
}
