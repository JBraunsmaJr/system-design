import {
  formatPlanDate,
  formatPlanDateRange,
  formatPlanDateInFull,
} from '../../domain/timeline/planDates';
import { useCanEdit } from '../requirements/canEditContext';
import { useWorkflow } from '../requirements/workflowContext';
import { isClosed } from '../../domain/requirements/workflow';
import { useMemo, useRef, useState } from 'react';
import { useDragOverState } from './useDragOverState';
import { AlertTriangle, ChevronDown, ChevronRight, CircleSlash, Target } from 'lucide-react';
import {
  type CapacityReservation,
  getSprintActiveReservations,
  todayISO,
  type Sprint,
} from '../../domain/timeline/programIncrements';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import {
  checkScheduleConflict,
  type ScheduleConflictSeverity,
} from '../../domain/timeline/scheduleConflicts';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { Milestone } from '../../domain/timeline/milestones';
import { getMilestoneColor, getMilestoneTypeLabel } from '../../domain/timeline/milestones';
import { computeSprintMilestoneSummary } from '../../domain/timeline/sprintSummaries';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { computeSprintCapacity } from '../../domain/timeline/teamCapacity';
import { SprintCapacityBar } from '../team/SprintCapacityBar';
import { SprintQuickAdd } from './SprintQuickAdd';
import { deprioritizedIn } from '../../domain/requirements/scope';
import type { BoardCardActions } from './BoardCard';
import { useBoardCards } from './useBoardCards';

interface SprintBoardColumnProps {
  sprint: Sprint;
  range?: { startDate: string; endDate: string };
  items: RequirementItem[];
  requirements: RequirementsDocument;
  milestones?: Milestone[];
  team?: TeamDocument;
  backlogItems: RequirementItem[];
  conflictSeverityByItemId: Map<
    string,
    { severity: ScheduleConflictSeverity; blocker: RequirementItem }
  >;
  draggedItemId: string | null;
  blockingItemIds: Set<string>;
  sprintRangesByItemId: Map<string, { startDate: string; endDate: string }>;
  reservations?: CapacityReservation[];
  parentEpicByItemId?: Map<string, RequirementItem>;
  filteredChildItemIds?: Set<string> | null;
  cardActions: BoardCardActions;
  onSelectMilestone?: (id: string) => void;
  onDropItem: (itemId: string, sprintId: string) => string | null;
}

/**
 * One sprint on the board: its items, capacity, and drop handling.
 *
 * Not memoized, but its cards are (BoardCard): it renders with its parent,
 * and again as a card is dragged on and off it.
 */
