import { useMemo, useState, useSyncExternalStore } from 'react';
import { AlertTriangle, Link2, Plus } from 'lucide-react';
import type { RequirementsStore } from '../../../collab/stores/requirementsStore';
import type { ToastType } from '../../../common/components/toast/Toast';
import type { DiagramPath } from '../../../domain/canvas/subDiagramTree';
import type { SubDiagram } from '../../../domain/canvas/types';
import {
  businessValueOf,
  getObjectiveCommitmentMeta,
  isObjectiveType,
} from '../../../domain/requirements/objectives';
import { isEpicItem } from '../../../domain/requirements/requirementsHierarchy';
import { PARENT_OF_RELATIONSHIP_TYPE_ID } from '../../../domain/requirements/requirementsRegistry';
import type { RequirementItem } from '../../../domain/requirements/requirementsTypes';
import { programIncrementForFocus, SHOW_EVERYTHING } from '../../../domain/timeline/boardFilter';
import {
  type BreakdownGroup,
  type BreakdownObjective,
  chainOf,
  computeBreakdown,
} from '../../../domain/timeline/breakdown';
import {
  type BreakdownPrefs,
  loadPlanBoardPrefs,
  savePlanBoardPrefs,
} from '../../../domain/timeline/planBoardPrefs';
import { type ProgramIncrement, todayISO } from '../../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../../domain/timeline/teamTypes';
import type { ItemComments } from '../../requirements/comments/useItemComments';
import { FilterMenu } from '../../requirements/FilterMenu';
import { MenuPicker } from '../../requirements/MenuPicker';
import { useWorkflow } from '../../requirements/workflowContext';
import { RequirementDetailModal } from '../../timeline/RequirementDetailModal';
import { type CardContext, Fold, GroupRow, Progress } from './BreakdownGroups';
import { BreakdownLines } from './BreakdownLines';

export interface BreakdownViewProps {
  requirementsStore: RequirementsStore;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onNavigateToRequirement?: (itemId: string) => void;
  /** What people said about the items (useItemComments). */
  comments?: ItemComments;
  /** Whose view preferences these are. */
  documentId?: string;
  /** False for someone who may only read the document. */
  canEdit: boolean;
  showToast: (message: string, type?: ToastType, description?: string) => void;
}

/** The gap between two columns, where the lines are. As in breakdown.css. */
const COLUMN_GAP = 56;
/** With more lines between epics than this, they are only drawn for the
 * ticket being looked at. Those about a problem always are. */
const MAX_CROSSING_LINES = 6;

const groupsOf = (section: BreakdownObjective) => section.groups;

/**
 * Plan > Breakdown: what each objective of a program increment is made of,
 * the order its work can be done in, and what is in the way. What goes
 * where is worked out in breakdown.ts; this draws it, and links epics and
 * tickets to objectives.
 */
