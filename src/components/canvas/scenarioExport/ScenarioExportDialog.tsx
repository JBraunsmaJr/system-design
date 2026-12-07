import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { BaseModal } from '../../../common/components/modal/BaseModal';
import { Button } from '../../../common/components/button/Button';
import { getBreadcrumbLabelsFlat } from '../../../collab/stores/diagramStore';
import type { ArchEdgeData, ArchNodeData, Scenario } from '../../../domain/canvas/types';
import {
  buildTimeline,
  DEFAULT_EXPORT_OPTIONS,
  exportPixelScale,
  planScenarioFrames,
  type ScenarioExportOptions,
} from '../../../domain/scenarioExport/scenarioExportPlan';
import { SrdCaptureSurface } from '../../srd/capture/SrdCaptureSurface';
import { layoutFor, loadCaptionFonts, readExportTheme } from './composeFrame';
import { ExportFormFields, ExportStatusLine } from './ExportFormFields';
import { canEncodeVideo, type ExportStatus, formatDuration } from './exportFormShared';
import { ExportCancelledError, useScenarioStepCapture } from './useScenarioStepCapture';

export interface ScenarioExportDialogProps {
  scenario: Scenario;
  diagramSnapshot: { nodes: Node<ArchNodeData>[]; edges: Edge<ArchEdgeData>[] };
  documentTitle: string;
  onClose: () => void;
}

/**
 * Exports a scenario as PDF slides, a PNG per step, an animated GIF or an MP4.
 * Steps are rendered offscreen exactly as Presentation Mode shows them; the
 * user's canvas never moves. Runs entirely in the browser with bundled code.
 */
export default function ScenarioExportDialog({
  scenario,
  diagramSnapshot,
  documentTitle,
  onClose,
}: ScenarioExportDialogProps) {
  const [options, setOptions] = useState<ScenarioExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [status, setStatus] = useState<ExportStatus>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  const { surfaceProps, captureSteps } = useScenarioStepCapture();
  const [videoSupported] = useState(canEncodeVideo);

  // The diagram as it was when the dialog opened: an export in progress is
  // not disturbed by edits arriving from collaborators.
  const [diagram] = useState(diagramSnapshot);
  const plans = useMemo(
    () =>
      planScenarioFrames(scenario, diagram.nodes, diagram.edges, (path) => {
        const labels = getBreadcrumbLabelsFlat(diagram.nodes, path);
        return labels.length === 0 ? 'Root' : labels.join(' › ');
      }),
    [scenario, diagram],
  );
  // A step whose sub-diagram is gone is reported once, as that, rather than
  // also counting each of its elements as deleted.
  const missing = plans.reduce((sum, p) => sum + (p.levelExists ? p.missingCount : 0), 0);
  const deletedLevels = plans.filter((p) => !p.levelExists).length;
  const isVideo = options.format === 'gif' || options.format === 'mp4';
  const duration = useMemo(() => {
    const timeline = buildTimeline(plans, options);
    const last = timeline[timeline.length - 1];
    return last ? last.start + last.duration : 0;
  }, [plans, options]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const set = <K extends keyof ScenarioExportOptions>(key: K, value: ScenarioExportOptions[K]) =>
    setOptions((prev) => ({ ...prev, [key]: value }));

  const run = useCallback(async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setStatus({ kind: 'working', phase: 'Preparing', done: 0, total: plans.length });
    try {
      const theme = readExportTheme();
      await loadCaptionFonts(theme);
      const measuring = document.createElement('canvas').getContext('2d')!;
      // PDF slides always carry their captions, as text.
      const captions = options.format === 'pdf' || options.captions;
      const layout = layoutFor(measuring, plans, captions, theme);
      const steps = await captureSteps(diagram, plans, layout, {
        signal,
        pixelRatio: exportPixelScale(options),
        onProgress: (done, total) =>
          setStatus({ kind: 'working', phase: 'Rendering steps', done, total }),
      });
      try {
        const { encodeScenario, downloadBlob } = await import('./exportScenario');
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
          scenarioTitle: scenario.title,
          documentTitle,
          signal,
          onProgress: (done, total) => setStatus({ kind: 'working', phase, done, total }),
        });
        if (signal.aborted) throw new ExportCancelledError();
        downloadBlob(result.blob, result.fileName);
        setStatus({ kind: 'done', fileName: result.fileName, note: result.note });
      } finally {
        for (const s of steps) s.diagram?.close();
      }
    } catch (err) {
      if (err instanceof ExportCancelledError || signal.aborted) {
        setStatus({ kind: 'idle' });
        return;
      }
      console.error('Scenario export failed:', err);
      setStatus({
        kind: 'error',
        message: err instanceof Error ? err.message : 'The export failed.',
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [captureSteps, diagram, documentTitle, options, plans, scenario.title]);

  const working = status.kind === 'working';
  const cancel = () => abortRef.current?.abort();
  const close = () => {
    cancel();
    onClose();
  };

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
        title={`Export “${scenario.title || 'Scenario'}”`}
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
        />

        <p className="scenario-export__summary">
          {plans.length} {plans.length === 1 ? 'step' : 'steps'}
          {isVideo && ` · about ${formatDuration(duration)}`}
          {options.format === 'gif' && ' · 960×540'}
          {(options.format === 'mp4' || options.format === 'png') && ' · 1920×1080'}
        </p>
        {(missing > 0 || deletedLevels > 0) && (
          <p className="scenario-export__warning">
            {deletedLevels > 0 &&
              `${deletedLevels} ${deletedLevels === 1 ? 'step points' : 'steps point'} at a sub-diagram that no longer exists. `}
            {missing > 0 &&
              `${missing} highlighted ${missing === 1 ? 'element has' : 'elements have'} since been deleted and will be skipped.`}
          </p>
        )}

        <ExportStatusLine status={status} />
      </BaseModal>
      <SrdCaptureSurface {...surfaceProps} />
    </>
  );
}
