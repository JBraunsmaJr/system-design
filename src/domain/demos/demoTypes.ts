/**
 * Demos: audience-facing presentations composed from the whole document.
 * See docs/demos.md for the design.
 *
 * A demo is an ordered list of segments. A segment references what it shows
 * (a scenario, an image) by id rather than copying it, so the demo follows
 * the document as it changes.
 */
import { normalizeMarking } from '../classification/marking.ts';
import { parseReleaseDemoNotes, type ReleaseDemoNotes } from '../timeline/releases.ts';
import { TREND_LENGTHS } from '../timeline/trend.ts';
import { type FeedbackItem, parseFeedbackItems } from './feedback.ts';

/** One state of a code segment: what the snippet looks like at one beat. */
export interface CodeState {
  id: string;
  /** Shown in the caption; "State 2" when empty. */
  title?: string;
  narration?: string;
  code: string;
  /**
   * What to emphasize, as typed: whole lines ("2-4, 7") and parts of lines
   * ("3:54-64", characters 54 to 64 of line 3). Everything else dims. Empty
   * means nothing is dimmed. Kept as text so an edit in progress ("2-") is
   * not thrown away; see parseEmphasis.
   */
  emphasis?: string;
  /** Authored output, shown in a panel under the code. Never executed. */
  output?: string;
}

interface DemoSegmentBase {
  id: string;
  /** For a scenario segment, empty means "use the scenario's own title". */
  title: string;
}

/** An existing scenario; each of its steps is a beat. */
export interface ScenarioSegment extends DemoSegmentBase {
  kind: 'scenario';
  scenarioId: string;
}

/** 'split' is the content with an image beside it. */
export type SlideLayout = 'title' | 'content' | 'split';

/** A templated slide. */
export interface SlideSegment extends DemoSegmentBase {
  kind: 'slide';
  layout: SlideLayout;
  /** A line under the title. A title slide's is its body. */
  subtitle?: string;
  /** Markdown. The subtitle of a title slide, the content of the others. */
  body: string;
  /** The image beside the text: a key of DemosDocument.media. 'split' only. */
  mediaId?: string;
  /** Shown under that image. */
  caption?: string;
  narration?: string;
}

/** A code snippet shown as a sequence of states; each state is a beat. */
export interface CodeSegment extends DemoSegmentBase {
  kind: 'code';
  /** A language id from codeRegistry.ts, or "plaintext". */
  language: string;
  /** The language the output is colored as: JSON, say. Plain when absent. */
  outputLanguage?: string;
  /** Mark the output lines that differ from the state before. */
  outputChanges?: boolean;
  /** Never empty. */
  states: CodeState[];
}

/** One image, or one video: `isVideo` of its media says which. */
export interface ImageSegment extends DemoSegmentBase {
  kind: 'image';
  /** A key of DemosDocument.media; null until an image is chosen. */
  mediaId: string | null;
  /** Shown with it on the slide; the narration is what is said about it. */
  caption?: string;
  narration?: string;
}

/** Dates and what happened on them, an entry a line. */
export interface TimelineSegment extends DemoSegmentBase {
  kind: 'timeline';
  /** As typed: "2024 OCT: Published the MVP" (timelineEntries.ts). */
  entries: string;
  /** Next goes through the entries of a page rather than on to the next. */
  oneAtATime?: true;
  narration?: string;
}

export type PlanSegmentView =
  'gantt' | 'pi' | 'sprint' | 'features' | 'retro' | 'release' | 'delivered' | 'trend';
/** What Next steps through: nothing, a Gantt chart's sprints, its rows (or
 * a feature at a time), the features that are at risk or off track, or what
 * changed in a retrospective. */
export type PlanStepping = 'none' | 'sprint' | 'row' | 'flagged' | 'changes';

/**
 * Part of the plan (planViews.ts): a Gantt chart, a summary of one PI or
 * one sprint, where the features stand, a retrospective of a sprint or a
 * PI, what a release or a sprint delivered, or how the last sprints went.
 * Like a scenario segment it says what to show and holds none of it, so the
 * stage shows the plan as it is when the demo is given.
 */
