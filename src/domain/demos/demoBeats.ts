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
  PlanSegment,
  SlideSegment,
} from './demoTypes.ts';
import {
  ganttInSprint,
  type PlanSources,
  type PlanView,
  planSegmentTitle,
  resolvePlanView,
} from './planViews.ts';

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

/** What a plan beat draws attention to: one sprint or one row of a chart. */
export interface PlanFocus {
  type: 'sprint' | 'row';
  id: string;
}

export interface PlanBeat extends BeatBase {
  kind: 'plan';
  segment: PlanSegment;
  /** The plan as it stood when the beats were worked out. */
  plan: PlanView;
  focus: PlanFocus | null;
}

/** Stands in for a segment that has nothing to show, and says why. */
export interface PlaceholderBeat extends BeatBase {
  kind: 'placeholder';
  /** True when a reference no longer resolves, as opposed to the segment
   * simply not being filled in yet. */
  missing: boolean;
  message: string;
}

export type DemoBeat = ScenarioBeat | SlideBeat | CodeBeat | ImageBeat | PlanBeat | PlaceholderBeat;

export interface DemoSources {
  scenarios: readonly Scenario[];
  media: Readonly<Record<string, DemoMedia>>;
  /** The document's plan, for plan segments. Without it they have nothing
   * to show. */
  plan?: PlanSources;
}

/** What a segment is called in lists and headers. */
export function segmentDisplayTitle(
  segment: DemoSegment,
  scenarios: readonly Scenario[],
  index: number,
  plan?: PlanSources,
): string {
  const own = segment.title.trim();
  if (own) return own;
  if (segment.kind === 'scenario') {
    const scenario = scenarios.find((s) => s.id === segment.scenarioId);
    return scenario?.title.trim() || 'Scenario';
  }
  // Named for what it shows: "PI 2026.1 plan", "Sprint 3 summary".
  if (segment.kind === 'plan') return planSegmentTitle(segment, plan);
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
    case 'plan': {
      const narration = segment.narration?.trim() ?? '';
      const plan = sources.plan
        ? resolvePlanView(segment, sources.plan)
        : { view: null, missing: false, message: 'The plan is not available here' };
      if (plan.view === null) {
        return [
          {
            kind: 'placeholder',
            key: segment.id,
            missing: plan.missing,
            title,
            narration,
            message: plan.message,
          },
        ];
      }
      const whole: Unplaced<PlanBeat> = {
        kind: 'plan',
        key: segment.id,
        segment,
        plan,
        focus: null,
        title,
        narration,
      };
      if (plan.view !== 'gantt' || !segment.stepping || segment.stepping === 'none') return [whole];
      // The whole chart first, then each sprint or row in turn. A sprint's
      // beat shows only what is in that sprint and says the sprint's goal -
      // and a sprint with nothing in it has no beat: there is nothing to
      // say about it. A row's beat says how far along it is.
      const steps: Unplaced<PlanBeat>[] =
        segment.stepping === 'sprint'
          ? plan.sprints.flatMap((sprint) => {
              const inSprint = ganttInSprint(plan, sprint.id);
              if (!inSprint) return [];
              return [
                {
                  ...whole,
                  plan: inSprint,
                  key: `${segment.id}:sprint:${sprint.id}`,
                  focus: { type: 'sprint', id: sprint.id },
                  title: sprint.name,
                  narration: sprint.goal,
                },
              ];
            })
          : plan.rows.map((row) => ({
              ...whole,
              key: `${segment.id}:row:${row.id}`,
              focus: { type: 'row', id: row.id },
              title: `${row.id} ${row.title}`,
              narration:
                row.kind === 'epic' && row.total > 0 ? `${row.done} of ${row.total} done` : '',
            }));
      return [whole, ...steps];
    }
  }
}

/** Every beat of a demo, in order. */
export function planDemoBeats(demo: Demo, sources: DemoSources): DemoBeat[] {
  const beats: DemoBeat[] = [];
  demo.segments.forEach((segment, segmentIndex) => {
    const segmentTitle = segmentDisplayTitle(
      segment,
      sources.scenarios,
      segmentIndex,
      sources.plan,
    );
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
