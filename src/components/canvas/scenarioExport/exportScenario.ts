import {
  buildTimeline,
  CROSSFADE_FRAMES,
  exportFileName,
  exportPixelScale,
  exportSize,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  type FrameLayout,
  type ScenarioExportOptions,
  stepFileName,
} from '../../../domain/scenarioExport/scenarioExportPlan';
import { drawDiagram, drawFrame, type ExportTheme } from './composeFrame';
import { type CapturedStep, ExportCancelledError } from './useScenarioStepCapture';
import type { VideoRequest, VideoResponse } from './scenarioVideo.worker';

/**
 * Turns captured steps into the file the user asked for. Every format's
 * library is imported only when that format is chosen, and all of them are
 * bundled with the app - nothing here reaches outside it, so exporting works
 * the same on an air-gapped network.
 */

export interface ExportResult {
  blob: Blob;
  fileName: string;
  /** Anything the user should know about the file, e.g. a fallback codec. */
  note?: string;
}

export interface EncodeContext {
  steps: CapturedStep[];
  layout: FrameLayout;
  theme: ExportTheme;
  options: ScenarioExportOptions;
  scenarioTitle: string;
  documentTitle: string;
  /** The classification at the top and bottom of every frame and at the
   * start of the file's name. The layout has to have been made for it. */
  marking?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new ExportCancelledError();
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), type, quality),
  );
}

/**
 * A canvas for whole frames at the export's quality. Drawing on it is still
 * in 1920x1080 units: the context is scaled, so a higher quality draws the
 * same layout with more pixels.
 */
function frameCanvas(ctx: EncodeContext): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const scale = exportPixelScale(ctx.options);
  const c = canvas(Math.round(FRAME_WIDTH * scale), Math.round(FRAME_HEIGHT * scale));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.scale(scale, scale);
  return { c, g };
}

/** Every step drawn as a complete frame. */
async function composeFrames(ctx: EncodeContext): Promise<ImageBitmap[]> {
  const { c, g } = frameCanvas(ctx);
  const frames: ImageBitmap[] = [];
  for (const step of ctx.steps) {
    checkCancelled(ctx.signal);
    drawFrame(
      g,
      ctx.layout,
      step,
      { scenarioTitle: ctx.scenarioTitle, total: ctx.steps.length, marking: ctx.marking },
      ctx.theme,
    );
    frames.push(await createImageBitmap(c));
  }
  return frames;
}

async function exportPngZip(ctx: EncodeContext): Promise<ExportResult> {
  const { zipSync } = await import('fflate');
  const { c, g } = frameCanvas(ctx);
  const files: Record<string, Uint8Array> = {};
  for (const [i, step] of ctx.steps.entries()) {
    checkCancelled(ctx.signal);
    drawFrame(
      g,
      ctx.layout,
      step,
      { scenarioTitle: ctx.scenarioTitle, total: ctx.steps.length, marking: ctx.marking },
      ctx.theme,
    );
    const png = await toBlob(c, 'image/png');
    files[stepFileName(step.plan, ctx.steps.length, ctx.marking)] = new Uint8Array(
      await png.arrayBuffer(),
    );
    ctx.onProgress?.(i + 1, ctx.steps.length);
  }
  // Stored, not deflated: PNGs are already compressed.
  const zip = zipSync(files, { level: 0 });
  return {
    blob: new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    fileName: exportFileName(ctx.scenarioTitle, 'png', ctx.marking),
  };
}

async function exportPdf(ctx: EncodeContext): Promise<ExportResult> {
  const d = ctx.layout.diagram;
  const scale = exportPixelScale(ctx.options);
  const c = canvas(Math.round(d.width * scale), Math.round(d.height * scale));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.scale(scale, scale);
  const slides = [];
  for (const step of ctx.steps) {
    checkCancelled(ctx.signal);
    drawDiagram(g, { x: 0, y: 0, width: d.width, height: d.height }, step, ctx.theme);
    // JPEG: several times cheaper to embed than PNG; the capture is opaque.
    slides.push({
      index: step.plan.index,
      title: step.plan.title,
      titleInPicture: step.plan.titleInPicture,
      narration: step.plan.narration,
      levelLabel: step.plan.levelLabel,
      image: c.toDataURL('image/jpeg', scale > 1 ? 0.95 : 0.92),
    });
  }
  ctx.onProgress?.(0, 1);
  const { renderScenarioPdf } = await import('./renderScenarioPdf');
  const blob = await renderScenarioPdf({
    scenarioTitle: ctx.scenarioTitle,
    documentTitle: ctx.documentTitle,
    slides,
    layout: ctx.layout,
    marking: ctx.marking,
    titleSlide: ctx.options.titleSlide,
    theme: ctx.theme,
  });
  ctx.onProgress?.(1, 1);
  return { blob, fileName: exportFileName(ctx.scenarioTitle, 'pdf', ctx.marking) };
}

