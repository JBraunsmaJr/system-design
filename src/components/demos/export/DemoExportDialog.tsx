import { useWorkspaceScenarios } from '../stage/workspaceScenariosContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BaseModal } from '../../../common/components/modal/BaseModal';
import { Button } from '../../../common/components/button/Button';
import { bannerOf } from '../../../domain/classification/marking';
import { getBreadcrumbLabelsFlat } from '../../../collab/stores/diagramStore';
import type { DemoBeat } from '../../../domain/demos/demoBeats';
import { planDemoFrames, summarizeDemoFrames } from '../../../domain/demos/demoExportPlan';
import { type Demo, isVideo as isVideoMedia } from '../../../domain/demos/demoTypes';
import {
  buildTimeline,
  DEFAULT_EXPORT_OPTIONS,
  exportPixelScale,
  type ScenarioExportOptions,
} from '../../../domain/scenarioExport/scenarioExportPlan';
import {
  layoutFor,
  loadCaptionFonts,
  readExportTheme,
} from '../../canvas/scenarioExport/composeFrame';
import { ExportFormFields, ExportStatusLine } from '../../canvas/scenarioExport/ExportFormFields';
import {
  canEncodeVideo,
  type ExportStatus,
  formatDuration,
} from '../../canvas/scenarioExport/exportFormShared';
import { ExportCancelledError } from '../../canvas/scenarioExport/useScenarioStepCapture';
import { useWorkspaceMarkingSource } from '../../classification/workspaceMarkingContext';
import type { StageDiagram } from '../stage/ScenarioStage';
import { useDemoCapture } from './useDemoCapture';

