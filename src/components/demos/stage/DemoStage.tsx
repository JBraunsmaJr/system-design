import { ImageOff } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import type { DemoBeat, PlanBeat } from '../../../domain/demos/demoBeats';
import { type CodeState, isVideo, type SlideSegment } from '../../../domain/demos/demoTypes';
import { DocumentImage } from '../../images/DocumentImage';
import { OwnMarkdownImage } from '../../images/MarkdownImage';
import { imageUrlTransform } from '../../images/markdownImages';
import { CodeStage } from './CodeStage';
import { DemoVideo } from './DemoVideo';
import { PlanStage } from './PlanStage';
import { ScenarioStage, type StageDiagram } from './ScenarioStage';
import { useWorkspaceScenarios } from './workspaceScenariosContext';

export interface DemoStageProps {
  beat: DemoBeat | null;
  /** The code state the beat is arriving from, when that move is animated. */
  codeBefore?: CodeState | null;
  /** The plan beat this one is arriving from, when that move is animated. */
  planBefore?: PlanBeat | null;
  /** 0 to 1 through the beat's transition. */
  progress?: number;
  diagram: StageDiagram;
  /** Shown when there is no beat: an empty demo. */
  emptyMessage?: string;
  /** No entrance animation - for a capture, which must not catch one midway. */
  still?: boolean;
  className?: string;
  /** Videos start by themselves: when presenting. */
  playVideos?: boolean;
}

const REMARK_PLUGINS = [remarkGfm, remarkBreaks];

function SlideStage({ segment, title }: { segment: SlideSegment; title: string }) {
  const body = segment.body.trim();
  return (
    <div className={`demo-slide demo-slide--${segment.layout}`}>
      {/* The segment's own title: an untitled slide has no heading, rather
          than a made-up one. */}
      {segment.title.trim() && <h1 className="demo-slide__title">{title}</h1>}
      {body && (
        <div className="demo-slide__body">
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            urlTransform={imageUrlTransform}
            components={{
              img: OwnMarkdownImage,
              // A presentation is not a place to navigate away from.
              a: ({ children }) => <span className="demo-slide__link">{children}</span>,
            }}
          >
            {body}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
}

/**
 * What the audience sees for one beat. A fixed 16:9 frame whose contents
 * scale with it, so a beat looks the same in the editor's preview, full
 * screen and in an export.
 *
 * Everything animated is drawn from `progress`, never from a CSS transition
 * with its own clock.
 */
export function DemoStage({
  beat,
  codeBefore = null,
  planBefore = null,
  progress = 1,
  diagram,
  emptyMessage = 'Nothing to show yet',
  still = false,
  className = '',
  playVideos = false,
}: DemoStageProps) {
  // A workspace's demo draws each scenario on its own document's diagram.
  const elsewhere = useWorkspaceScenarios();
  let content;
  // Beats of one segment share a content element, so moving between a
  // scenario's steps or a snippet's states does not replay the entrance. A
  // release plays other demos' segments as part of its own: each is its own.
  let contentKey = 'empty';
  if (!beat) {
    content = (
      <div className="demo-stage__placeholder">
        <div className="demo-stage__placeholder-message">{emptyMessage}</div>
      </div>
    );
  } else {
    contentKey =
      'segment' in beat
        ? beat.segment.id
        : beat.kind === 'scenario'
          ? `${beat.segmentId}:${beat.scenario.id}`
          : beat.segmentId;
    switch (beat.kind) {
      case 'slide':
        content = <SlideStage segment={beat.segment} title={beat.title} />;
        break;
      case 'code':
        content = (
          <CodeStage
            segment={beat.segment}
            state={beat.state}
            before={codeBefore}
            progress={progress}
          />
        );
        break;
      case 'image':
        content = (
          <div className="demo-image">
            {isVideo(beat.media) ? (
              <DemoVideo media={beat.media} title={beat.title} autoPlay={playVideos} />
            ) : beat.media.dataUrl ? (
              <img src={beat.media.dataUrl} alt={beat.title} draggable={false} />
            ) : (
              <DocumentImage hash={beat.media.id} name={beat.title} />
            )}
          </div>
        );
        break;
      case 'plan':
        content = (
          <PlanStage
            plan={beat.plan}
            // The segment's own title, or what the plan calls what is shown.
            title={beat.segment.title.trim() || beat.plan.heading}
            focus={beat.focus}
            before={planBefore ? { focus: planBefore.focus } : null}
            progress={progress}
          />
        );
        break;
      case 'scenario':
        content = (
          <ScenarioStage
            scenario={beat.scenario}
            stepIndex={beat.stepIndex}
            diagram={elsewhere?.diagramOf(beat.scenario.id) ?? diagram}
          />
        );
        break;
      case 'placeholder':
        content = (
          <div className="demo-stage__placeholder">
            <ImageOff className="demo-stage__placeholder-icon" aria-hidden="true" />
            <div className="demo-stage__placeholder-title">{beat.segmentTitle}</div>
            <div className="demo-stage__placeholder-message">{beat.message}</div>
          </div>
        );
        break;
    }
  }

  return (
    <div className={`demo-stage${still ? ' is-still' : ''} ${className}`.trimEnd()}>
      <div key={contentKey} className="demo-stage__content">
        {content}
      </div>
    </div>
  );
}
