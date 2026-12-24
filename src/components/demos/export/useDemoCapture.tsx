import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getFontEmbedCSS, toPng } from 'html-to-image';
import type { DemoBeat } from '../../../domain/demos/demoBeats';
import type { DemoFramePlan } from '../../../domain/demos/demoExportPlan';
import type { FrameLayout } from '../../../domain/scenarioExport/scenarioExportPlan';
import {
  type CapturedStep,
  ExportCancelledError,
  useScenarioStepCapture,
} from '../../canvas/scenarioExport/useScenarioStepCapture';
import { SrdCaptureSurface } from '../../srd/capture/SrdCaptureSurface';
import { imageHashesIn } from '../../../domain/images/imageText';
import { useImages } from '../../images/imagesContext';
import { DemoStage } from '../stage/DemoStage';
import type { StageDiagram } from '../stage/ScenarioStage';
import { useWorkspaceScenarios } from '../stage/workspaceScenariosContext';

/** A beat that never reports rendered is captured anyway rather than
 * stalling the export (the scenario exporter uses the same limit). */
const RENDER_TIMEOUT_MS = 4000;

let fontEmbedCSS: Promise<string | undefined> | null = null;
function embeddedFonts(root: HTMLElement): Promise<string | undefined> {
  fontEmbedCSS ??= getFontEmbedCSS(root).catch(() => undefined);
  return fontEmbedCSS;
}

/** Decodes a data URL without the network stack: an <img>, not fetch(),
 * so a strict connect-src policy cannot block it. */
async function bitmapFromDataUrl(dataUrl: string): Promise<ImageBitmap> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return createImageBitmap(img);
}

/** The images a beat shows that are not in the beat itself. */
function beatImages(beat: DemoBeat): string[] {
  if (beat.kind === 'slide') return imageHashesIn(beat.segment.body);
  return beat.kind === 'image' && !beat.media.dataUrl ? [beat.media.id] : [];
}

interface Still {
  beat: DemoBeat;
  width: number;
  height: number;
  /** Changes with every request, so asking for the same beat twice still
   * reports rendered twice. */
  token: number;
}

/**
 * Captures every beat of a demo as a picture, without moving anything the
 * user is looking at. Scenario beats go through the scenario exporter's own
 * offscreen canvas, so a step looks exactly as it does when a scenario is
 * exported on its own. Every other beat is the stage itself, rendered
 * offscreen at the export's size, finished (progress 1) and still.
 *
 * Render `surface` while the dialog is open.
 */
export function useDemoCapture(diagram: StageDiagram) {
  const { surfaceProps, captureSteps } = useScenarioStepCapture();
  const elsewhere = useWorkspaceScenarios();
  const images = useImages();
  const [still, setStill] = useState<Still | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const waiter = useRef<{ token: number; resolve: () => void } | null>(null);
  const tokens = useRef(0);

  // A requested still has rendered once it has been committed and had two
  // frames to lay out and paint.
  useEffect(() => {
    if (!still) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (waiter.current?.token === still.token) {
          waiter.current.resolve();
          waiter.current = null;
        }
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [still]);

  const showStill = useCallback((beat: DemoBeat, width: number, height: number) => {
    return new Promise<void>((resolve) => {
      const token = ++tokens.current;
      const timer = setTimeout(resolve, RENDER_TIMEOUT_MS);
      waiter.current = {
        token,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      setStill({ beat, width, height, token });
    });
  }, []);

  const captureBeats = useCallback(
    async (
      plans: readonly DemoFramePlan[],
      layout: FrameLayout,
      {
        background,
        signal,
        onProgress,
        pixelRatio = 1,
      }: {
        background: string;
        /** Pixels per unit of the layout: above 1 for a sharper export. */
        pixelRatio?: number;
        signal?: AbortSignal;
        onProgress?: (done: number, total: number) => void;
      },
    ): Promise<CapturedStep[]> => {
      const results: CapturedStep[] = [];
      const { width, height } = layout.diagram;
      try {
        await document.fonts?.ready;
        let i = 0;
        while (i < plans.length) {
          if (signal?.aborted) throw new ExportCancelledError();
          const plan = plans[i];
          if (plan.source === 'diagram') {
            // A run of scenario beats is captured together, on one canvas.
            // One diagram's worth: a workspace's demo can go from one
            // document's scenario to another's.
            const diagramFor = (p: DemoFramePlan) =>
              (p.beat.kind === 'scenario' ? elsewhere?.diagramOf(p.beat.scenario.id) : null) ??
              diagram;
            const runDiagram = diagramFor(plan);
            let end = i;
            while (
              end < plans.length &&
              plans[end].source === 'diagram' &&
              diagramFor(plans[end]) === runDiagram
            ) {
              end++;
            }
            const done = results.length;
            const steps = await captureSteps(
              runDiagram,
              plans.slice(i, end).map((p) => p.frame),
              layout,
              { signal, pixelRatio, onProgress: (n) => onProgress?.(done + n, plans.length) },
            );
            results.push(...steps);
            i = end;
            continue;
          }
          onProgress?.(results.length, plans.length);
          // What it shows from the store is here before it is drawn.
          await Promise.all(beatImages(plan.beat).map((hash) => images?.load(hash, 'document')));
          await showStill(plan.beat, width, height);
          if (signal?.aborted) throw new ExportCancelledError();
          const stage = stageRef.current;
          let image: ImageBitmap | null = null;
          if (stage) {
            // An image beat is not rendered until its picture has decoded.
            await Promise.all(
              Array.from(stage.querySelectorAll('img'), (img) => img.decode().catch(() => {})),
            );
            const dataUrl = await toPng(stage, {
              width,
              height,
              pixelRatio,
              backgroundColor: background,
              fontEmbedCSS: await embeddedFonts(stage),
            });
            image = await bitmapFromDataUrl(dataUrl);
          }
          results.push({ plan: plan.frame, diagram: image });
          i++;
        }
        onProgress?.(plans.length, plans.length);
        return results;
      } catch (err) {
        for (const r of results) r.diagram?.close();
        throw err;
      } finally {
        setStill(null);
        waiter.current = null;
      }
    },
    [captureSteps, diagram, elsewhere, images, showStill],
  );

  const surface = useMemo(
    () => (
      <>
        <SrdCaptureSurface {...surfaceProps} />
        {/* Offscreen rather than hidden, like the canvas above: a capture
            copies computed styles, and a hidden element has none to copy. */}
        <div className="demo-capture-surface" aria-hidden="true" inert>
          {still && (
            <div
              ref={stageRef}
              className="demo-capture-surface__frame"
              style={{ width: still.width, height: still.height }}
            >
              <DemoStage
                key={still.token}
                beat={still.beat}
                progress={1}
                diagram={diagram}
                still
                className="demo-stage--fill"
              />
            </div>
          )}
        </div>
      </>
    ),
    [surfaceProps, still, diagram],
  );

  return { surface, captureBeats };
}
