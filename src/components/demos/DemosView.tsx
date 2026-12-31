import { scenarioOptionLabel } from '../../domain/demos/demoEditing';
import { useWorkspaceScenarios } from './stage/workspaceScenariosContext';
import {
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { SegmentList } from './SegmentList';
import { useResizableSidebar } from './useResizableSidebar';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Image as ImageIcon,
  Play,
  Plus,
  MessageSquare,
  Presentation,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type { ToastType } from '../../common/components/toast/Toast';
import type { DemosStore } from '../../collab/stores/yjsDemosStore';
import { bannerOf, markingWarnings } from '../../domain/classification/marking';
import type { Scenario } from '../../domain/canvas/types';
import {
  beatOfCodeState,
  countMissingReferences,
  demosPlayedIn,
  firstBeatOfSegment,
  planDemoBeats,
  segmentDisplayTitle,
} from '../../domain/demos/demoBeats';
import type { PlanSources } from '../../domain/demos/planViews';
import {
  newDemo,
  newSegment,
  withClassification,
  withCodeStateAdded,
  withCodeStateMoved,
  withCodeStateRemoved,
  withCodeStateUpdated,
  withSegmentAdded,
  withSegmentDuplicated,
  withSegmentMoved,
  withSegmentMovedTo,
  withSegmentRemoved,
  withSegmentUpdated,
} from '../../domain/demos/demoEditing';
import { MarkingSelect } from '../classification/MarkingSelect';
import { useWorkspaceMarkingSource } from '../classification/workspaceMarkingContext';
import { useImages } from '../images/imagesContext';
import { lookAtVideo } from '../images/videoFrames';
import { INLINE_IMAGE_TYPES } from '../../domain/demos/demoMedia';
import {
  type CodeState,
  type Demo,
  type DemoMedia,
  type DemosDocument,
  type DemoSegment,
  type DemoSegmentKind,
  SEGMENT_KIND_LABELS,
  type SlideLayout,
} from '../../domain/demos/demoTypes';
import { newDemoId as newId } from './demoIds';
import { DemoPlayer } from './DemoPlayer';
import { FeedbackPanel } from './feedback/FeedbackPanel';
import { QUOTABLE, useQuoteSelection } from './feedback/useQuoteSelection';
import type { DemoFeedback, FeedbackEntry } from './feedback/useDemoFeedback';
import { beatOfFeedback, openCount, placeOfBeat } from '../../domain/demos/feedback';
import type { LivePresentation } from './live/useLivePresentation';
import { positionOfBeat } from '../../domain/demos/livePresentation';
import { SegmentEditor } from './SegmentEditor';
import { DemoStage } from './stage/DemoStage';
import type { StageDiagram } from './stage/ScenarioStage';
import { useDemoPlayback } from './useDemoPlayback';

// Loaded when a demo is first exported, like the scenario exporter.
const DemoExportDialog = lazy(() => import('./export/DemoExportDialog'));

export interface DemosViewProps {
  demosStore: DemosStore;
  demos: DemosDocument;
  /** The demo to show first, when the view was opened for one. */
  initialDemoId?: string | null;
  /** The segment of it to show first. */
  initialSegmentId?: string | null;
  scenarios: Scenario[];
  /** The document's plan, which plan segments show as it stands. */
  plan: PlanSources;
  diagramSnapshot: StageDiagram;
  documentTitle: string;
  /** The document can be read here but not changed. */
  readOnly: boolean;
  /** How a presentation reaches other people; null when there is nobody
   * to present to (a document open on its own). */
  live: LivePresentation | null;
  /** What people said about the demos, and where to keep more of it. */
  feedback: DemoFeedback;
  /** Makes a requirement from a piece of feedback and returns its id.
   * Absent for someone who may not change the document. */
  onPromoteFeedback?: (entry: FeedbackEntry) => string | null;
  showToast: (message: string, type?: ToastType, description?: string) => void;
}

/**
 * The Demos tab: the document's demos, the segments of the one that is open,
 * a preview of the beat being worked on, and that segment's fields.
 */
export default function DemosView({
  demosStore,
  demos,
  initialDemoId,
  initialSegmentId,
  scenarios,
  plan,
  diagramSnapshot,
  documentTitle,
  readOnly,
  live,
  feedback,
  onPromoteFeedback,
  showToast,
}: DemosViewProps) {
  const elsewhere = useWorkspaceScenarios();
  const images = useImages();
  const [showFeedback, setShowFeedback] = useState(false);
  const openFeedback = openCount(feedback.items);
  // Other people's feedback is looked for while the Demos view is open.
  const { watch: watchFeedback } = feedback;
  useEffect(() => watchFeedback(), [watchFeedback]);
  const outlineSize = useResizableSidebar({
    name: 'outline-width',
    label: 'Resize the outline',
    defaultWidth: 264,
    min: 200,
    max: 520,
    maxShare: 0.3,
    handleOn: 'right',
  });
  const inspectorSize = useResizableSidebar({
    name: 'inspector-width',
    label: 'Resize the editor',
    defaultWidth: 360,
    min: 280,
    max: 1200,
    maxShare: 0.55,
    handleOn: 'left',
  });
  const [activeDemoId, setActiveDemoId] = useState<string | null>(initialDemoId ?? null);
  const [isPresenting, setIsPresenting] = useState(false);
  // Presenting live: asked for, then confirmed once the channel says the
  // presentation is this browser's.
  const [sharing, setSharing] = useState<'off' | 'starting' | 'on'>('off');
  const liveIsMine = live?.state?.mine ?? false;
  if (sharing === 'starting' && liveIsMine) setSharing('on');
  // Someone took over, the store refused, or the session ended.
  if (sharing !== 'off' && (!live || (sharing === 'on' && !liveIsMine))) setSharing('off');
  const stopLive = live?.stop;
  // Leaving the Demos tab, or the document, ends a live presentation.
  const isSharing = sharing !== 'off';
  useEffect(() => {
    if (!isSharing || !stopLive) return;
    return () => stopLive();
  }, [isSharing, stopLive]);
  const [isExporting, setIsExporting] = useState(false);
  // Falls back to the first demo, so opening the tab shows one.
  const demo = demos.demos.find((d) => d.id === activeDemoId) ?? demos.demos[0] ?? null;

  const beats = useMemo(
    () =>
      demo ? planDemoBeats(demo, { scenarios, media: demos.media, demos: demos.demos, plan }) : [],
    [demo, scenarios, demos.media, demos.demos, plan],
  );
  const { index, beat, codeBefore, planBefore, progress, goTo, next, prev } =
    useDemoPlayback(beats);
  const [quote, clearQuote] = useQuoteSelection(beat?.key ?? null);
  const segment = demo?.segments.find((s) => s.id === beat?.segmentId) ?? null;
  const missing = countMissingReferences(beats);

  const { marking: workspaceMarking } = useWorkspaceMarkingSource();
  const marking = demo ? bannerOf(demo, workspaceMarking) : '';
  const markingProblems = useMemo(
    () => (demo ? markingWarnings(demo, demosPlayedIn(beats, demos.demos), workspaceMarking) : []),
    [demo, beats, demos.demos, workspaceMarking],
  );
  // The beat whose text is cut off, as the preview last found.
  const [cutOffBeat, setCutOffBeat] = useState<string | null>(null);
  const beatKey = beat?.key ?? null;
  const onFit = useCallback((fits: boolean) => setCutOffBeat(fits ? null : beatKey), [beatKey]);

  // --- Writing ---------------------------------------------------------------

  /** Applies an edit to the open demo as the document holds it now, not as
   * this render saw it, so two quick edits never overwrite each other. */
  const edit = useCallback(
    (update: (current: Demo) => Demo, newMedia?: DemoMedia[]) => {
      if (!demo) return;
      const current = demosStore.getSnapshot().demos.find((d) => d.id === demo.id);
      if (!current) return;
      const updated = update(current);
      if (updated !== current) demosStore.setDemo(updated, newMedia);
    },
    [demo, demosStore],
  );

  const onCreateDemo = () => {
    const id = newId('demo');
    demosStore.setDemo(newDemo(id, `Demo ${demos.demos.length + 1}`, new Date().toISOString()));
    setActiveDemoId(id);
  };

  const onDeleteDemo = () => {
    if (!demo) return;
    if (!window.confirm(`Delete “${demo.title || 'Untitled demo'}”? Undo brings it back.`)) return;
    demosStore.deleteDemo(demo.id);
    setActiveDemoId(null);
  };

  const onAddSegment = (
    kind: DemoSegmentKind,
    options: { scenarioId?: string; layout?: SlideLayout } = {},
  ) => {
    if (!demo) return;
    const added = newSegment(kind, { id: newId('seg'), stateId: newId('state'), ...options });
    edit((d) => withSegmentAdded(d, added, segment?.id));
    // The new segment's beat does not exist until the store has it; its
    // position is known, so go there by index.
    const at = segment
      ? demo.segments.findIndex((s) => s.id === segment.id) + 1
      : demo.segments.length;
    const beatsBefore = beats.filter((b) => b.segmentIndex < at).length;
    setPendingBeat(beatsBefore);
  };

  // A jump to a beat that the next render will have. Resolved during
  // render, once the beats include it.
  const [pendingBeat, setPendingBeat] = useState<number | null>(null);
  if (pendingBeat !== null && pendingBeat < beats.length) {
    setPendingBeat(null);
    goTo(pendingBeat);
  }
  // The segment the view was opened for, once the demo has it.
  const [pendingSegment, setPendingSegment] = useState(initialSegmentId ?? null);
  if (pendingSegment !== null) {
    const at = firstBeatOfSegment(beats, pendingSegment);
    if (at !== -1) {
      setPendingSegment(null);
      goTo(at);
    }
  }

  const onChangeSegment = (segmentId: string) => (update: (s: DemoSegment) => DemoSegment) =>
    edit((d) => withSegmentUpdated(d, segmentId, update));

  const onChooseImage = async (segmentId: string, file: File) => {
    const video = !(INLINE_IMAGE_TYPES as readonly string[]).includes(file.type);
    if (video && demo?.segments.find((s) => s.id === segmentId)?.kind === 'slide') {
      showToast(
        'Only an image can go beside the text',
        'error',
        'For a video, add an “Image or video” segment.',
      );
      return;
    }
    if (video && !(await lookAtVideo(file))) {
      showToast(
        'That video cannot be added',
        'error',
        'This browser cannot play it. An MP4 with H.264 video plays almost everywhere.',
      );
      return;
    }
    const result = await (
      video ? images?.keepFile(file, 'document') : images?.keep(file, 'document')
    )?.catch(() => ({ ok: false as const, message: 'It could not be read.' }));
    if (!result?.ok) {
      showToast(`That ${video ? 'video' : 'image'} cannot be added`, 'error', result?.message);
      return;
    }
    edit(
      (d) =>
        withSegmentUpdated(d, segmentId, (s) =>
          s.kind === 'image' || s.kind === 'slide' ? { ...s, mediaId: result.media.id } : s,
        ),
      [result.media],
    );
  };

  const onAddState = (segmentId: string, afterStateId: string) => {
    const stateId = newId('state');
    edit((d) => withCodeStateAdded(d, segmentId, stateId, afterStateId));
    const after = beatOfCodeState(beats, afterStateId);
    if (after !== -1) setPendingBeat(after + 1);
  };

  const selectSegment = (segmentId: string) => {
    const at = firstBeatOfSegment(beats, segmentId);
    if (at !== -1) goTo(at);
  };

  // --- Render ----------------------------------------------------------------

  if (!demo) {
    return (
      <div className="demos-view demos-view--empty">
        <div className="demos-empty">
          <Presentation size={28} aria-hidden="true" />
          <h2>No demos yet</h2>
          <p>
            A demo presents this document to an audience: scenario walkthroughs, slides, timelines,
            code, images and videos, played in order and exported as a video.
          </p>
          <Button
            variant="primary"
            icon={<Plus size={14} />}
            onClick={onCreateDemo}
            disabled={readOnly}
          >
            New demo
          </Button>
        </div>
      </div>
    );
  }

  const segmentIndex = segment ? demo.segments.findIndex((s) => s.id === segment.id) : -1;

  return (
    <div
      className={`demos-view${outlineSize.dragging || inspectorSize.dragging ? ' is-resizing' : ''}`}
      style={
        {
          '--demos-outline-width': `${outlineSize.width}px`,
          '--demos-inspector-width': `${inspectorSize.width}px`,
        } as CSSProperties
      }
    >
      <aside className="demos-outline" aria-label="Demo outline">
        <div className="demos-outline__demo">
          <select
            className="demos-outline__picker"
            value={demo.id}
            onChange={(e) => setActiveDemoId(e.target.value)}
            aria-label="Demo"
          >
            {demos.demos.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title || 'Untitled demo'}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="demos-icon-button"
            onClick={onCreateDemo}
            disabled={readOnly}
            title="New demo"
            aria-label="New demo"
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="demos-icon-button"
            onClick={onDeleteDemo}
            disabled={readOnly}
            title="Delete this demo"
            aria-label="Delete this demo"
          >
            <Trash2 size={14} />
          </button>
        </div>
        <input
          className="demos-outline__title"
          type="text"
          value={demo.title}
          readOnly={readOnly}
          placeholder="Untitled demo"
          aria-label="Demo title"
          onChange={(e) => edit((d) => ({ ...d, title: e.target.value }))}
        />
        <label className="demo-field">
          <span className="demo-field__label">Classification</span>
          <MarkingSelect
            key={demo.id}
            // Outside a workspace there is nothing to follow, and saying
            // nothing is no marking.
            value={demo.classification ?? (workspaceMarking.status === 'none' ? '' : undefined)}
            inherited={
              workspaceMarking.status === 'none'
                ? undefined
                : `Workspace default (${
                    workspaceMarking.status === 'unknown'
                      ? 'not checked'
                      : workspaceMarking.marking || 'none'
                  })`
            }
            disabled={readOnly}
            onChange={(chosen) =>
              edit((d) =>
                withClassification(
                  d,
                  chosen === '' && workspaceMarking.status === 'none' ? undefined : chosen,
                ),
              )
            }
          />
        </label>
        {markingProblems.map((problem) => (
          <p key={problem} className="demos-outline__warning">
            <TriangleAlert size={13} aria-hidden="true" />
            {problem}
          </p>
        ))}
        <div className="demos-outline__actions">
          <Button
            variant="primary"
            size="sm"
            icon={<Play size={13} />}
            onClick={() => setIsPresenting(true)}
            disabled={beats.length === 0}
          >
            Present
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={13} />}
            onClick={() => setIsExporting(true)}
            disabled={beats.length === 0}
          >
            Export
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<MessageSquare size={13} />}
            onClick={() => setShowFeedback((shown) => !shown)}
            aria-pressed={showFeedback}
            className="demos-outline__feedback"
            title="What people said about the demos"
          >
            Feedback{openFeedback > 0 ? ` ${openFeedback}` : ''}
          </Button>
        </div>
        {missing > 0 && (
          <p className="demos-outline__warning">
            <TriangleAlert size={13} aria-hidden="true" />
            {missing} {missing === 1 ? 'segment points' : 'segments point'} at something that no
            longer exists.
          </p>
        )}

        <SegmentList
          segments={demo.segments}
          beats={beats}
          scenarios={scenarios}
          plan={plan}
          activeSegmentId={segment?.id ?? null}
          readOnly={readOnly}
          onSelect={selectSegment}
          onMove={(segmentId, to) => edit((d) => withSegmentMovedTo(d, segmentId, to))}
        />
        {demo.segments.length === 0 && (
          <p className="demos-outline__hint">Add a segment to start the demo.</p>
        )}

        <div className="demos-add" aria-label="Add a segment">
          <span className="demos-add__label">Add</span>
          <button
            type="button"
            onClick={() =>
              onAddSegment('slide', { layout: demo.segments.length === 0 ? 'title' : 'content' })
            }
            disabled={readOnly}
          >
            <Presentation size={13} /> Slide
          </button>
          <button type="button" onClick={() => onAddSegment('code')} disabled={readOnly}>
            <Code2 size={13} /> Code
          </button>
          <button type="button" onClick={() => onAddSegment('image')} disabled={readOnly}>
            <ImageIcon size={13} /> Image or video
          </button>
          <button
            type="button"
            onClick={() => onAddSegment('timeline')}
            disabled={readOnly}
            title="Dates and what happened on them"
          >
            <CalendarClock size={13} /> Timeline
          </button>
          <button
            type="button"
            onClick={() => onAddSegment('plan')}
            disabled={readOnly}
            title="A Gantt chart, or a summary of a PI or a sprint, from the Plan tab"
          >
            <CalendarRange size={13} /> Plan
          </button>
          <select
            value=""
            disabled={readOnly || scenarios.length === 0}
            onChange={(e) => {
              if (e.target.value) onAddSegment('scenario', { scenarioId: e.target.value });
            }}
            aria-label="Add a scenario"
            title={
              scenarios.length === 0
                ? elsewhere
                  ? 'No document in this workspace has a scenario yet. Create one on a document’s Diagram tab.'
                  : 'This document has no scenarios yet. Create one on the Diagram tab.'
                : elsewhere
                  ? 'Add a scenario from any document in the workspace'
                  : 'Add a scenario'
            }
          >
            <option value="">Scenario…</option>
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {scenarioOptionLabel(s.title, elsewhere?.documentOf(s.id))}
              </option>
            ))}
          </select>
        </div>
      </aside>
      <div {...outlineSize.handleProps} />

      <main className="demos-preview">
        <div className="demos-preview__frame" {...QUOTABLE}>
          <DemoStage
            beat={beat}
            codeBefore={codeBefore}
            planBefore={planBefore}
            progress={progress}
            diagram={diagramSnapshot}
            marking={marking}
            onFit={onFit}
            emptyMessage="This demo has no segments yet"
          />
        </div>
        <div className="demos-preview__bar">
          <button
            type="button"
            className="demos-icon-button"
            onClick={prev}
            disabled={index <= 0}
            aria-label="Previous beat"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="demos-preview__caption">
            {beat ? (
              <>
                <span className="demos-preview__caption-title">{beat.title}</span>
                {beat.narration && (
                  <span className="demos-preview__caption-narration">{beat.narration}</span>
                )}
              </>
            ) : (
              <span className="demos-preview__caption-narration">Nothing to preview</span>
            )}
          </div>
          <span className="demos-preview__count">
            {beats.length === 0 ? '0 / 0' : `${index + 1} / ${beats.length}`}
          </span>
          <button
            type="button"
            className="demos-icon-button"
            onClick={next}
            disabled={index >= beats.length - 1}
            aria-label="Next beat"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </main>

      <div {...inspectorSize.handleProps} />
      <aside className="demos-inspector" aria-label={showFeedback ? 'Feedback' : 'Segment'}>
        {showFeedback ? (
          <FeedbackPanel
            feedback={feedback}
            currentPlace={beat ? placeOfBeat(demo, beat, quote) : null}
            onClearQuote={clearQuote}
            canGoTo={(entry) =>
              entry.place.demoId === demo.id
                ? beatOfFeedback(beats, entry) !== -1
                : demos.demos.some((d) => d.id === entry.place.demoId)
            }
            onGoTo={(entry) => {
              // In another demo: open it. The beat is a click away then.
              if (entry.place.demoId !== demo.id) return setActiveDemoId(entry.place.demoId);
              const at = beatOfFeedback(beats, entry);
              if (at !== -1) goTo(at);
            }}
            onPromote={readOnly ? undefined : onPromoteFeedback}
            onClose={() => setShowFeedback(false)}
          />
        ) : segment ? (
          <>
            <div className="demos-inspector__header">
              <span className="demos-inspector__kind">{SEGMENT_KIND_LABELS[segment.kind]}</span>
              <span className="demos-inspector__actions">
                <button
                  type="button"
                  className="demos-icon-button"
                  onClick={() => edit((d) => withSegmentMoved(d, segment.id, 'up'))}
                  disabled={readOnly || segmentIndex === 0}
                  title="Move earlier"
                  aria-label="Move segment earlier"
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="demos-icon-button"
                  onClick={() => edit((d) => withSegmentMoved(d, segment.id, 'down'))}
                  disabled={readOnly || segmentIndex === demo.segments.length - 1}
                  title="Move later"
                  aria-label="Move segment later"
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className="demos-icon-button"
                  onClick={() =>
                    edit((d) =>
                      withSegmentDuplicated(d, segment.id, {
                        segmentId: newId('seg'),
                        nextStateId: () => newId('state'),
                      }),
                    )
                  }
                  disabled={readOnly}
                  title="Duplicate"
                  aria-label="Duplicate segment"
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  className="demos-icon-button"
                  onClick={() => edit((d) => withSegmentRemoved(d, segment.id))}
                  disabled={readOnly}
                  title="Remove from the demo"
                  aria-label="Remove segment"
                >
                  <Trash2 size={14} />
                </button>
              </span>
            </div>
            {beat !== null && cutOffBeat === beat.key && (
              <p className="demos-outline__warning" role="status">
                <TriangleAlert size={13} aria-hidden="true" />
                Not all of the text fits on this slide. Shorten it, or move some to another slide.
              </p>
            )}
            <SegmentEditor
              // A fresh editor per segment: nothing typed into one carries
              // into the next.
              key={segment.id}
              segment={segment}
              fallbackTitle={segmentDisplayTitle(
                { ...segment, title: '' },
                scenarios,
                segmentIndex,
                plan,
              )}
              scenarios={scenarios}
              media={demos.media}
              plan={plan}
              otherDemos={demos.demos.filter((other) => other.id !== demo.id)}
              activeStateId={beat?.kind === 'code' ? beat.state.id : null}
              readOnly={readOnly}
              onChange={onChangeSegment(segment.id)}
              onSelectState={(stateId) => {
                const at = beatOfCodeState(beats, stateId);
                if (at !== -1) goTo(at);
              }}
              onAddState={(afterStateId) => onAddState(segment.id, afterStateId)}
              onUpdateState={(stateId: string, patch: Partial<Omit<CodeState, 'id'>>) =>
                edit((d) => withCodeStateUpdated(d, segment.id, stateId, patch))
              }
              onRemoveState={(stateId) => edit((d) => withCodeStateRemoved(d, segment.id, stateId))}
              onMoveState={(stateId, direction) =>
                edit((d) => withCodeStateMoved(d, segment.id, stateId, direction))
              }
              onChooseImage={(file) => onChooseImage(segment.id, file)}
            />
          </>
        ) : (
          <p className="demos-outline__hint">Select a segment to edit it.</p>
        )}
      </aside>

      {isPresenting && (
        <DemoPlayer
          demoTitle={demo.title || 'Untitled demo'}
          beats={beats}
          marking={marking}
          startIndex={Math.max(index, 0)}
          diagram={diagramSnapshot}
          onExit={(last) => {
            setIsPresenting(false);
            setSharing('off');
            goTo(last);
          }}
          feedback={{
            error: feedback.error,
            items: feedback.items.filter((item) => item.place.demoId === demo.id),
            onLeave: (at, text, quote) =>
              beats[at]
                ? feedback.leave({ text, place: placeOfBeat(demo, beats[at], quote) })
                : Promise.resolve(false),
          }}
          share={
            live?.canPresent
              ? {
                  on: sharing !== 'off',
                  audience: live.audience,
                  otherPresenter: live.state && !live.state.mine ? live.state.presenterName : null,
                  onToggle: () => setSharing((now) => (now === 'off' ? 'starting' : 'off')),
                  onBeat: (at) => {
                    const beatNow = beats[at];
                    if (beatNow) live.present(positionOfBeat(demo.id, beatNow));
                  },
                }
              : undefined
          }
        />
      )}
      {isExporting && (
        <Suspense fallback={null}>
          <DemoExportDialog
            demo={demo}
            beats={beats}
            diagramSnapshot={diagramSnapshot}
            documentTitle={documentTitle}
            markingWarnings={markingProblems}
            onClose={() => setIsExporting(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