export interface PlanSegment extends DemoSegmentBase {
  kind: 'plan';
  view: PlanSegmentView;
  /** The PI charted or summarized. A Gantt chart with neither this nor an
   * epic charts the whole plan. */
  piId?: string;
  /** The epic whose work a Gantt chart shows. */
  epicId?: string;
  /** The sprint summarized, or looked back over. A retrospective with
   * neither this nor a PI is of the sprint in progress, else the one most
   * recently finished. What was delivered is the same, but stays with the
   * sprint before until the one in progress is past its middle. */
  sprintId?: string;
  /** Feature status only: the team member whose features are shown.
   * Absent shows every feature. */
  championId?: string;
  /** Feature status only: every champion in turn, each with their own
   * features, rather than one list. Not with `championId`. */
  champions?: 'each';
  /** Gantt of the whole plan or a PI only: a row for every work item
   * rather than for every epic. */
  rows?: 'items';
  /** Gantt ('sprint', 'row') and feature status ('row': a feature at a
   * time; 'flagged': the ones at risk or off track, opened where they are
   * listed) and a retrospective ('changes': what was added late, what
   * carried over and what was removed, a list at a time). Absent means
   * 'none'. */
  stepping?: PlanStepping;
  /** Retrospective only: also show the working days spent in each status. */
  time?: true;
  /** Release only: the release shown, epic by epic. */
  releaseId?: string;
  /** Release and delivered: end on the release, or the sprint or PI, that
   * comes next. */
  next?: true;
  /** With `next`, which release that is. Absent means the one that follows
   * (releaseAfter), whichever it is when the demo is given. */
  nextReleaseId?: string;
  /** Release only: leave security out, with the tickets for it. Absent means
   * it is shown when the release has scans. */
  security?: false;
  /** Release only: with security shown, also name each vulnerability that was
   * resolved. Absent means they are only counted. */
  resolved?: true;
  /** Delivered only: what is said of each epic and the demo played after it,
   * by the sprint or PI it was written for. One segment serves every review,
   * and what was said at the last one is not said again at the next. */
  notes?: Record<string, ReleaseDemoNotes>;
  /** Trend only: of program increments rather than of sprints. */
  trendOf?: 'pi';
  /** Trend only: how many are shown. Absent is DEFAULT_TREND_LENGTH. */
  last?: number;
  narration?: string;
}

export type DemoSegment =
  ScenarioSegment | SlideSegment | CodeSegment | ImageSegment | PlanSegment | TimelineSegment;
export type DemoSegmentKind = DemoSegment['kind'];

export interface Demo {
  id: string;
  title: string;
  /** ISO time; demos are listed oldest first. */
  createdAt: string;
  /** The classification its slides are marked with. Absent follows the
   * workspace; empty is no marking, which is not the same (marking.ts). */
  classification?: string;
  segments: DemoSegment[];
}

/**
 * An image or a video a demo shows. Addressed by the SHA-256 of its bytes, so
 * the same image added twice - or imported again from a file - is one entry.
 */
export interface DemoMedia {
  /** Lowercase hex SHA-256 of the bytes. */
  id: string;
  name: string;
  mimeType: string;
  /** Bytes. */
  size: number;
  /** The image itself, where the document keeps it. Absent when the store
   * does (docs/store-images.md): it is then fetched by its hash. */
  dataUrl?: string;
}

export const isVideo = (media: Pick<DemoMedia, 'mimeType'>): boolean =>
  media.mimeType.startsWith('video/');

export interface DemosDocument {
  demos: Demo[];
  media: Record<string, DemoMedia>;
  /**
   * Feedback kept in the document: what people said about the demos where
   * there is no store to keep it (feedback.ts). A workspace document's is
   * kept by the store instead, so that people who may only read the
   * document can leave some.
   */
  feedback: FeedbackItem[];
}

export const EMPTY_DEMOS_DOCUMENT: DemosDocument = { demos: [], media: {}, feedback: [] };

export const SEGMENT_KIND_LABELS: Record<DemoSegmentKind, string> = {
  scenario: 'Scenario',
  slide: 'Slide',
  code: 'Code',
  image: 'Image or video',
  plan: 'Plan',
  timeline: 'Timeline',
};

// ---------------------------------------------------------------------------
// Reading a file
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const optionalText = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;

/** What a delivered segment says, by what it was written for. */
function parseNotes(raw: unknown): Record<string, ReleaseDemoNotes> | undefined {
  if (!isRecord(raw) || Array.isArray(raw)) return undefined;
  const notes = Object.entries(raw).flatMap(([scopeId, value]) => {
    const parsed = parseReleaseDemoNotes(value);
    return parsed ? [[scopeId, parsed] as const] : [];
  });
  return notes.length > 0 ? Object.fromEntries(notes) : undefined;
}

