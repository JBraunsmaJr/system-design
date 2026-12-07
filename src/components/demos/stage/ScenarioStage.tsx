import { useEffect, useMemo, useRef } from 'react';
import {
  type Edge,
  type Node,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
} from '@xyflow/react';
import { projectCanvasElements } from '../../../app/canvasProjection';
import { levelKey, populatedLevelCounts } from '../../../collab/stores/diagramStore';
import {
  applyPresentationFocusToEdges,
  applyPresentationFocusToNodes,
} from '../../../domain/canvas/presentationFocus';
import type { ArchEdgeData, ArchNodeData, Scenario } from '../../../domain/canvas/types';
import { planScenarioFrames } from '../../../domain/scenarioExport/scenarioExportPlan';
import {
  CANVAS_EDGE_TYPES,
  CANVAS_NODE_TYPES,
  DEFAULT_EDGE_OPTIONS,
  PRO_OPTIONS,
} from '../../canvas/canvasElementTypes';

export interface StageDiagram {
  nodes: Node<ArchNodeData>[];
  edges: Edge<ArchEdgeData>[];
}

export interface ScenarioStageProps {
  scenario: Scenario;
  stepIndex: number;
  diagram: StageDiagram;
}

/** The same framing Presentation Mode and scenario exports use. */
const FOCUS_PADDING = 0.35;
const MAX_ZOOM = 2;
const CAMERA_MS = 600;

const NO_IDS: readonly string[] = [];
const EMPTY_MAP = new Map<never, never>();
const noLabel = () => '';

/**
 * One step of a scenario, drawn as Presentation Mode draws it: the step's
 * level of the diagram, everything outside its focus dimmed, the camera on
 * what it highlights. A read-only canvas of its own - the editor's canvas is
 * not involved and does not move.
 *
 * Steps on the same level share one canvas, so moving between them changes
 * the highlight and glides the camera rather than redrawing the diagram.
 */
export function ScenarioStage({ scenario, stepIndex, diagram }: ScenarioStageProps) {
  const plans = useMemo(
    () => planScenarioFrames(scenario, diagram.nodes, diagram.edges, noLabel),
    [scenario, diagram],
  );
  const levelCounts = useMemo(() => populatedLevelCounts(diagram.nodes), [diagram.nodes]);
  const plan = plans[stepIndex];
  const pathKey = plan ? levelKey(plan.path) : '';

  const level = useMemo(() => {
    if (!plan || !plan.levelExists) return null;
    return projectCanvasElements({
      diagramSnapshot: diagram,
      subDiagramLevelCounts: levelCounts,
      path: plan.path,
      selectedNodeIds: NO_IDS,
      selectedEdgeIds: NO_IDS,
      measuredDimensions: EMPTY_MAP,
      inFlight: EMPTY_MAP,
      peerInFlight: EMPTY_MAP,
      edgeInFlight: EMPTY_MAP,
      peerEdgeInFlight: EMPTY_MAP,
      peerEdgeLabels: EMPTY_MAP,
    });
    // Keyed on the level, not the step: steps on one level share a projection.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- plan.path is what pathKey encodes
  }, [diagram, levelCounts, pathKey, plan?.levelExists]);

  const focused = useMemo(() => {
    if (!level || !plan) return null;
    const focus = { nodeIds: plan.focusNodeIds, edgeIds: plan.focusEdgeIds };
    return {
      nodes: applyPresentationFocusToNodes(level.nodes, focus),
      edges: applyPresentationFocusToEdges(level.edges, focus, { animateEdges: true }),
    };
  }, [level, plan]);

  if (!plan || !focused || plan.frameNodeIds.length === 0) {
    return (
      <div className="demo-stage__placeholder">
        <div className="demo-stage__placeholder-message">
          {plan && !plan.levelExists
            ? "This step's diagram no longer exists"
            : 'Nothing to show at this level'}
        </div>
      </div>
    );
  }

  return (
    <div className="demo-scenario">
      {/* A fresh canvas per level: it starts with no measurements left over
          from another level's nodes. Uncontrolled, so React Flow applies its
          own measurements (see SrdCaptureSurface). */}
      <ReactFlowProvider key={pathKey}>
        <ReactFlow
          defaultNodes={focused.nodes}
          defaultEdges={focused.edges}
          nodeTypes={CANVAS_NODE_TYPES}
          edgeTypes={CANVAS_EDGE_TYPES}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          proOptions={PRO_OPTIONS}
          minZoom={0.05}
          maxZoom={MAX_ZOOM}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          panOnDrag={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
        />
        <StepDriver
          stepKey={`${stepIndex}:${plan.focusNodeIds.join(',')}:${plan.focusEdgeIds.join(',')}`}
          nodes={focused.nodes}
          edges={focused.edges}
          frameNodeIds={plan.frameNodeIds}
        />
      </ReactFlowProvider>
    </div>
  );
}

/** Applies a step to the canvas it sits in: its highlight, then its camera. */
function StepDriver({
  stepKey,
  nodes,
  edges,
  frameNodeIds,
}: {
  stepKey: string;
  nodes: Node<ArchNodeData>[];
  edges: Edge<ArchEdgeData>[];
  frameNodeIds: string[];
}) {
  const initialized = useNodesInitialized();
  const { setNodes, setEdges, fitView } = useReactFlow();
  const framedOnce = useRef(false);
  const latest = useRef({ nodes, edges, frameNodeIds });
  useEffect(() => {
    latest.current = { nodes, edges, frameNodeIds };
  }, [nodes, edges, frameNodeIds]);

  // The diagram itself changed under the step (an edit, a collaborator):
  // show it. Measurements are carried over, so nothing blinks while React
  // Flow re-measures what did not change size.
  useEffect(() => {
    setNodes((current) => {
      const measured = new Map(current.map((n) => [n.id, n.measured]));
      return nodes.map((n) => ({ ...n, measured: measured.get(n.id) }));
    });
    setEdges(edges);
  }, [nodes, edges, setNodes, setEdges]);

  useEffect(() => {
    if (!initialized) return;
    const target = latest.current.frameNodeIds.map((id) => ({ id }));
    // The first framing of a level is a cut - there is nothing to glide
    // from. After that the camera travels.
    void fitView({
      nodes: target,
      padding: FOCUS_PADDING,
      maxZoom: MAX_ZOOM,
      duration: framedOnce.current ? CAMERA_MS : 0,
    });
    framedOnce.current = true;
  }, [initialized, stepKey, fitView]);

  return null;
}
