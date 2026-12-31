import type { Edge, Node } from '@xyflow/react';
import type { Scenario } from '../canvas/types';
import { markingFilePrefix } from '../classification/marking.ts';

/**
 * Pure planning for exporting a scenario as slides, images or a video:
 * what each step shows, how the frame is laid out, how long each step is on
 * screen, and what the files are called. No DOM here, so it is all unit
 * tested in Node (scenarioExportPlan.verify.ts).
 */

export type ScenarioExportFormat = 'pdf' | 'png' | 'gif' | 'mp4';

export interface ScenarioExportOptions {
  format: ScenarioExportFormat;
  /** Draw the header (scenario, level, step count) and the step's title
   * and narration on each image or video frame. PDF slides always have
   * them, as real text. */
  captions: boolean;
  /** PDF only: a first slide with the scenario's title and its steps. */
  titleSlide: boolean;
  /** GIF and MP4: how long each step is on screen. 'auto' reads it from
   * the step's title and narration. */
  secondsPerStep: 'auto' | number;
  /** GIF and MP4: fade from one step to the next instead of cutting. */
  crossfade: boolean;
  /** How large the pictures are rendered. */
  quality: ExportQuality;
}

export const DEFAULT_EXPORT_OPTIONS: ScenarioExportOptions = {
  format: 'pdf',
  captions: true,
  titleSlide: true,
  secondsPerStep: 'auto',
  crossfade: true,
  quality: 'standard',
};

/**
 * How large an export is rendered. Frames are laid out on a 1920x1080 grid
 * whatever the quality; a higher one renders that same layout with more
 * pixels, so text and lines are sharper rather than smaller.
 */
export type ExportQuality = 'standard' | 'high' | 'ultra';

export const EXPORT_QUALITIES: { id: ExportQuality; label: string; scale: number }[] = [
  { id: 'standard', label: 'Standard', scale: 1 },
  { id: 'high', label: 'High', scale: 4 / 3 },
  { id: 'ultra', label: 'Ultra', scale: 2 },
];

const qualityScale = (quality: ExportQuality): number =>
  EXPORT_QUALITIES.find((q) => q.id === quality)?.scale ?? 1;

/** The size of the file's pictures, in pixels. */
export function exportSize(options: Pick<ScenarioExportOptions, 'format' | 'quality'>): {
  width: number;
  height: number;
} {
  const scale = qualityScale(options.quality);
  const base =
    options.format === 'gif'
      ? { width: GIF_WIDTH, height: GIF_HEIGHT }
      : { width: FRAME_WIDTH, height: FRAME_HEIGHT };
  return { width: Math.round(base.width * scale), height: Math.round(base.height * scale) };
}

/**
 * How many pixels each unit of the 1920x1080 layout is rendered with. A GIF
 * is at most 1920 wide, so its frames never need more than one.
 */
export function exportPixelScale(
  options: Pick<ScenarioExportOptions, 'format' | 'quality'>,
): number {
  return options.format === 'gif' ? 1 : qualityScale(options.quality);
}

/** One step, resolved against the current diagram. */
export interface ScenarioFramePlan {
  index: number;
  /** "Step 3", when the step has no title of its own. */
  title: string;
  narration: string;
  path: string[];
  levelLabel: string;
  /** False when the step's sub-diagram no longer exists. */
  levelExists: boolean;
  /** Focus ids that still exist at the step's level. */
  focusNodeIds: string[];
  focusEdgeIds: string[];
  /** The nodes the camera frames: the focused nodes, else the ends of the
   * focused edges, else the whole level (empty when the level is empty). */
  frameNodeIds: string[];
  /** Focus ids that no longer exist - deleted since the step was made. */
  missingCount: number;
  /** The picture already shows the title (a demo's slide does), so the
   * caption leaves it out rather than say it twice. */
  titleInPicture?: boolean;
  /** Text in the picture that takes time to read: a timeline's. */
  charactersInPicture?: number;
}

/** A step as the timeline needs it. `clipSeconds` is the length of a video it
 * plays, which it stays on screen for. */