export function SprintBoardColumn({
  sprint,
  range,
  items,
  requirements,
  milestones,
  team,
  backlogItems,
  conflictSeverityByItemId,
  draggedItemId,
  blockingItemIds,
  sprintRangesByItemId,
  reservations,
  parentEpicByItemId,
  filteredChildItemIds,
  cardActions,
  onSelectMilestone,
  onDropItem,
}: SprintBoardColumnProps) {
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  const dragOver = useDragOverState(draggedItemId);
  const isDragOver = dragOver.isDragOver;
  const [dropError, setDropError] = useState<string | null>(null);
  const dropErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sprintSummary = useMemo(() => {
    return computeSprintMilestoneSummary(sprint, range, milestones, requirements, workflow);
  }, [sprint, range, milestones, requirements, workflow]);

  const capacitySummary = useMemo(
    () =>
      team
        ? computeSprintCapacity(
            sprint,
            range,
            team,
            requirements.items.filter((i) => isItemWorkable(requirements, i)),
            getSprintActiveReservations(reservations, sprint.id),
          )
        : null,
    [team, sprint, range, requirements, reservations],
  );

  const dropConflict = useMemo(() => {
    if (!draggedItemId || !range) return null;
    return checkScheduleConflict(
      draggedItemId,
      sprint.id,
      range,
      requirements.items,
      requirements.relationships,
      requirements.relationshipTypes,
      requirements.itemTypes,
      sprintRangesByItemId,
    );
  }, [
    draggedItemId,
    sprint.id,
    range,
    requirements.items,
    requirements.relationships,
    requirements.relationshipTypes,
    requirements.itemTypes,
    sprintRangesByItemId,
  ]);

  const visibleItems = useMemo(() => {
    if (!filteredChildItemIds) return items;
    return items.filter((item) => filteredChildItemIds.has(item.id));
  }, [items, filteredChildItemIds]);

  // What was finished in a sprint that is over is history, and there is more
  // of it every sprint: it is counted, and a click away.
  const [showsDone, setShowsDone] = useState(false);
  const isOver = Boolean(range && range.endDate < todayISO());
  const doneCount = isOver ? visibleItems.filter((item) => isClosed(workflow, item)).length : 0;
  const shownItems =
    doneCount > 0 && !showsDone
      ? visibleItems.filter((item) => !isClosed(workflow, item))
      : visibleItems;

  // Work set aside that is still in this sprint: said at the top, with a
  // way to move all of it off at once.
  const deprioritized = deprioritizedIn(requirements, workflow);
  const setAside = items.filter(
    (item) => deprioritized.has(item.id) && isItemWorkable(requirements, item),
  );
  const card = useBoardCards({
    place: 'sprint',
    requirements,
    team,
    draggedItemId,
    blockingItemIds,
    parentEpicByItemId,
    conflictSeverityByItemId,
    actions: cardActions,
  });

  // A filter is hiding some of this sprint's cards: the count says so.
  const isFiltered = visibleItems.length !== items.length;

  const isBlocked = dropConflict?.severity === 'blocked';
  const isAtRisk = dropConflict?.severity === 'risk';

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragOver.enter();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragOver.leave();
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (isBlocked) {
      e.dataTransfer.dropEffect = 'none';
    } else {
      e.dataTransfer.dropEffect = 'move';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragOver.reset();
    cardActions.onDragEnd();
    const itemId = e.dataTransfer.getData('text/plain') || draggedItemId;
    if (itemId) {
      const error = onDropItem(itemId, sprint.id);
      if (error) {
        setDropError(error);
        if (dropErrorTimer.current) clearTimeout(dropErrorTimer.current);
        dropErrorTimer.current = setTimeout(() => setDropError(null), 4000);
      }
    }
  };

  return (
    <div
      className={`pi-board-column${isBlocked ? ' is-blocked' : ''}${isAtRisk ? ' is-at-risk' : ''}${isDragOver ? (isBlocked ? ' is-drag-over-blocked' : isAtRisk ? ' is-drag-over-risk' : ' is-drag-over') : ''}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className="pi-board-column__header">
        <div className="pi-board-column__name-row">
          <span
            className="pi-board-column__name"
            title={sprint.goal ? `Goal: ${sprint.goal}` : undefined}
          >
            {sprint.name}
          </span>
          <span
            className="pi-board-column__count"
            title={
              isFiltered
                ? `Showing ${visibleItems.length} of the ${items.length} item${items.length === 1 ? '' : 's'} in this sprint. Capacity counts all of them.`
                : `${visibleItems.length} requirement item${visibleItems.length === 1 ? '' : 's'} assigned`
            }
          >
            {isFiltered ? `${visibleItems.length} of ${items.length}` : visibleItems.length}
          </span>
          {canEdit && (
            <SprintQuickAdd
              backlogItems={backlogItems}
              requirements={requirements}
              onAssign={(itemId) => onDropItem(itemId, sprint.id)}
            />
          )}
        </div>
        <div className="pi-board-column__meta">
          <span className="pi-board-column__dates">
            {range ? formatPlanDateRange(range.startDate, range.endDate) : '—'}
          </span>
          <span className="pi-board-column__duration">{sprint.durationDays}d</span>
        </div>
        {sprint.goal && (
          <div
            className="pi-board-column__goal"
            title={
              sprint.notes
                ? `Goal: ${sprint.goal}\n\nNotes:\n${sprint.notes}`
                : `Goal: ${sprint.goal}`
            }
          >
            <Target size={11} aria-hidden="true" />
            <span>{sprint.goal}</span>
          </div>
        )}

        {capacitySummary && <SprintCapacityBar summary={capacitySummary} compact={true} />}
      </div>
      {(sprintSummary.directMilestones.length > 0 ||
        sprintSummary.impactedReleases.length > 0 ||
        sprintSummary.externalDependencies.length > 0) && (
        <div className="pi-board-column__milestones">
          {(sprintSummary.directMilestones.length > 0 ||
            sprintSummary.impactedReleases.length > 0 ||
            sprintSummary.externalDependencies.length > 0) && (
            <div className="pi-board-column__milestone-chips">
              {sprintSummary.directMilestones.map((m) => {
                const color = getMilestoneColor(m);
                const typeLabel = getMilestoneTypeLabel(m.type);
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="pi-board-column__milestone-pill"
                    style={{ borderColor: color, color }}
                    onClick={() => onSelectMilestone?.(m.id)}
                    title={`${typeLabel}: ${m.name} \u2022 Scheduled: ${formatPlanDateInFull(m.scheduledAt)}`}
                  >
                    <span className="pi-board-column__milestone-shape">◆</span>
                    <span className="pi-board-column__milestone-name">{m.name}</span>
                    {m.version && (
                      <span className="pi-board-column__milestone-ver">v{m.version}</span>
                    )}
                  </button>
                );
              })}
              {sprintSummary.impactedReleases.map((rel) => {
                const mColor = getMilestoneColor(rel.milestone);
                return (
                  <button
                    key={rel.milestone.id}
                    type="button"
                    className="pi-board-column__release-pill"
                    style={{ borderColor: mColor, color: mColor }}
                    onClick={() => onSelectMilestone?.(rel.milestone.id)}
                    title={`Target Release: ${rel.milestone.name} (${rel.completedRelatedItemsCount}/${rel.totalRelatedItemsCount} completed \u2022 ${rel.relatedItemsInSprint.length} in this sprint)`}
                  >
                    <span className="pi-board-column__release-shape">📦</span>
                    <span className="pi-board-column__release-name">{rel.milestone.name}</span>
                    <span className="pi-board-column__release-progress">
                      {rel.completedRelatedItemsCount}/{rel.totalRelatedItemsCount} (
                      {rel.completionPercentage}%)
                    </span>
                  </button>
                );
              })}
              {sprintSummary.externalDependencies.map((dep) => (
                <button
                  key={dep.id}
                  type="button"
                  className="pi-board-column__dep-pill"
                  onClick={() => cardActions.onSelect(dep.id)}
                  title={`External Dependency: ${dep.id} ${dep.title || ''}`}
                >
                  <span className="pi-board-column__dep-icon">⚡</span>
                  <span className="pi-board-column__dep-name">{dep.id}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {dropConflict && (
        <div
          className={`pi-board-column__blocked-banner${isAtRisk ? ' is-risk' : ''}`}
          title={
            isAtRisk
              ? `Same sprint as its blocker ${dropConflict.blocker.id}${dropConflict.blocker.title ? ` (${dropConflict.blocker.title})` : ''} - allowed, but make sure ${dropConflict.blocker.id} is done first.`
              : dropConflict.blockerRange
                ? `Can't schedule here - blocked by ${dropConflict.blocker.id}${dropConflict.blocker.title ? ` (${dropConflict.blocker.title})` : ''}, which isn't finished until ${formatPlanDate(dropConflict.blockerRange.endDate)}.`
                : `Can't schedule here - blocked by ${dropConflict.blocker.id}${dropConflict.blocker.title ? ` (${dropConflict.blocker.title})` : ''}, which isn't scheduled yet.`
          }
        >
          <AlertTriangle size={12} className="pi-board-column__blocked-icon" />
          <span className="pi-board-column__blocked-text">
            {isAtRisk
              ? `Same sprint as blocker ${dropConflict.blocker.id} - do that first`
              : dropConflict.blockerRange
                ? `Blocked by ${dropConflict.blocker.id} (ends ${formatPlanDate(dropConflict.blockerRange.endDate)})`
                : `Blocked by ${dropConflict.blocker.id} (unscheduled)`}
          </span>
        </div>
      )}
      {setAside.length > 0 && (
        <div className="pi-board-column__set-aside" role="status">
          <CircleSlash size={12} aria-hidden="true" />
          <span>{setAside.length} deprioritized</span>
          {canEdit && (
            <button
              type="button"
              title={`Takes the deprioritized work out of ${sprint.name} and puts it back in the backlog: ${setAside.map((item) => item.id).join(', ')}`}
              onClick={() => {
                for (const item of setAside) cardActions.onUpdate(item.id, { sprintId: undefined });
              }}
            >
              Move to backlog
            </button>
          )}
        </div>
      )}
      {dropError && <p className="pi-board-column__drop-error">{dropError}</p>}
      <div className="pi-board-column__items">
        {doneCount > 0 && (
          <button
            type="button"
            className="pi-board-column__done"
            aria-expanded={showsDone}
            title={`${showsDone ? 'Hide' : 'Show'} what was finished in ${sprint.name}`}
            onClick={() => setShowsDone(!showsDone)}
          >
            {showsDone ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {doneCount} done
          </button>
        )}
        {visibleItems.length === 0 ? (
          <div className="pi-board-column__empty">
            {isBlocked
              ? `Cannot add: blocked by ${dropConflict?.blocker.id}`
              : isDragOver
                ? 'Drop to assign to sprint'
                : isFiltered
                  ? 'No cards match the filter'
                  : 'No requirements assigned'}
          </div>
        ) : (
          shownItems.map((item) => card(item))
        )}
      </div>
    </div>
  );
}
