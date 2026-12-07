/**
 * A demo resolved into beats (pure).
 *
 * A beat is one stop of the presentation: what Next advances to. Segments
 * hold references, so this is where they are looked up - and where a
 * reference to something that no longer exists becomes a placeholder beat
 * instead of a hole in the demo.
 */
import type { Scenario, ScenarioStep } from '../canvas/types.ts';
import type {
  CodeSegment,
  CodeState,
  Demo,
  DemoMedia,
  DemoSegment,
  ImageSegment,
  SlideSegment,
} from './demoTypes.ts';

interface BeatBase {
  /** Unique within the demo, and stable while the demo is edited around it. */
  key: string;
  /** Position in the demo, from 0. */
  index: number;
  segmentId: string;
  segmentIndex: number;
  /** The segment's name, for the header: "Sign-in flow". */
  segmentTitle: string;
  /** The caption. */
  title: string;
  narration: string;
}

export interface ScenarioBeat extends BeatBase {
  kind: 'scenario';
  scenario: Scenario;
  step: ScenarioStep;
  stepIndex: number;
}

export interface SlideBeat extends BeatBase {
  kind: 'slide';
  segment: SlideSegment;
}

export interface CodeBeat extends BeatBase {
  kind: 'code';
  segment: CodeSegment;
  state: CodeState;
  stateIndex: number;
}

export interface ImageBeat extends BeatBase {
  kind: 'image';
  segment: ImageSegment;
  media: DemoMedia;
}

/** Stands in for a segment that has nothing to show, and says why. */
export interface PlaceholderBeat extends BeatBase {
  kind: 'placeholder';
  /** True when a reference no longer resolves, as opposed to the segment
   * simply not being filled in yet. */
  missing: boolean;
  message: string;
}

export type DemoBeat = ScenarioBeat | SlideBeat | CodeBeat | ImageBeat | PlaceholderBeat;

export interface DemoSources {
  scenarios: readonly Scenario[];
  media: Readonly<Record<string, DemoMedia>>;
}

/** What a segment is called in lists and headers. */
export function segmentDisplayTitle(
  segment: DemoSegment,
  scenarios: readonly Scenario[],
  index: number,
): string {
  const own = segment.title.trim();
  if (own) return own;
  if (segment.kind === 'scenario') {
    const scenario = scenarios.find((s) => s.id === segment.scenarioId);
    return scenario?.title.trim() || 'Scenario';
  }
  const noun = { slide: 'Slide', code: 'Code', image: 'Image' }[segment.kind];
  return `${noun} ${index + 1}`;
}

type Unplaced<B extends DemoBeat = DemoBeat> = B extends DemoBeat
  ? Omit<B, 'index' | 'segmentId' | 'segmentIndex' | 'segmentTitle'>
  : never;

function segmentBeats(segment: DemoSegment, sources: DemoSources, title: string): Unplaced[] {
  switch (segment.kind) {
    case 'scenario': {
      const scenario = sources.scenarios.find((s) => s.id === segment.scenarioId);
      if (!scenario) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: true,
            title,
            narration: '',
            message: 'This scenario no longer exists',
          },
        ];
      }
      if (scenario.steps.length === 0) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: false,
            title,
            narration: '',
            message: 'This scenario has no steps yet',
          },
        ];
      }
      return scenario.steps.map((step, stepIndex) => ({
        kind: 'scenario',
        key: `${segment.id}:${step.id}`,
        scenario,
        step,
        stepIndex,
        title: step.title?.trim() || `Step ${stepIndex + 1}`,
        narration: step.narration?.trim() ?? '',
      }));
    }
    case 'slide':
      return [
        {
          kind: 'slide',
          key: segment.id,
          segment,
          title,
          narration: segment.narration?.trim() ?? '',
        },
      ];
    case 'code':
      return segment.states.map((state, stateIndex) => ({
        kind: 'code',
        key: `${segment.id}:${state.id}`,
        segment,
        state,
        stateIndex,
        title:
          state.title?.trim() ||
          (segment.states.length > 1 ? `${title} (${stateIndex + 1})` : title),
        narration: state.narration?.trim() ?? '',
      }));
    case 'image': {
      const narration = segment.narration?.trim() ?? '';
      if (!segment.mediaId) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: false,
            title,
            narration,
            message: 'No image chosen yet',
          },
        ];
      }
      const media = sources.media[segment.mediaId];
      if (!media) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: true,
            title,
            narration,
            message: 'This image is not available here',
          },
        ];
      }
      return [{ kind: 'image', key: segment.id, segment, media, title, narration }];
    }
  }
}

/** Every beat of a demo, in order. */
export function planDemoBeats(demo: Demo, sources: DemoSources): DemoBeat[] {
  const beats: DemoBeat[] = [];
  demo.segments.forEach((segment, segmentIndex) => {
    const segmentTitle = segmentDisplayTitle(segment, sources.scenarios, segmentIndex);
    for (const beat of segmentBeats(segment, sources, segmentTitle)) {
      beats.push({
        ...beat,
        index: beats.length,
        segmentId: segment.id,
        segmentIndex,
        segmentTitle,
      } as DemoBeat);
    }
  });
  return beats;
}

/** The first beat of a segment, or -1 when the segment is not in the demo. */
export function firstBeatOfSegment(beats: readonly DemoBeat[], segmentId: string): number {
  return beats.findIndex((b) => b.segmentId === segmentId);
}

/** The beat showing one state of a code segment, or -1. */
export function beatOfCodeState(beats: readonly DemoBeat[], stateId: string): number {
  return beats.findIndex((b) => b.kind === 'code' && b.state.id === stateId);
}

/** How many segments point at something that no longer exists. */
export function countMissingReferences(beats: readonly DemoBeat[]): number {
  return beats.filter((b) => b.kind === 'placeholder' && b.missing).length;
}

/**
 * The state a code beat animates from: the previous beat's, when that is the
 * state just before it in the same segment. Arriving any other way - from
 * another segment, or by jumping - shows the state as it is.
 */
export function codeStateBefore(
  beats: readonly DemoBeat[],
  fromIndex: number | null,
  toIndex: number,
): CodeState | null {
  const to = beats[toIndex];
  const from = fromIndex === null ? undefined : beats[fromIndex];
  if (!to || to.kind !== 'code' || !from || from.kind !== 'code') return null;
  if (from.segmentId !== to.segmentId) return null;
  return Math.abs(from.stateIndex - to.stateIndex) === 1 ? from.state : null;
}