function parseCodeState(raw: unknown): CodeState | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  const code = text(raw.code);
  return {
    id: raw.id,
    code,
    ...(optionalText(raw.title) ? { title: raw.title as string } : {}),
    ...(optionalText(raw.narration) ? { narration: raw.narration as string } : {}),
    ...(optionalText(raw.emphasis) ? { emphasis: raw.emphasis as string } : {}),
    ...(optionalText(raw.output) ? { output: raw.output as string } : {}),
  };
}

function parseSegment(raw: unknown): DemoSegment | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  const base = { id: raw.id, title: text(raw.title) };
  const narration = optionalText(raw.narration);
  switch (raw.kind) {
    case 'scenario':
      if (typeof raw.scenarioId !== 'string') return null;
      return { ...base, kind: 'scenario', scenarioId: raw.scenarioId };
    case 'slide':
      return {
        ...base,
        kind: 'slide',
        layout: raw.layout === 'title' || raw.layout === 'split' ? raw.layout : 'content',
        body: text(raw.body),
        ...(optionalText(raw.subtitle) ? { subtitle: raw.subtitle as string } : {}),
        ...(optionalText(raw.mediaId) ? { mediaId: raw.mediaId as string } : {}),
        ...(optionalText(raw.caption) ? { caption: raw.caption as string } : {}),
        ...(narration ? { narration } : {}),
      };
    case 'code': {
      const states = Array.isArray(raw.states)
        ? raw.states.map(parseCodeState).filter((s): s is CodeState => s !== null)
        : [];
      // A code segment always has a state to show.
      if (states.length === 0) states.push({ id: `${raw.id}-state`, code: '' });
      return {
        ...base,
        kind: 'code',
        language: text(raw.language, 'plaintext'),
        ...(optionalText(raw.outputLanguage)
          ? { outputLanguage: raw.outputLanguage as string }
          : {}),
        ...(raw.outputChanges === true ? { outputChanges: true } : {}),
        states,
      };
    }
    case 'image':
      return {
        ...base,
        kind: 'image',
        mediaId: typeof raw.mediaId === 'string' ? raw.mediaId : null,
        ...(optionalText(raw.caption) ? { caption: raw.caption as string } : {}),
        ...(narration ? { narration } : {}),
      };
    case 'timeline':
      return {
        ...base,
        kind: 'timeline',
        entries: text(raw.entries),
        ...(raw.oneAtATime === true ? { oneAtATime: true as const } : {}),
        ...(narration ? { narration } : {}),
      };
    case 'plan': {
      const view =
        raw.view === 'pi' ||
        raw.view === 'sprint' ||
        raw.view === 'features' ||
        raw.view === 'retro' ||
        raw.view === 'release' ||
        raw.view === 'delivered' ||
        raw.view === 'trend'
          ? raw.view
          : 'gantt';
      const id = (v: unknown) => optionalText(v);
      const looksBack = view === 'retro' || view === 'delivered';
      const notes = parseNotes(raw.notes);
      return {
        ...base,
        kind: 'plan',
        view,
        // What looks back is of a sprint or of a PI, never both.
        ...(view !== 'features' &&
        view !== 'release' &&
        view !== 'trend' &&
        id(raw.piId) &&
        !(looksBack && id(raw.sprintId))
          ? { piId: raw.piId as string }
          : {}),
        ...(view === 'features' && id(raw.championId)
          ? { championId: raw.championId as string }
          : {}),
        ...(view === 'features' && !id(raw.championId) && raw.champions === 'each'
          ? { champions: 'each' as const }
          : {}),
        ...(view === 'features' && (raw.stepping === 'row' || raw.stepping === 'flagged')
          ? { stepping: raw.stepping }
          : {}),
        ...(view === 'gantt' && id(raw.epicId) ? { epicId: raw.epicId as string } : {}),
        ...((view === 'sprint' || looksBack) && id(raw.sprintId)
          ? { sprintId: raw.sprintId as string }
          : {}),
        ...(view === 'retro' && raw.stepping === 'changes' ? { stepping: 'changes' as const } : {}),
        ...(view === 'retro' && raw.time === true ? { time: true as const } : {}),
        ...(view === 'release' && id(raw.releaseId) ? { releaseId: raw.releaseId as string } : {}),
        ...(view === 'release' && raw.next === true
          ? {
              next: true as const,
              ...(id(raw.nextReleaseId) ? { nextReleaseId: raw.nextReleaseId as string } : {}),
            }
          : {}),
        ...(view === 'release' && raw.security === false ? { security: false as const } : {}),
        ...(view === 'release' && raw.resolved === true ? { resolved: true as const } : {}),
        ...(view === 'delivered' && raw.next === true ? { next: true as const } : {}),
        // Kept whatever is shown: they are typed, and showing something else
        // for a moment does not throw them away.
        ...(notes ? { notes } : {}),
        ...(view === 'trend' && raw.trendOf === 'pi' ? { trendOf: 'pi' as const } : {}),
        ...(view === 'trend' && TREND_LENGTHS.includes(raw.last as number)
          ? { last: raw.last as number }
          : {}),
        ...(view === 'gantt' && raw.rows === 'items' && !id(raw.epicId) ? { rows: 'items' } : {}),
        ...(view === 'gantt' && (raw.stepping === 'sprint' || raw.stepping === 'row')
          ? { stepping: raw.stepping }
          : {}),
        ...(narration ? { narration } : {}),
      };
    }
    default:
      // A kind this build does not know: dropped, like a malformed entry.
      return null;
  }
}