export interface DemoExportDialogProps {
  demo: Demo;
  beats: readonly DemoBeat[];
  diagramSnapshot: StageDiagram;
  documentTitle: string;
  /** What to say about the demo's classification (marking.ts). */
  markingWarnings: readonly string[];
  onClose: () => void;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Exports a demo as PDF slides, a PNG per beat, an animated GIF or an MP4,
 * through the scenario exporter's encoders. Each beat is a still, with
 * fades between them; animated transitions in the video come later
 * (docs/demos.md). Runs entirely in the browser with bundled code.
 */
export default function DemoExportDialog({
  demo,
  beats,
  diagramSnapshot,
  documentTitle,
  markingWarnings,
  onClose,
}: DemoExportDialogProps) {
  const [options, setOptions] = useState<ScenarioExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [status, setStatus] = useState<ExportStatus>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  const [videoSupported] = useState(canEncodeVideo);

  // The demo and diagram as they were when the dialog opened: an export in
  // progress is not disturbed by edits arriving from collaborators.
  const [frozen] = useState({ beats, diagram: diagramSnapshot, title: demo.title });
  const elsewhere = useWorkspaceScenarios();
  // Its marking is the demo's as it is now, never as it was: that is the one
  // thing an export must not be behind on. The store is asked as this opens,
  // and again before anything is made.
  const { marking: workspaceMarking, refresh: checkMarking } = useWorkspaceMarkingSource();
  const marking = bannerOf(demo, workspaceMarking);
  useEffect(() => void checkMarking(), [checkMarking]);
  const { surface, captureBeats } = useDemoCapture(frozen.diagram);

  const plans = useMemo(
    () =>
      planDemoFrames(
        frozen.beats,
        frozen.diagram.nodes,
        frozen.diagram.edges,
        (path, nodes) => {
          const labels = getBreadcrumbLabelsFlat(nodes as typeof frozen.diagram.nodes, path);
          return labels.length === 0 ? 'Root' : labels.join(' › ');
        },
        elsewhere ? (id) => elsewhere.diagramOf(id) : undefined,
      ),
    [frozen, elsewhere],
  );
  const frames = useMemo(() => plans.map((p) => p.frame), [plans]);
  const summary = useMemo(() => summarizeDemoFrames(plans), [plans]);
  const videos = frozen.beats.filter((b) => b.kind === 'image' && isVideoMedia(b.media)).length;
  const isVideo = options.format === 'gif' || options.format === 'mp4';
  const duration = useMemo(() => {
    const timeline = buildTimeline(frames, options);
    const last = timeline[timeline.length - 1];
    return last ? last.start + last.duration : 0;
  }, [frames, options]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const set = <K extends keyof ScenarioExportOptions>(key: K, value: ScenarioExportOptions[K]) =>
    setOptions((prev) => ({ ...prev, [key]: value }));

  const run = useCallback(async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setStatus({ kind: 'working', phase: 'Preparing', done: 0, total: plans.length });
    try {
      if (bannerOf(demo, await checkMarking()) !== marking) {
        setStatus({
          kind: 'error',
          message: 'The classification has just changed. Check it here, then export again.',
        });
        return;
      }
      if (signal.aborted) throw new ExportCancelledError();
      const theme = readExportTheme();
      await loadCaptionFonts(theme);
      const measuring = document.createElement('canvas').getContext('2d')!;
      // PDF slides always carry their captions, as text.
      const captions = options.format === 'pdf' || options.captions;
      const layout = layoutFor(measuring, frames, captions, theme, marking !== '');
      const steps = await captureBeats(plans, layout, {
        background: theme.background,
        signal,
        pixelRatio: exportPixelScale(options),
        onProgress: (done, total) =>
          setStatus({ kind: 'working', phase: 'Rendering beats', done, total }),
      });
      try {
        const { encodeScenario, downloadBlob } =
          await import('../../canvas/scenarioExport/exportScenario');
        const phase =
          options.format === 'pdf'
            ? 'Building PDF'
            : options.format === 'png'
              ? 'Saving images'
              : 'Encoding';
        const result = await encodeScenario({
          steps,
          layout,
          theme,
          options,
          scenarioTitle: frozen.title || 'Demo',
          documentTitle,
          marking,
          signal,
          onProgress: (done, total) => setStatus({ kind: 'working', phase, done, total }),
        });
        if (signal.aborted) throw new ExportCancelledError();
        downloadBlob(result.blob, result.fileName);
        const cutOff = steps.filter((s) => s.isCutOff).map((s) => s.plan.index + 1);
        const note = [
          result.note,
          cutOff.length > 0 &&
            `Not all of the text fits on ${cutOff.length === 1 ? 'slide' : 'slides'} ${cutOff.join(', ')}. Shorten it, or export without captions to leave it more room.`,
        ]
          .filter(Boolean)
          .join(' ');
        setStatus({ kind: 'done', fileName: result.fileName, note: note || undefined });
      } finally {
        for (const s of steps) s.diagram?.close();
      }
    } catch (err) {
      if (err instanceof ExportCancelledError || signal.aborted) {
        setStatus({ kind: 'idle' });
        return;
      }
      console.error('Demo export failed:', err);
      setStatus({
        kind: 'error',
        message: err instanceof Error ? err.message : 'The export failed.',
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [
    captureBeats,
    checkMarking,
    demo,
    documentTitle,
    frames,
    frozen.title,
    marking,
    options,
    plans,
  ]);

  const working = status.kind === 'working';
  const cancel = () => abortRef.current?.abort();
  const close = () => {
    cancel();
    onClose();
  };

  const warnings = [
    ...markingWarnings,
    summary.missingReferences > 0 &&
      `${count(summary.missingReferences, 'segment points', 'segments point')} at something that no longer exists and will show a placeholder.`,
    summary.deletedLevels > 0 &&
      `${count(summary.deletedLevels, 'step points', 'steps point')} at a sub-diagram that no longer exists.`,
    summary.missingElements > 0 &&
      `${count(summary.missingElements, 'highlighted element has', 'highlighted elements have')} since been deleted and will be skipped.`,
  ].filter(Boolean);

  const footer = working ? (
    <Button variant="secondary" onClick={cancel}>
      Cancel
    </Button>
  ) : (
    <>
      <Button variant="secondary" onClick={close}>
        {status.kind === 'done' ? 'Close' : 'Cancel'}
      </Button>
      <Button
        variant="primary"
        onClick={run}
        disabled={plans.length === 0 || (options.format === 'mp4' && !videoSupported)}
      >
        {status.kind === 'done' ? 'Export again' : 'Export'}
      </Button>
    </>
  );

  return (
    <>
      <BaseModal
        isOpen
        onClose={close}
        title={`Export “${frozen.title || 'Demo'}”`}
        className="scenario-export"
        width={520}
        maxWidth="calc(100vw - 32px)"
        closeOnBackdropClick={!working}
        footer={footer}
      >
        <ExportFormFields
          options={options}
          onChange={set}
          working={working}
          videoSupported={videoSupported}
          unit="beat"
        />

        <p className="scenario-export__summary">
          {count(plans.length, 'beat', 'beats')}
          {isVideo && ` · about ${formatDuration(duration)}`}
          {options.format === 'mp4' &&
            videos > 0 &&
            `, and longer for ${videos === 1 ? 'the video' : 'the videos'} in it`}
          {options.format === 'gif' && ' · 960×540'}
          {(options.format === 'mp4' || options.format === 'png') && ' · 1920×1080'}
          {marking && ` · marked ${marking}`}
        </p>
        {isVideo && (
          <p className="scenario-export__summary">
            Each beat is a still, with a fade to the next. Code changes and camera moves are
            animated when presenting, not yet in the video.
          </p>
        )}
        {videos > 0 && (
          <p className="scenario-export__summary">
            {options.format === 'mp4'
              ? 'Videos are played to their end, with their sound.'
              : 'A video is shown as its first frame. Export an MP4 to have it play.'}
          </p>
        )}
        {warnings.length > 0 && <p className="scenario-export__warning">{warnings.join(' ')}</p>}

        <ExportStatusLine status={status} />
      </BaseModal>
      {surface}
    </>
  );
}