export function BreakdownView({
  requirementsStore,
  programIncrements,
  team,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  onNavigateToRequirement,
  comments,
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
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isGroupOpen = (group: BreakdownGroup) =>
    folds.get(group.key) ?? (onlyBlocked || group.problems > 0);
  const isSectionOpen = (key: string) => folds.get(key) ?? true;
  const setFold = (key: string, isOpen: boolean) =>
    setFolds((before) => new Map(before).set(key, isOpen));
  const allGroups = [...objectives.flatMap(groupsOf), ...untied];
  const allOpen = allGroups.length > 0 && allGroups.every(isGroupOpen);

  const [openItemId, setOpenItemId] = useState<string | null>(null);
  // The last one opened stays picked out behind its dialog and after it.
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const focusId = hoveredId ?? pickedId;
  const chain = useMemo(() => {
    if (!focusId) return null;
    const found = chainOf(focusId, edges);
    return found.size > 1 ? found : null;
  }, [focusId, edges]);
  const open = (itemId: string) => {
    // What was open stays so while it is put right in the dialog.
    const group = allGroups.find((g) =>
      [...g.ordered, ...g.anyOrder].some((ticket) => ticket.item.id === itemId),
    );
    if (group) setFold(group.key, true);
    setPickedId(itemId);
    setOpenItemId(itemId);
  };
  const context: CardContext = { doc: requirements, onOpen: open, onHover: setHoveredId, chain };

  const crossing = edges.filter((edge) => edge.crosses && edge.kind !== 'problem').length;
  const fewCross = crossing <= MAX_CROSSING_LINES;
  // A new array when something is folded too: the cards move.
  const lines = useMemo(() => {
    void folds;
    return edges.filter(
      (edge) =>
        fewCross ||
        !edge.crosses ||
        edge.kind === 'problem' ||
        (chain?.has(edge.blockerId) && chain.has(edge.blockedId)),
    );
  }, [edges, fewCross, chain, folds]);
  const columns = Math.max(1, ...allGroups.filter(isGroupOpen).map((group) => group.columns));

  // --- Tying work to objectives ---
  const link = (objectiveId: string, itemId: string) => {
    const error = requirementsStore.addRelationship(
      PARENT_OF_RELATIONSHIP_TYPE_ID,
      objectiveId,
      itemId,
    );
    if (error) showToast(`${itemId} was not linked to ${objectiveId}`, 'error', error);
  };
  const objectiveOptions = objectives.map(({ objective }) => ({
    id: objective.id,
    label: `${objective.id} ${objective.title || 'Untitled'}`,
  }));
  const linkToObjective = (itemId: string) =>
    canEdit &&
    objectiveOptions.length > 0 && (
      <MenuPicker
        label={`Link ${itemId} to an objective`}
        value=""
        options={objectiveOptions}
        placeholder="Link to objective"
        icon={<Link2 size={11} />}
        width={280}
        onChange={(objectiveId) => link(objectiveId, itemId)}
      />
    );
  const epics = requirements.items.filter((item) => isEpicItem(requirements, item));
  const linkEpic = (objective: RequirementItem) => {
    const linked = new Set(
      requirements.relationships
        .filter((r) => r.typeId === PARENT_OF_RELATIONSHIP_TYPE_ID && r.fromItemId === objective.id)
        .map((r) => r.toItemId),
    );
    const options = epics
      .filter((epic) => !linked.has(epic.id))
      .map((epic) => ({ id: epic.id, label: `${epic.id} ${epic.title || 'Untitled'}` }));
    return (
      canEdit &&
      options.length > 0 && (
        <MenuPicker
          label={`Link an epic to ${objective.id}`}
          value=""
          options={options}
          placeholder="Link an epic"
          icon={<Link2 size={11} />}
          width={280}
          onChange={(epicId) => link(objective.id, epicId)}
        />
      )
    );
  };
  const objectiveTypeId = requirements.itemTypes.find(isObjectiveType)?.id;
  const addObjective = () => {
    if (!objectiveTypeId) return;
    const id = requirementsStore.addItem(objectiveTypeId);
    // A workspace may have no id to give yet; it says so.
    if (!id) return;
    if (piId) requirementsStore.updateItem(id, { objectivePiId: piId });
    setOpenItemId(id);
  };

  const openItem = openItemId ? requirements.items.find((i) => i.id === openItemId) : null;
  const isEmpty = objectives.length + untied.length === 0;
  const isFiltered = hideDone || onlyBlocked;
  const untiedKey = 'untied';

  return (
    <div className="breakdown">
      <div className="breakdown__toolbar">
        {canEdit && objectiveTypeId && (
          <button type="button" className="timeline-view__add-pi" onClick={addObjective}>
            <Plus size={13} />
            Objective
          </button>
        )}
        {programIncrements.length > 0 && (
          <FilterMenu
            single
            label="Show"
            anyText="All program increments"
            options={programIncrements.map((p) => ({
              value: p.id,
              label: p.name || 'Untitled PI',
            }))}
            selected={piId ? [piId] : []}
            onToggle={(id) => changePrefs({ piId: id })}
            onClear={() => changePrefs({ piId: null })}
            clearText="Show all program increments"
          />
        )}
        <label className="breakdown__check">
          <input
            type="checkbox"
            checked={onlyBlocked}
            onChange={(e) => changePrefs({ onlyBlocked: e.target.checked })}
          />
          Only blocked
        </label>
        <label className="breakdown__check">
          <input
            type="checkbox"
            checked={hideDone}
            onChange={(e) => changePrefs({ hideDone: e.target.checked })}
          />
          Hide done
        </label>
        {allGroups.length > 0 && (
          <button
            type="button"
            className="breakdown__fold-all"
            onClick={() =>
              setFolds((before) => {
                const next = new Map(before);
                for (const group of allGroups) next.set(group.key, !allOpen);
                if (!allOpen) {
                  for (const { objective } of objectives) next.set(objective.id, true);
                  next.set(untiedKey, true);
                }
                return next;
              })
            }
          >
            {allOpen ? 'Fold all' : 'Unfold all'}
          </button>
        )}
        <span className="breakdown__space" />
        <span className="breakdown__key is-problem">Out of order</span>
        <span className="breakdown__key is-waiting">Waiting</span>
        <span className="breakdown__key is-done">Blocker finished</span>
      </div>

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
            minWidth: `calc(${columns} * (var(--breakdown-card) + ${COLUMN_GAP}px) + 24px)`,
          }}
        >
          <BreakdownLines edges={lines} gap={COLUMN_GAP} chain={chain} />
          {!fewCross && (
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
            const isOpen = isSectionOpen(objective.id);
            return (
              <section
                key={objective.id}
                className="breakdown-section"
                data-breakdown-objective={objective.id}
              >
                <header className="breakdown-section__head">
                  <Fold
                    isOpen={isOpen}
                    onToggle={() => setFold(objective.id, !isOpen)}
                    label={objective.id}
                  />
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
                  {linkEpic(objective)}
                </header>
                {isOpen && (
                  <div className="breakdown-section__body">
                    {groups.map((group) => (
                      <GroupRow
                        key={group.key}
                        group={group}
                        name="Directly under this objective"
                        context={context}
                        isOpen={isGroupOpen(group)}
                        onToggle={() => setFold(group.key, !isGroupOpen(group))}
                      />
                    ))}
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
                  </div>
                )}
              </section>
            );
          })}

          {untied.length > 0 && (
            <section className="breakdown-section is-untied" data-breakdown-objective={untiedKey}>
              <header className="breakdown-section__head">
                <Fold
                  isOpen={isSectionOpen(untiedKey)}
                  onToggle={() => setFold(untiedKey, !isSectionOpen(untiedKey))}
                  label="Not tied to an objective"
                />
                <span className="breakdown-section__title is-plain">
                  {pi
                    ? `Not tied to an objective of ${pi.name || 'this program increment'}`
                    : 'Not tied to an objective'}
                </span>
                <span className="breakdown__facts">
                  Fine for upkeep and bugs. Link what should count toward one.
                </span>
              </header>
              {isSectionOpen(untiedKey) && (
                <div className="breakdown-section__body">
                  {untied.map((group) => (
                    <GroupRow
                      key={group.key}
                      group={group}
                      name="Not in an epic"
                      context={context}
                      isOpen={isGroupOpen(group)}
                      onToggle={() => setFold(group.key, !isGroupOpen(group))}
                      note={
                        group.otherObjectives.length > 0 && (
                          <span className="breakdown__facts">
                            Under {group.otherObjectives.map((o) => o.id).join(', ')} of another
                            increment
                          </span>
                        )
                      }
                      action={group.epic && linkToObjective(group.epic.id)}
                      ticketAction={group.epic ? undefined : linkToObjective}
                    />
                  ))}
                </div>
              )}
            </section>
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
          team={team}
          diagramRoot={diagramRoot}
          onNavigateToNode={onNavigateToNode}
          onCreateLinkedNode={onCreateLinkedNode}
          onClose={() => setOpenItemId(null)}
          onUpdateItem={requirementsStore.updateItem}
          onConvertItemType={(id, newTypeId) => {
            const newId = requirementsStore.convertItemType(id, newTypeId);
            if (newId) setOpenItemId((current) => (current === id ? newId : current));
          }}
          onDeleteItem={(id) => {
            requirementsStore.deleteItem(id);
            setOpenItemId(null);
          }}
          comments={comments}
          onNavigateToRequirement={onNavigateToRequirement}
          onSelectItem={setOpenItemId}
          onCreateAndAssignCategory={(itemId, label) => {
            if (label.trim()) requirementsStore.createAndAssignCategory(itemId, label.trim());
          }}
          onAddRelationship={requirementsStore.addRelationship}
          onDeleteRelationship={requirementsStore.deleteRelationship}
        />
      )}
    </div>
  );
}