const CODEC_NAMES: Record<string, string> = { avc: 'H.264', vp9: 'VP9', av1: 'AV1' };

async function exportVideo(ctx: EncodeContext, kind: 'gif' | 'mp4'): Promise<ExportResult> {
  const frames = await composeFrames(ctx);
  const timeline = buildTimeline(
    // A GIF shows a video's first frame: it would be far too large with it.
    ctx.steps.map((s) => ({
      ...s.plan,
      clipSeconds: kind === 'mp4' ? s.clip?.seconds : undefined,
    })),
    ctx.options,
    CROSSFADE_FRAMES[kind],
  );
  const size = exportSize(ctx.options);
  // A module worker built into the app's own bundle (same origin).
  const worker = new Worker(new URL('./scenarioVideo.worker.ts', import.meta.url), {
    type: 'module',
  });
  try {
    const response = await new Promise<Extract<VideoResponse, { type: 'done' }>>(
      (resolve, reject) => {
        const onAbort = () => reject(new ExportCancelledError());
        ctx.signal?.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = (event: MessageEvent<VideoResponse>) => {
          const msg = event.data;
          if (msg.type === 'progress') ctx.onProgress?.(msg.done, msg.total);
          else if (msg.type === 'error') reject(new Error(msg.message));
          else resolve(msg);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          reject(new Error(event.message || 'The video encoder failed to start.'));
        };
        const request: VideoRequest = {
          kind,
          frames,
          timeline,
          ...size,
          clips: ctx.steps.map(({ clip }) => {
            if (!clip || kind === 'gif') return null;
            const { diagram: d } = ctx.layout;
            const [x, y] = [size.width / FRAME_WIDTH, size.height / FRAME_HEIGHT];
            return {
              blob: clip.blob,
              x: (d.x + clip.at.x * d.width) * x,
              y: (d.y + clip.at.y * d.height) * y,
              width: clip.at.width * d.width * x,
              height: clip.at.height * d.height * y,
            };
          }),
          // More pixels are asked for to see more detail: compress less to
          // keep it.
          highBitrate: ctx.options.quality !== 'standard',
        };
        worker.postMessage(request, frames);
      },
    );
    const type = kind === 'gif' ? 'image/gif' : 'video/mp4';
    const codec = response.codec;
    return {
      blob: new Blob([response.bytes], { type }),
      fileName: exportFileName(ctx.scenarioTitle, kind, ctx.marking),
      note:
        [
          kind === 'mp4' && codec && codec !== 'avc'
            ? `This browser can't encode H.264, so the video is ${CODEC_NAMES[codec] ?? codec}. ` +
              'It plays in browsers but may not in PowerPoint or Keynote.'
            : '',
          response.stillClips
            ? `${response.stillClips === 1 ? 'One video is' : `${response.stillClips} videos are`} shown as a still, because this browser can't read ${response.stillClips === 1 ? 'it' : 'them'} for an export.`
            : '',
          response.silentClips
            ? `${response.silentClips === 1 ? 'One video has' : `${response.silentClips} videos have`} no sound, because this browser can't read or write it for an export.`
            : '',
          response.soundCodec === 'opus'
            ? "This browser can't encode AAC, so the sound is Opus. " +
              'It plays in browsers but may be silent in PowerPoint, Keynote or QuickTime.'
            : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
    };
  } finally {
    worker.terminate();
    for (const f of frames) f.close();
  }
}

export function encodeScenario(ctx: EncodeContext): Promise<ExportResult> {
  switch (ctx.options.format) {
    case 'png':
      return exportPngZip(ctx);
    case 'pdf':
      return exportPdf(ctx);
    case 'gif':
      return exportVideo(ctx, 'gif');
    case 'mp4':
      return exportVideo(ctx, 'mp4');
  }
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the download a moment to start before the URL goes away.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
