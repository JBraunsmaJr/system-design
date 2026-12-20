import { useWorkflow } from '../requirements/workflowContext';
import type { ItemComments } from '../requirements/comments/useItemComments';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, Lock, Unlock } from 'lucide-react';
import { computeDependencyGraph, type DependencyNode } from '../../domain/timeline/dependencyGraph';
import { getItemType } from '../../domain/requirements/requirementsRegistry';
import { RequirementDetailModal } from '../timeline/RequirementDetailModal';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import type { SubDiagram } from '../../domain/canvas/types';
import type { DiagramPath } from '../../domain/canvas/subDiagramTree';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';

interface DependenciesViewProps {
  requirementsStore: RequirementsStore;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onNavigateToRequirement?: (itemId: string) => void;
  /** What people said about the items (useItemComments). */
  comments?: ItemComments;
}

const RANK_WIDTH = 260;
const CARD_HEIGHT = 92;
const CARD_WIDTH = 220;

function stateIcon(node: DependencyNode) {
  if (node.state === 'done') return <CheckCircle2 size={13} />;
  if (node.state === 'in-progress') return <CircleDot size={13} />;
  if (node.state === 'locked') return <Lock size={13} />;
  return <Unlock size={13} />;
}

/**
 * Rank/index -> pixel position, computed directly from the same source
 * as everything else here (no DOM measurement needed, unlike a
 * dropdown's position) - a rank is a column, items within a rank stack
 * vertically in a stable order (the order they appear in doc.items,
 * i.e. creation order, rather than an unstable sort like item id string
 * order which would put "TICKET-10" before "TICKET-2").
 */
function useDependencyLayout(nodes: DependencyNode[]) {
  return useMemo(() => {
    const byRank = new Map<number, DependencyNode[]>();
    for (const node of nodes) {
      const list = byRank.get(node.rank) ?? [];
      list.push(node);
      byRank.set(node.rank, list);
    }
    const positions = new Map<string, { x: number; y: number }>();
    let maxCount = 0;
    for (const list of byRank.values()) {
      maxCount = Math.max(maxCount, list.length);
      list.forEach((node, index) => {
        positions.set(node.item.id, { x: node.rank * RANK_WIDTH, y: index * CARD_HEIGHT });
      });
    }
    const maxRank = nodes.length > 0 ? Math.max(...nodes.map((n) => n.rank)) : 0;
    return {
      positions,
      totalWidth: (maxRank + 1) * RANK_WIDTH,
      totalHeight: Math.max(1, maxCount) * CARD_HEIGHT,
    };
  }, [nodes]);
}

/**
 * Edges and cards are both positioned from the SAME computed
 * rank/index coordinates, not from a DOM measurement of one to match
 * the other - unlike the Gantt view's earlier "should I draw connector
 * lines" question (where the two things being connected were each
 * independently, dynamically laid out and measuring one from the other
 * was real complexity), here the layout itself is the single source of
 * truth for both, so drawing the lines is just arithmetic on numbers
 * this component already has.
 */
