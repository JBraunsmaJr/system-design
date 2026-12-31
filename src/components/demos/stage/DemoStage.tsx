import { useRef } from 'react';
import { ImageOff } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import type { DemoBeat, PlanBeat, SlideBeat } from '../../../domain/demos/demoBeats';
import { type CodeState, type DemoMedia, isVideo } from '../../../domain/demos/demoTypes';
import { MarkingBanner } from '../../classification/MarkingBanner';
import { DocumentImage } from '../../images/DocumentImage';
import { OwnMarkdownImage } from '../../images/MarkdownImage';
import { imageUrlTransform } from '../../images/markdownImages';
import { CodeStage } from './CodeStage';
import { DemoVideo } from './DemoVideo';
import { PlanStage } from './PlanStage';
import { ScenarioStage, type StageDiagram } from './ScenarioStage';
import { TimelineStage } from './TimelineStage';
import { useFitToStage } from './useFitToStage';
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
  /** The classification at the top and bottom of the slide; empty for none. */
  marking?: string;
  /** Told whether the text of a slide or a timeline fits on it. */
  onFit?: (fits: boolean) => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkBreaks];

/** An image a demo keeps: in the document, or fetched from the store. */
function StageImage({ media, title }: { media: DemoMedia; title: string }) {
  return media.dataUrl ? (
    <img src={media.dataUrl} alt={title} draggable={false} />
  ) : (
    <DocumentImage hash={media.id} name={title} />
  );
}

function SlideStage({ beat, onFit }: { beat: SlideBeat; onFit?: (fits: boolean) => void }) {
  const { segment, media } = beat;
  const ref = useRef<HTMLDivElement>(null);
  useFitToStage(ref, beat.segment, onFit);
  const body = segment.body.trim();
  const isTitle = segment.layout === 'title';
  // The segment's own title: an untitled slide has no heading, rather than
  // a made-up one.
  const title = segment.title.trim();
  // A title slide's subtitle is its body.
  const subtitle = isTitle ? '' : (segment.subtitle?.trim() ?? '');
  const caption = segment.caption?.trim();
  const text = body && (
    <div className="demo-slide__body" data-fit>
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
  );
  return (
    <div ref={ref} className={`demo-slide demo-slide--${segment.layout}`}>
      {(title || subtitle) && (
        <header className="demo-slide__heading" data-fit>
          {title && <h1 className="demo-slide__title">{title}</h1>}
          {subtitle && <p className="demo-slide__subtitle">{subtitle}</p>}
        </header>
      )}
      {segment.layout === 'split' ? (
        <div className="demo-slide__columns">
          <div className="demo-slide__text">{text}</div>
          <figure className="demo-slide__figure">
            {media ? (
              <StageImage media={media} title={caption || title || 'Image'} />
            ) : (
              <div className="demo-slide__no-image">
                <ImageOff aria-hidden="true" />
                {segment.mediaId ? 'This image is not available here' : 'No image chosen yet'}
              </div>
            )}
            {caption && <figcaption data-fit>{caption}</figcaption>}
          </figure>
        </div>
      ) : (
        text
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
  marking = '',
  onFit,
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
        content = <SlideStage beat={beat} onFit={onFit} />;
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
          <figure className="demo-image">
            {isVideo(beat.media) ? (
              <DemoVideo media={beat.media} title={beat.title} autoPlay={playVideos} />
            ) : (
              <StageImage media={beat.media} title={beat.title} />
            )}
            {beat.segment.caption?.trim() && <figcaption>{beat.segment.caption.trim()}</figcaption>}
          </figure>
        );
        break;
      case 'timeline':
        content = <TimelineStage beat={beat} onFit={onFit} />;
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
      {marking && <MarkingBanner marking={marking} />}
      {/* What is shown is sized by this rather than by the whole stage, so a
          marked slide is laid out in the room its banners leave. */}
      <div className="demo-stage__area">
        <div key={contentKey} className="demo-stage__content">
          {content}
        </div>
      </div>
      {marking && <MarkingBanner marking={marking} isRepeat />}
    </div>
  );
}