export type TimedStep = Pick<ScenarioFramePlan, 'title' | 'narration' | 'charactersInPicture'> & {
  clipSeconds?: number;
};

type FlatData = { parentPath?: string[] } | undefined;

function parentPathOf(el: Node | Edge): string[] {
  return (el.data as FlatData)?.parentPath ?? [];
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * Resolves every step of a scenario against the diagram (flat,
 * parentPath-tagged nodes and edges, as the document stores hold them).
 */
export function planScenarioFrames(
  scenario: Scenario,
  nodes: readonly Node[],
  edges: readonly Edge[],
  levelLabel: (path: string[]) => string,
): ScenarioFramePlan[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  return scenario.steps.map((step, index) => {
    const path = step.path ?? [];
    // A level exists when every node on the path is where the path says it is.
    const levelExists = path.every((id, i) => {
      const node = nodeById.get(id);
      return node !== undefined && samePath(parentPathOf(node), path.slice(0, i));
    });
    const levelNodes = levelExists ? nodes.filter((n) => samePath(parentPathOf(n), path)) : [];
    const levelEdges = levelExists ? edges.filter((e) => samePath(parentPathOf(e), path)) : [];
    const levelNodeIds = new Set(levelNodes.map((n) => n.id));
    const edgeById = new Map(levelEdges.map((e) => [e.id, e]));

    const focusNodeIds = step.focusNodeIds.filter((id) => levelNodeIds.has(id));
    const focusEdgeIds = step.focusEdgeIds.filter((id) => edgeById.has(id));
    const missingCount =
      step.focusNodeIds.length -
      focusNodeIds.length +
      (step.focusEdgeIds.length - focusEdgeIds.length);

    let frameNodeIds = focusNodeIds;
    if (frameNodeIds.length === 0 && focusEdgeIds.length > 0) {
      const ends = new Set<string>();
      for (const id of focusEdgeIds) {
        const edge = edgeById.get(id)!;
        if (levelNodeIds.has(edge.source)) ends.add(edge.source);
        if (levelNodeIds.has(edge.target)) ends.add(edge.target);
      }
      frameNodeIds = [...ends];
    }
    if (frameNodeIds.length === 0) {
      // Top-level nodes of the level only: a group's children come along
      // with it when the capture frames it.
      frameNodeIds = levelNodes.filter((n) => !n.parentId).map((n) => n.id);
    }

    return {
      index,
      title: step.title?.trim() || `Step ${index + 1}`,
      narration: step.narration?.trim() ?? '',
      path,
      // The breadcrumb of a deleted level would read "Untitled"; say what happened.
      levelLabel: levelExists ? levelLabel(path) : 'Deleted sub-diagram',
      levelExists,
      focusNodeIds,
      focusEdgeIds,
      frameNodeIds,
      missingCount,
    };
  });
}

// ---------------------------------------------------------------------------
// Frame layout
// ---------------------------------------------------------------------------

/** Every export renders at 1080p; GIFs are scaled down from it. */
export const FRAME_WIDTH = 1920;
export const FRAME_HEIGHT = 1080;
export const GIF_WIDTH = 960;
export const GIF_HEIGHT = 540;

/** A classification banner, at the top and again at the bottom. */
export const BANNER_HEIGHT = 40;
export const BANNER_TEXT_SIZE = 24;
export const HEADER_HEIGHT = 72;
export const CAPTION_PADDING_X = 64;
export const CAPTION_PADDING_Y = 32;
export const CAPTION_TITLE_SIZE = 40;
export const CAPTION_TITLE_LINE = 52;
export const CAPTION_GAP = 12;
export const CAPTION_TEXT_SIZE = 28;
export const CAPTION_TEXT_LINE = 40;
/** Narration beyond this is cut with an ellipsis on images and video. */
export const MAX_NARRATION_LINES = 4;

export interface FrameLayout {
  width: number;
  height: number;
  /** Of the band above everything else and the one below; 0 when the frame
   * has no classification marking. */
  bannerHeight: number;
  /** 0 when captions are off. Under the banner. */
  headerHeight: number;
  /** The diagram's rectangle. */
  diagram: { x: number; y: number; width: number; height: number };
  /** The caption band below the diagram; height 0 when captions are off. */
  caption: { x: number; y: number; width: number; height: number };
  /** How many narration lines the caption band has room for. */
  narrationLines: number;
}

/**
 * One layout for every frame of an export, sized for the step with the
 * longest narration, so the diagram does not jump between steps in a video.
 * `narrationLinesNeeded` is the most lines any step's narration wraps to;
 * `isMarked` leaves room for a classification banner at the top and bottom.
 */
export function frameLayout(
  captions: boolean,
  narrationLinesNeeded: number,
  isMarked = false,
): FrameLayout {
  const bannerHeight = isMarked ? BANNER_HEIGHT : 0;
  const bottom = FRAME_HEIGHT - bannerHeight;
  if (!captions) {
    return {
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
      bannerHeight,
      headerHeight: 0,
      diagram: { x: 0, y: bannerHeight, width: FRAME_WIDTH, height: bottom - bannerHeight },
      caption: { x: 0, y: bottom, width: FRAME_WIDTH, height: 0 },
      narrationLines: 0,
    };
  }
  const narrationLines = Math.max(0, Math.min(MAX_NARRATION_LINES, narrationLinesNeeded));
  const captionHeight =
    CAPTION_PADDING_Y * 2 +
    CAPTION_TITLE_LINE +
    (narrationLines > 0 ? CAPTION_GAP + narrationLines * CAPTION_TEXT_LINE : 0);
  const top = bannerHeight + HEADER_HEIGHT;
  const diagramHeight = bottom - top - captionHeight;
  return {
    width: FRAME_WIDTH,
    height: FRAME_HEIGHT,
    bannerHeight,
    headerHeight: HEADER_HEIGHT,
    diagram: { x: 0, y: top, width: FRAME_WIDTH, height: diagramHeight },
    caption: {
      x: 0,
      y: top + diagramHeight,
      width: FRAME_WIDTH,
      height: captionHeight,
    },
    narrationLines,
  };
}

/**
 * Greedy word wrap. `measure` returns a string's width in the same units as
 * `maxWidth` (a canvas's measureText in the browser, a stub in tests). Hard
 * line breaks in the text are kept. When `maxLines` cuts the text short the
 * last line ends in an ellipsis. A single word wider than the line is broken
 * by characters rather than overflowing.
 */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
  maxLines = Infinity,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.split(/\r?\n/);
  outer: for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (paragraphs.length > 1) lines.push('');
      continue;
    }
    let line = '';
    for (let word of words) {
      // A word too long for any line is split across lines.
      while (measure(word) > maxWidth) {
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut)) > maxWidth) cut--;
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
        if (lines.length > maxLines) break outer;
      }
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
      if (lines.length > maxLines) break outer;
    }
    lines.push(line);
    if (lines.length > maxLines) break;
  }
  // Blank lines from consecutive newlines at the end carry nothing.
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length <= maxLines) return lines;

  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 0 && measure(`${last}…`) > maxWidth) {
    last = last.slice(0, -1).trimEnd();
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

// ---------------------------------------------------------------------------
// Timing (GIF and MP4)
// ---------------------------------------------------------------------------

export const AUTO_MIN_SECONDS = 3;
export const AUTO_MAX_SECONDS = 15;
/** Reading speed for 'auto': roughly 200 words a minute. */
const SECONDS_PER_CHARACTER = 0.06;
export const CROSSFADE_SECONDS = 0.5;
/** Frames drawn across one crossfade: smooth in a video, and fewer in a GIF,
 * where every frame is a full image and adds to the file's size. */
export const CROSSFADE_FRAMES = { mp4: 15, gif: 4 } as const;

/**
 * MP4s are written at a constant frame rate, repeating a held step's frame,
 * rather than as one frame lasting several seconds. Both are valid MP4, but
 * many players - Windows' Media Player and Movies & TV, PowerPoint, chat
 * previews - freeze, stutter or seek wrongly on the latter. 15 fade frames
 * over half a second is exactly one fade frame per video frame.
 */
export const MP4_FPS = 30;

/** How long a step stays on screen, in seconds. */
export function stepHoldSeconds(
  step: TimedStep,
  secondsPerStep: ScenarioExportOptions['secondsPerStep'],
): number {
  if (secondsPerStep !== 'auto') return Math.max(0.5, secondsPerStep);
  const characters = step.title.length + step.narration.length + (step.charactersInPicture ?? 0);
  const seconds = AUTO_MIN_SECONDS + characters * SECONDS_PER_CHARACTER;
  return Math.round(Math.min(AUTO_MAX_SECONDS, Math.max(AUTO_MIN_SECONDS, seconds)) * 10) / 10;
}

/** A frame of the video: either one step held still, or a fade between two. */
export type TimelineFrame =
  | { kind: 'hold'; step: number; start: number; duration: number }
  | { kind: 'fade'; from: number; to: number; mix: number; start: number; duration: number };

/**
 * The frames of a GIF or video, in seconds. A step is held for its time;
 * with crossfades, the fade into the next step takes the end of the hold,
 * so the total length is the same either way.
 */
export function buildTimeline(
  steps: readonly TimedStep[],
  options: Pick<ScenarioExportOptions, 'secondsPerStep' | 'crossfade'>,
  fadeFrames: number = CROSSFADE_FRAMES.mp4,
): TimelineFrame[] {
  const frames: TimelineFrame[] = [];
  let t = 0;
  steps.forEach((step, i) => {
    const still = stepHoldSeconds(step, options.secondsPerStep);
    const fades = options.crossfade && i < steps.length - 1;
    const fade = fades ? Math.min(CROSSFADE_SECONDS, still / 2) : 0;
    // A video is played to its end, and faded from after it.
    const hold = Math.max(still, (step.clipSeconds ?? 0) + fade);
    frames.push({ kind: 'hold', step: i, start: round(t), duration: round(hold - fade) });
    t += hold - fade;
    if (fades) {
      const each = fade / fadeFrames;
      for (let f = 1; f <= fadeFrames; f++) {
        frames.push({
          kind: 'fade',
          from: i,
          to: i + 1,
          mix: f / (fadeFrames + 1),
          start: round(t),
          duration: round(each),
        });
        t += each;
      }
    }
  });
  return frames;
}

/**
 * How many constant-rate video frames each timeline frame covers. Each
 * frame's start and end are rounded to the frame grid, and timeline frames
 * are contiguous, so the counts add up to the video's length with no drift.
 */
export function videoFrameCounts(timeline: readonly TimelineFrame[], fps: number): number[] {
  return timeline.map((f) => {
    const first = Math.round(f.start * fps);
    const end = Math.round((f.start + f.duration) * fps);
    // A frame too short for the grid still shows for one frame.
    return Math.max(1, end - first);
  });
}

function round(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

// ---------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------

export function safeFileName(title: string, fallback = 'scenario'): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 60)
      .replace(/-$/, '') || fallback
  );
}

/** "03-check-credentials.png", zero-padded so the files sort in order. */
export function stepFileName(
  step: Pick<ScenarioFramePlan, 'index' | 'title'>,
  total: number,
  marking = '',
) {
  const digits = Math.max(2, String(total).length);
  const number = String(step.index + 1).padStart(digits, '0');
  return `${markingFilePrefix(marking)}${number}-${safeFileName(step.title, 'step')}.png`;
}

/** "sign-in.pdf", or "CUI_sign-in.pdf" when it is marked. */
export function exportFileName(
  scenarioTitle: string,
  format: ScenarioExportFormat,
  marking = '',
): string {
  const base = markingFilePrefix(marking) + safeFileName(scenarioTitle);
  return format === 'png' ? `${base}-steps.zip` : `${base}.${format}`;
}