export function parseDemo(raw: unknown): Demo | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  return {
    id: raw.id,
    title: text(raw.title, 'Untitled demo'),
    createdAt: text(raw.createdAt, new Date(0).toISOString()),
    ...(typeof raw.classification === 'string'
      ? { classification: normalizeMarking(raw.classification) }
      : {}),
    segments: Array.isArray(raw.segments)
      ? raw.segments.map(parseSegment).filter((s): s is DemoSegment => s !== null)
      : [],
  };
}

/** What may be written into a document: images, videos, and attached files,
 * which are all kept as plain bytes. Never a type a browser would run. */
const INLINE_DATA_URL = /^data:(image\/|video\/|application\/octet-stream[;,])/;

export function parseDemoMedia(raw: unknown): DemoMedia | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  // Inline, or kept by the store: never an address of somewhere else.
  const stored = raw.dataUrl === undefined && /^[0-9a-f]{64}$/.test(raw.id);
  const inline = typeof raw.dataUrl === 'string' && INLINE_DATA_URL.test(raw.dataUrl);
  if (!stored && !inline) return null;
  return {
    id: raw.id,
    name: text(raw.name, 'image'),
    mimeType: text(raw.mimeType, 'image/png'),
    size: typeof raw.size === 'number' && raw.size >= 0 ? raw.size : 0,
    ...(inline ? { dataUrl: raw.dataUrl as string } : {}),
  };
}

/**
 * Demos and their media from a file. A malformed demo, segment or image is
 * dropped rather than failing the whole file - one bad entry should not take
 * everything else in the document with it.
 */
export function parseDemosDocument(
  rawDemos: unknown,
  rawMedia: unknown,
  rawFeedback?: unknown,
): DemosDocument {
  const demos = Array.isArray(rawDemos)
    ? rawDemos.map(parseDemo).filter((d): d is Demo => d !== null)
    : [];
  const media: Record<string, DemoMedia> = {};
  if (isRecord(rawMedia)) {
    for (const [id, entry] of Object.entries(rawMedia)) {
      const parsed = parseDemoMedia(entry);
      // The key is the address; an entry filed under another id is not it.
      if (parsed && parsed.id === id) media[id] = parsed;
    }
  }
  return { demos, media, feedback: parseFeedbackItems(rawFeedback) };
}

/** Listed oldest first; the id settles two made in the same millisecond. */
export function sortDemos(demos: Demo[]): Demo[] {
  return [...demos].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/** The media a set of demos still points at. */
export function referencedMediaIds(demos: readonly Demo[]): Set<string> {
  const ids = new Set<string>();
  for (const demo of demos) {
    for (const segment of demo.segments) {
      // Kept for a slide that shows it in another layout: changing back
      // brings it back.
      if ((segment.kind === 'image' || segment.kind === 'slide') && segment.mediaId) {
        ids.add(segment.mediaId);
      }
    }
  }
  return ids;
}
