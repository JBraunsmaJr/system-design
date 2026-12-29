import { type CSSProperties, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { AlertTriangle } from 'lucide-react';
import { addObjective } from '../../../collab/stores/addObjective';
import type { RequirementsStore } from '../../../collab/stores/requirementsStore';
import type { ToastType } from '../../../common/components/toast/Toast';
import type { DiagramPath } from '../../../domain/canvas/subDiagramTree';
import type { SubDiagram } from '../../../domain/canvas/types';
import {
  businessValueOf,
  getObjectiveCommitmentMeta,
  isObjectiveType,
} from '../../../domain/requirements/objectives';
import {
  buildHierarchyIndex,
  isEpicItem,
} from '../../../domain/requirements/requirementsHierarchy';
import { PARENT_OF_RELATIONSHIP_TYPE_ID } from '../../../domain/requirements/requirementsRegistry';
import { programIncrementForFocus, SHOW_EVERYTHING } from '../../../domain/timeline/boardFilter';
import { type BreakdownGroup, chainOf, computeBreakdown } from '../../../domain/timeline/breakdown';
import {
  type BreakdownPrefs,
  loadPlanBoardPrefs,
  savePlanBoardPrefs,
} from '../../../domain/timeline/planBoardPrefs';
import type { Milestone } from '../../../domain/timeline/milestones';
import { type ProgramIncrement, todayISO } from '../../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../../domain/timeline/teamTypes';
import type { ItemComments } from '../../requirements/comments/useItemComments';
import { useWorkflow } from '../../requirements/workflowContext';
import { RequirementDetailModal } from '../../timeline/RequirementDetailModal';
import type { MergeRequests } from '../../timeline/scrum/useMergeRequests';
import { useItemDialogActions } from '../../timeline/useItemDialogActions';
import {
  BreakdownSection,
  type CardContext,
  GroupRow,
  type GroupRowProps,
  Progress,
} from './BreakdownGroups';
import { BreakdownLines } from './BreakdownLines';
import { BreakdownToolbar } from './BreakdownToolbar';
import { LinkPicker } from './LinkPicker';
import { useFolds } from './useFolds';

export interface BreakdownViewProps {
  requirementsStore: RequirementsStore;
  programIncrements: ProgramIncrement[];
  /** For what an epic's dialog says of its markers. */
  milestones?: Milestone[];
  team?: TeamDocument;
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onNavigateToRequirement?: (itemId: string) => void;
  /** What people said about the items (useItemComments). */
  comments?: ItemComments;
  /** What GitLab says about the tickets' merge requests, in a workspace. */
  mergeRequests?: MergeRequests;
  /** Whose view preferences these are. */
  documentId?: string;
  /** False for someone who may only read the document. */
  canEdit: boolean;
  showToast: (message: string, type?: ToastType, description?: string) => void;
}

/** The gap between two columns, where the lines are. Given to the styles as
 * --breakdown-gap. */
const COLUMN_GAP = 56;
/** With more lines between epics than this, they are only drawn for the
 * ticket being looked at. Those about a problem always are. */
const MAX_CROSSING_LINES = 6;

/** Folds what is tied to no objective. */
const UNTIED = 'untied';

/**
 * Plan > Breakdown: what each objective of a program increment is made of,
 * the order its work can be done in, and what is in the way. What goes
 * where is worked out in breakdown.ts; this draws it, and links epics and
 * tickets to objectives.
 */
export function BreakdownView({
  requirementsStore,
  programIncrements,
  milestones,
  team,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  onNavigateToRequirement,
  comments,
  mergeRequests,
  documentId,
  canEdit,
  showToast,
}: BreakdownViewProps) {
  const workflow = useWorkflow();
  const requirements = useSyncExternalStore(
    requirementsStore.subscribe,
    requirementsStore.getSnapshot,
    requirementsStore.getSnapshot,
  );
  const [prefs, setPrefs] = useState<BreakdownPrefs>(
    () => loadPlanBoardPrefs(documentId).breakdown ?? {},
  );
  const changePrefs = (patch: BreakdownPrefs) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    savePlanBoardPrefs(documentId, { breakdown: next });
  };
  const [today] = useState(todayISO);
  // The one chosen, unless it is gone; else the one under way.
  const pi =
    prefs.piId === null
      ? null
      : (programIncrements.find((p) => p.id === prefs.piId) ??
        programIncrementForFocus(programIncrements, SHOW_EVERYTHING, today));
  const piId = pi?.id ?? null;
  const { hideDone = false, onlyBlocked = false } = prefs;

  const breakdown = useMemo(
    () =>
      computeBreakdown({
        requirements,
        programIncrements,
        piId,
        workflow,
        hideDone,
        onlyBlocked,
      }),
    [requirements, programIncrements, piId, workflow, hideDone, onlyBlocked],
  );
  const { objectives, untied, edges, inCycle } = breakdown;

  // Folded unless something in it is wrong, or it was opened.
  const { folds, setOpen } = useFolds();
  const isGroupOpen = (group: BreakdownGroup) =>
    folds.get(group.key) ?? (onlyBlocked || group.problems > 0);
  const isSectionOpen = (key: string) => folds.get(key) ?? true;
  const allGroups = [...objectives.flatMap((section) => section.groups), ...untied];
  const allOpen = allGroups.length > 0 && allGroups.every(isGroupOpen);
  const foldAll = () => {
    setOpen(
      allGroups.map((group) => group.key),
      !allOpen,
    );
    if (!allOpen) setOpen([...objectives.map(({ objective }) => objective.id), UNTIED], true);
  };

  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const dialogActions = useItemDialogActions(requirementsStore, setOpenItemId);
  // The last one opened stays picked out behind its dialog and after it.
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const focusId = hoveredId ?? pickedId;
  const chain = useMemo(() => {
    if (!focusId) return null;
    const found = chainOf(focusId, edges);
    return found.size > 1 ? found : null;
  }, [focusId, edges]);
  const open = useCallback(
    (itemId: string, groupKey?: string) => {
      // What was open stays so while it is put right in the dialog.
      if (groupKey) setOpen(groupKey, true);
      setPickedId(itemId);
      setOpenItemId(itemId);
    },
    [setOpen],
  );
  const context: CardContext = { doc: requirements, onOpen: open, onHover: setHoveredId, chain };

  const crossing = edges.filter((edge) => edge.crosses && edge.kind !== 'problem').length;
  const hideCrossing = crossing > MAX_CROSSING_LINES;
  const columns = Math.max(1, ...allGroups.filter(isGroupOpen).map((group) => group.columns));

  // --- Tying work to objectives ---
  const link = useCallback(
    (objectiveId: string, itemId: string) => {
      const error = requirementsStore.addRelationship(
        PARENT_OF_RELATIONSHIP_TYPE_ID,
        objectiveId,
        itemId,
      );
      if (error) showToast(`${itemId} was not linked to ${objectiveId}`, 'error', error);
    },
    [requirementsStore, showToast],
  );
  const linkToObjective = useCallback(
    (itemId: string) =>
      canEdit && (
        <LinkPicker
          label={`Link ${itemId} to an objective`}
          placeholder="Link to objective"
          items={objectives.map(({ objective }) => objective)}
          onPick={(objectiveId) => link(objectiveId, itemId)}
        />
      ),
    [canEdit, objectives, link],
  );
  // By objective: the epics that are not directly under it.
  const unlinkedEpics = useMemo(() => {
    const epics = requirements.items.filter((item) => isEpicItem(requirements, item));
    const { childrenByParentId } = buildHierarchyIndex(requirements);
    return new Map(
      objectives.map(({ objective }) => {
        const linked = new Set(childrenByParentId.get(objective.id));
        return [objective.id, epics.filter((epic) => !linked.has(epic.id))];
      }),
    );
  }, [requirements, objectives]);

  const canLinkTickets = canEdit && objectives.length > 0;
  const canAddObjective = canEdit && requirements.itemTypes.some(isObjectiveType);
  const onAddObjective = () => {
    const id = addObjective(requirementsStore, piId);
    if (id) setOpenItemId(id);
  };

  const openItem = openItemId ? requirements.items.find((i) => i.id === openItemId) : null;
  const isEmpty = objectives.length + untied.length === 0;
  const isFiltered = hideDone || onlyBlocked;
  const row = (
    group: BreakdownGroup,
    props: Pick<GroupRowProps, 'name' | 'note' | 'action' | 'ticketAction'>,
  ) => (
    <GroupRow
      key={group.key}
      group={group}
      context={context}
      isOpen={isGroupOpen(group)}
      onToggle={() => setOpen(group.key, !isGroupOpen(group))}
      {...props}
    />
  );

  return (
    <div className="breakdown" style={{ '--breakdown-gap': `${COLUMN_GAP}px` } as CSSProperties}>
      <BreakdownToolbar
        programIncrements={programIncrements}
        piId={piId}
        prefs={prefs}
        onChangePrefs={changePrefs}
        onAddObjective={canAddObjective ? onAddObjective : undefined}
        allOpen={allOpen}
        onFoldAll={allGroups.length > 0 ? foldAll : undefined}
      />

      {inCycle.length > 0 && (
        <p className="breakdown__warning" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          These block each other in a circle, or wait on ones that do, so they have no order:{' '}
          {inCycle.join(', ')}
        </p>
      )}

      <div className="breakdown__scroll">
        <div
          className="breakdown__content"
          style={{
            minWidth: `calc(${columns} * (var(--breakdown-card) + var(--breakdown-gap)) + 24px)`,
          }}
        >
          <BreakdownLines
            edges={edges}
            layout={folds}
            hideCrossing={hideCrossing}
            gap={COLUMN_GAP}
            chain={chain}
          />
          {hideCrossing && (
            <p className="breakdown__hint">
              {crossing} links between epics are not drawn. Point at a ticket to see its own.
            </p>
          )}
          {objectives.length === 0 && !onlyBlocked && (
            <p className="breakdown__hint">
              No objectives {pi ? `in ${pi.name || 'this program increment'}` : ''} yet. An
              objective is what the increment is meant to achieve; link the epics and tickets that
              deliver it.
            </p>
          )}

          {objectives.map((section) => {
            const { objective, groups, elsewhere } = section;
            const commitment = getObjectiveCommitmentMeta(objective.objectiveCommitment);
            const value = businessValueOf(objective);
            return (
              <BreakdownSection
                key={objective.id}
                id={objective.id}
                name={objective.id}
                isOpen={isSectionOpen(objective.id)}
                onToggle={() => setOpen(objective.id, !isSectionOpen(objective.id))}
                heading={
                  <>
                    <button
                      type="button"
                      className="breakdown-section__title"
                      onClick={() => setOpenItemId(objective.id)}
                      title={`Open ${objective.id}`}
                    >
                      <span className="breakdown-card__id">{objective.id}</span>
                      {objective.title || 'Untitled'}
                    </button>
                    <span
                      className="breakdown-section__commitment"
                      style={{ color: commitment.color }}
                      title={commitment.description}
                    >
                      {commitment.label}
                    </span>
                    <span className="breakdown__space" />
                    {value !== undefined && (
                      <span className="breakdown__facts">
                        Business value <strong>{value}</strong>
                      </span>
                    )}
                    <Progress of={section.progress} name={objective.id} />
                    {canEdit && (
                      <LinkPicker
                        label={`Link an epic to ${objective.id}`}
                        placeholder="Link an epic"
                        items={unlinkedEpics.get(objective.id) ?? []}
                        onPick={(epicId) => link(objective.id, epicId)}
                      />
                    )}
                  </>
                }
              >
                {groups.map((group) => row(group, { name: 'Directly under this objective' }))}
                {elsewhere.map(({ item, underId }) => (
                  <p key={item.id} className="breakdown__hint">
                    <strong>{item.id}</strong> {item.title || 'Untitled'} also supports this
                    objective. It is shown under {underId}, and counted there.
                  </p>
                ))}
                {groups.length + elsewhere.length === 0 && (
                  <p className="breakdown__hint">
                    Nothing is linked to this objective yet. Link the epics that deliver it.
                  </p>
                )}
              </BreakdownSection>
            );
          })}

          {untied.length > 0 && (
            <BreakdownSection
              id={UNTIED}
              name="Not tied to an objective"
              isUntied
              isOpen={isSectionOpen(UNTIED)}
              onToggle={() => setOpen(UNTIED, !isSectionOpen(UNTIED))}
              heading={
                <>
                  <span className="breakdown-section__title is-plain">
                    {pi
                      ? `Not tied to an objective of ${pi.name || 'this program increment'}`
                      : 'Not tied to an objective'}
                  </span>
                  <span className="breakdown__facts">
                    Fine for upkeep and bugs. Link what should count toward one.
                  </span>
                </>
              }
            >
              {untied.map((group) =>
                row(group, {
                  name: 'Not in an epic',
                  note: group.otherObjectives.length > 0 && (
                    <span className="breakdown__facts">
                      Under {group.otherObjectives.map((o) => o.id).join(', ')} of another increment
                    </span>
                  ),
                  action: group.epic && linkToObjective(group.epic.id),
                  ticketAction: group.epic || !canLinkTickets ? undefined : linkToObjective,
                }),
              )}
            </BreakdownSection>
          )}

          {isEmpty && (
            <p className="breakdown__empty">
              {isFiltered
                ? 'Nothing to show with these filters.'
                : 'No work here yet. Put tickets in a sprint on the Board, or show all program increments.'}
            </p>
          )}
        </div>
      </div>

      {openItem && (
        <RequirementDetailModal
          item={openItem}
          doc={requirements}
          programIncrements={programIncrements}
          milestones={milestones}
          team={team}
          diagramRoot={diagramRoot}
          onNavigateToNode={onNavigateToNode}
          onCreateLinkedNode={onCreateLinkedNode}
          onClose={() => setOpenItemId(null)}
          onUpdateItem={requirementsStore.updateItem}
          comments={comments}
          mergeRequests={mergeRequests}
          onNavigateToRequirement={onNavigateToRequirement}
          {...dialogActions}
        />
      )}
    </div>
  );
}
