/**
 * Verification for turning a demo's beats into export frames
 * (src/domain/demos/demoExportPlan.ts).
 *
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/demos/demoExportPlan.verify.ts
 */
import type { Edge, Node } from '@xyflow/react';
import type { Scenario } from '../canvas/types';
import { planDemoBeats } from './demoBeats';
import { planDemoFrames, summarizeDemoFrames } from './demoExportPlan';
import type { Demo } from './demoTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

const node = (id: string, parentPath: string[] = []): Node =>
  ({ id, position: { x: 0, y: 0 }, data: { label: id, parentPath } }) as unknown as Node;
const nodes: Node[] = [node('a'), node('b')];
const edges: Edge[] = [];

const scenario: Scenario = {
  id: 's1',
  title: 'Login flow',
  steps: [
    {
      id: 'st1',
      title: 'Arrives',
      narration: 'Hits a',
      path: [],
      focusNodeIds: ['a'],
      focusEdgeIds: [],
    },
    { id: 'st2', title: 'Gone', path: [], focusNodeIds: ['b', 'deleted'], focusEdgeIds: [] },
  ],
} as Scenario;

const demo: Demo = {
  id: 'd1',
  title: 'Review',
  createdAt: '2026-01-01T00:00:00.000Z',
  segments: [
    { id: 'g1', kind: 'slide', title: 'Welcome', layout: 'title', body: '', narration: 'Hello' },
    { id: 'g2', kind: 'scenario', title: '', scenarioId: 's1' },
    {
      id: 'g3',
      kind: 'code',
      title: 'Check',
      language: 'typescript',
      states: [
        { id: 'c1', code: 'a' },
        { id: 'c2', code: 'a\nb', title: 'Second', narration: 'Adds b' },
      ],
    },
    { id: 'g4', kind: 'scenario', title: 'Removed', scenarioId: 'nope' },
    { id: 'g5', kind: 'image', title: 'Shot', mediaId: 'missing' },
    { id: 'g6', kind: 'image', title: 'Empty', mediaId: null },
  ],
};

const beats = planDemoBeats(demo, { scenarios: [scenario], media: {} });
const plans = planDemoFrames(beats, nodes, edges, (path) =>
  path.length ? path.join('/') : 'Root',
);

console.log('=== Frames ===');
assert(plans.length === beats.length, 'one frame per beat');
assert(
  plans.every((p, i) => p.frame.index === i && p.beat === beats[i]),
  'numbered by their place in the demo, not in their scenario',
);
assert(
  plans.map((p) => p.source).join(',') === 'stage,diagram,diagram,stage,stage,stage,stage,stage',
  'scenario steps are drawn on the diagram, everything else on the stage',
);

console.log('=== Scenario beats ===');
const [, first, second] = plans;
assert(first.frame.title === 'Arrives' && first.frame.narration === 'Hits a', 'keep the step text');
assert(
  first.frame.focusNodeIds.join() === 'a' && first.frame.levelExists,
  'keep what the scenario planner worked out for the step',
);
assert(
  first.frame.levelLabel === 'Login flow · Root',
  `are labelled with the segment, then the level (${first.frame.levelLabel})`,
);
assert(second.frame.missingCount === 1, 'count highlighted elements that were deleted');

console.log('=== Stage beats ===');
assert(
  plans[0].frame.title === 'Welcome' && plans[0].frame.narration === 'Hello',
  'a slide carries its title and narration',
);
assert(plans[0].frame.levelLabel === '', 'and is not labelled with its own title in the header');
assert(
  plans[0].frame.titleInPicture === true,
  'and says its title is already in the picture, so the caption does not repeat it',
);
assert(
  plans.slice(1).every((p) => !p.frame.titleInPicture),
  'every other kind of beat keeps its title in the caption',
);
assert(
  plans[4].frame.title === 'Second' && plans[4].frame.narration === 'Adds b',
  'a code state carries its own caption',
);
assert(plans[4].frame.levelLabel === 'Check', 'under its segment');
assert(
  plans.filter((p) => p.source === 'stage').every((p) => p.frame.focusNodeIds.length === 0),
  'and asks nothing of the diagram',
);

console.log('=== What an export will be missing ===');
const summary = summarizeDemoFrames(plans);
assert(
  summary.missingReferences === 2,
  `a deleted scenario and a deleted image are counted (${summary.missingReferences})`,
);
assert(summary.missingElements === 1, 'so are deleted highlights');
assert(summary.deletedLevels === 0, 'and no level is reported deleted when none is');

const deep: Scenario = {
  id: 's2',
  title: 'Deep',
  steps: [{ id: 'x', title: 'Inside', path: ['gone'], focusNodeIds: [], focusEdgeIds: [] }],
} as Scenario;
const deepDemo: Demo = {
  ...demo,
  segments: [{ id: 'g', kind: 'scenario', title: '', scenarioId: 's2' }],
};
const deepPlans = planDemoFrames(
  planDemoBeats(deepDemo, { scenarios: [deep], media: {} }),
  nodes,
  edges,
  () => 'Root',
);
assert(
  summarizeDemoFrames(deepPlans).deletedLevels === 1,
  'a step inside a deleted sub-diagram is counted as a deleted level',
);
assert(
  summarizeDemoFrames(planDemoFrames([], nodes, edges, () => 'Root')).missingReferences === 0,
  'an empty demo is missing nothing',
);

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) throw new Error(`${failures} test(s) failed`);
