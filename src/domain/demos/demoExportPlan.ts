/**
 * A demo's beats as export frames (pure).
 *
 * The scenario exporter already knows how to lay out, time and encode a
 * list of frames, each with a title, a narration and a picture. A demo
 * exports through it: this turns beats into those frames. A scenario beat
 * keeps everything the scenario planner works out for its step (level,
 * focus, what the camera frames); every other beat is a frame whose picture
 * is the stage itself.
 */
import type { Edge, Node } from '@xyflow/react';
import {
  planScenarioFrames,
  type ScenarioFramePlan,
} from '../scenarioExport/scenarioExportPlan.ts';
import type { DemoBeat } from './demoBeats.ts';

export interface DemoFramePlan {
  beat: DemoBeat;
  frame: ScenarioFramePlan;
  /** How the frame's picture is made: the step drawn on the diagram, or the
   * stage as the audience sees it. */
  source: 'diagram' | 'stage';
}

export function planDemoFrames(
  beats: readonly DemoBeat[],
  nodes: readonly Node[],
  edges: readonly Edge[],
  levelLabel: (path: string[], nodes: readonly Node[]) => string,
  /** The diagram a scenario is drawn on, where it is not the one given
   * (a workspace's demo: workspaceScenariosContext.ts). */
  diagramOf?: (scenarioId: string) => { nodes: readonly Node[]; edges: readonly Edge[] } | null,
): DemoFramePlan[] {
  // One pass of the scenario planner per scenario, however many of its
  // steps the demo shows.
  const scenarioFrames = new Map<string, ScenarioFramePlan[]>();
  return beats.map((beat) => {
    if (beat.kind === 'scenario') {
      let frames = scenarioFrames.get(beat.scenario.id);
      if (!frames) {
        const own = diagramOf?.(beat.scenario.id);
        frames = planScenarioFrames(
          beat.scenario,
          own ? own.nodes : nodes,
          own ? own.edges : edges,
          (path) => levelLabel(path, own ? own.nodes : nodes),
        );
        scenarioFrames.set(beat.scenario.id, frames);
      }
      const step = frames[beat.stepIndex];
      return {
        beat,
        source: 'diagram',
        frame: {
          ...step,
          index: beat.index,
          // The header reads "<demo>  <this>": name the segment, then where
          // on the diagram the step is.
          levelLabel: `${beat.segmentTitle} · ${step.levelLabel}`,
        },
      };
    }
    return {
      beat,
      source: 'stage',
      frame: {
        index: beat.index,
        title: beat.title,
        narration: beat.narration,
        path: [],
        // The header names the segment - except a slide, whose name is the
        // title the slide itself shows.
        levelLabel: beat.kind === 'slide' ? '' : beat.segmentTitle,
        levelExists: true,
        focusNodeIds: [],
        focusEdgeIds: [],
        frameNodeIds: [],
        missingCount: 0,
        // A slide draws its own title: a caption repeating it under the
        // slide would say it twice.
        ...(beat.kind === 'slide' ? { titleInPicture: true } : {}),
      },
    };
  });
}

/** What an export will be missing, for the dialog to say before it runs. */
export function summarizeDemoFrames(plans: readonly DemoFramePlan[]): {
  /** Segments that point at a scenario or image that no longer exists. */
  missingReferences: number;
  /** Scenario steps whose sub-diagram has been deleted. */
  deletedLevels: number;
  /** Highlighted elements deleted since their step was made. */
  missingElements: number;
} {
  let missingReferences = 0;
  let deletedLevels = 0;
  let missingElements = 0;
  for (const { beat, frame, source } of plans) {
    if (beat.kind === 'placeholder' && beat.missing) missingReferences++;
    if (source !== 'diagram') continue;
    if (!frame.levelExists) deletedLevels++;
    else missingElements += frame.missingCount;
  }
  return { missingReferences, deletedLevels, missingElements };
}