export function DependenciesView({
  requirementsStore,
  programIncrements,
  team,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  onNavigateToRequirement,
  comments,
}: DependenciesViewProps) {
  const workflow = useWorkflow();
  const requirements = useSyncExternalStore(
    requirementsStore.subscribe,
    requirementsStore.getSnapshot,
  );
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const tree = useMemo(
    () => computeDependencyGraph(requirements, workflow),
    [requirements, workflow],
  );
  const { positions, totalWidth, totalHeight } = useDependencyLayout(tree.nodes);
  // Edge rendering below needs to look up the blocked-side node's state for
  // every edge (to color the path). Without this, tree.nodes.find(...)
  // inside the edges.map would be a linear search per edge - O(edges *
  // nodes) total. One map built here makes each lookup O(1), for O(nodes +
  // edges) overall.
  const nodeByItemId = useMemo(() => new Map(tree.nodes.map((n) => [n.item.id, n])), [tree.nodes]);

  const blockedDespiteProgress = tree.nodes.filter((n) => n.isBlockedDespiteProgress);
  const cycleWarnings = tree.nodes.filter((n) => n.inCycle);

  const onUpdateItem = (id: string, patch: Partial<RequirementItem>) => {
    requirementsStore.updateItem(id, patch);
  };

  const onConvertItemType = (id: string, newTypeId: string) => {
    const newId = requirementsStore.convertItemType(id, newTypeId);
    if (selectedItemId === id && newId) {
      setSelectedItemId(newId);
    }
  };

  const onDeleteItem = (id: string) => {
    requirementsStore.deleteItem(id);
    setSelectedItemId(null);
  };

  const onCreateAndAssignCategory = (itemId: string, label: string) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    requirementsStore.createAndAssignCategory(itemId, trimmed);
  };

  const onAddRelationship = (
    typeId: string,
    fromItemId: string,
    toItemId: string,
  ): string | null => {
    return requirementsStore.addRelationship(typeId, fromItemId, toItemId);
  };

  const onDeleteRelationship = (relationshipId: string) => {
    requirementsStore.deleteRelationship(relationshipId);
  };

  const selectedItem = selectedItemId
    ? requirements.items.find((i) => i.id === selectedItemId)
    : null;

  if (tree.nodes.length === 0) {
    return (
      <div className="dependencies__empty">
        <p>
          No workable items yet - add a Ticket (or any type marked "Workable" in Manage Types) from
          the Requirements tab to see it here.
        </p>
      </div>
    );
  }

  return (
    <div className="dependencies">
      {(blockedDespiteProgress.length > 0 || cycleWarnings.length > 0) && (
        <div className="dependencies__warnings">
          {blockedDespiteProgress.length > 0 && (
            <div className="dependencies__warning-row">
              <AlertTriangle size={13} />
              <span>
                {blockedDespiteProgress.length} in-progress{' '}
                {blockedDespiteProgress.length === 1 ? 'item is' : 'items are'} blocked by
                unfinished work: {blockedDespiteProgress.map((n) => n.item.id).join(', ')}
              </span>
            </div>
          )}
          {cycleWarnings.length > 0 && (
            <div className="dependencies__warning-row">
              <AlertTriangle size={13} />
              <span>
                {cycleWarnings.length} {cycleWarnings.length === 1 ? 'item is' : 'items are'} part
                of a circular dependency in the underlying data and couldn't be placed normally:{' '}
                {cycleWarnings.map((n) => n.item.id).join(', ')}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="dependencies__scroll">
        <div className="dependencies__canvas" style={{ width: totalWidth, height: totalHeight }}>
          <svg className="dependencies__edges" width={totalWidth} height={totalHeight}>
            {tree.edges.map((edge, i) => {
              const from = positions.get(edge.fromItemId);
              const to = positions.get(edge.toItemId);
              if (!from || !to) return null;
              const blockedNode = nodeByItemId.get(edge.toItemId);
              const isActivePath = blockedNode?.state !== 'locked';
              const x1 = from.x + CARD_WIDTH;
              const y1 = from.y + CARD_HEIGHT / 2 - 10;
              const x2 = to.x;
              const y2 = to.y + CARD_HEIGHT / 2 - 10;
              const midX = (x1 + x2) / 2;
              return (
                <path
                  key={i}
                  d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                  className={`dependencies__edge-path${isActivePath ? ' is-active' : ''}`}
                  fill="none"
                />
              );
            })}
          </svg>

          {tree.nodes.map((node) => {
            const pos = positions.get(node.item.id);
            if (!pos) return null;
            const type = getItemType(requirements, node.item.typeId);
            return (
              <button
                key={node.item.id}
                type="button"
                className={`dependencies__card is-${node.state}`}
                style={{ left: pos.x, top: pos.y, width: CARD_WIDTH }}
                onClick={() => setSelectedItemId(node.item.id)}
                title={`${node.item.id}: ${node.item.title || 'Untitled'}`}
              >
                <div className="dependencies__card-top">
                  <span
                    className="dependencies__card-id"
                    style={{ color: type?.color ?? 'var(--chrome-text-dim)' }}
                  >
                    {node.item.id}
                  </span>
                  <span className="dependencies__card-state-icon">{stateIcon(node)}</span>
                  {node.isBlockedDespiteProgress && (
                    <AlertTriangle
                      size={12}
                      className="dependencies__card-warning"
                      aria-label="Blocked by unfinished work"
                    />
                  )}
                </div>
                <div className="dependencies__card-title">{node.item.title || 'Untitled'}</div>
              </button>
            );
          })}
        </div>
      </div>

      {selectedItem && (
        <RequirementDetailModal
          item={selectedItem}
          doc={requirements}
          programIncrements={programIncrements}
          team={team}
          diagramRoot={diagramRoot}
          onNavigateToNode={onNavigateToNode}
          onCreateLinkedNode={onCreateLinkedNode}
          onClose={() => setSelectedItemId(null)}
          onUpdateItem={onUpdateItem}
          onConvertItemType={onConvertItemType}
          onDeleteItem={onDeleteItem}
          comments={comments}
          onNavigateToRequirement={onNavigateToRequirement}
          onSelectItem={(id) => setSelectedItemId(id)}
          onCreateAndAssignCategory={onCreateAndAssignCategory}
          onAddRelationship={onAddRelationship}
          onDeleteRelationship={onDeleteRelationship}
        />
      )}
    </div>
  );
}
