import { formatPlanDateRange } from '../../domain/timeline/planDates';
import { useCanEdit } from '../requirements/canEditContext';
import { useMemo, useState } from 'react';
import { useDragOverState } from './useDragOverState';
import { ArrowRight, Bug, ChevronLeft, ChevronRight, Inbox, ListOrdered } from 'lucide-react';
import {
  getItemType,
  isBugType,
  isItemWorkable,
} from '../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { MemberPicker } from '../team/MemberPicker';
import { resolveWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { PointsPicker } from '../team/PointsPicker';
import { type ProgramIncrement, todayISO } from '../../domain/timeline/programIncrements';
import {
  type CandidateReason,
  computeSprintCandidates,
  defaultPlanningSprint,
  planningSprints,
} from '../../domain/timeline/sprintCandidates';
import { deprioritizedIn, describeDeprioritized } from '../../domain/requirements/scope';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';

interface BacklogPanelProps {
  items: RequirementItem[];
  requirements: RequirementsDocument;
  team?: TeamDocument;
  /** The sprints work can be planned into. */
  programIncrements?: readonly ProgramIncrement[];
  /** Puts an item into a sprint; what went wrong, when it could not. */
  onAssignItem?: (itemId: string, sprintId: string) => string | null;
  draggedItemId: string | null;
  blockingItemIds?: Set<string>;
  parentEpicByItemId?: Map<string, RequirementItem>;
  filteredChildItemIds?: Set<string> | null;
  onSelectItem: (itemId: string) => void;
  onDragStartItem: (itemId: string) => void;
  onDragEndItem: () => void;
  onDropItem: (itemId: string) => void;
  onUpdateItem: (id: string, patch: Partial<RequirementItem>) => void;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
}

/**
 * The backlog: every workable item with no sprint, as a column beside the
 * sprints.
 *
 * It used to be a wrapping strip above the program increments, which put
 * the things being dragged a screen away from where they were dropped. As
 * a column it stays next to every sprint however far the board scrolls,
 * and folds down to a narrow rail when the space is wanted for sprints.
 *
 * The whole column is the drop target, folded or not: dropping a card here
 * takes it out of its sprint. That is also why it renders with nothing in
 * it - with every item scheduled there would otherwise be nowhere to drop
 * one to unschedule it.
 *
 * For sprint planning it can be read another way: Plan for a sprint, and it
 * lists what could go into that sprint next, best first, saying why
 * (sprintCandidates.ts), then what is waiting on other work, then what is
 * deprioritized. In its own order it only marks the deprioritized.
 *
 * Search and internal scrolling are there for large backlogs (100+ items
 * is not unusual). The drag bookkeeping (counter-based enter/leave,
 * dataTransfer with a state fallback) mirrors SprintBoardColumn's.
 *
 * Not memoized: it re-renders with TimelineView, as it always has.
 */
export function BacklogPanel({
  items,
  requirements,
  team,
  programIncrements,
  onAssignItem,
  draggedItemId,
  blockingItemIds,
  parentEpicByItemId,
  filteredChildItemIds,
  onSelectItem,
  onDragStartItem,
  onDragEndItem,
  onDropItem,
  onUpdateItem,
  isCollapsed,
  onToggleCollapsed,
}: BacklogPanelProps) {
  const dragOver = useDragOverState(draggedItemId);
  const isDragOver = dragOver.isDragOver;
  const [query, setQuery] = useState('');
  const priorityLevels = workPrioritiesOf(team?.settings);
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  const deprioritized = deprioritizedIn(requirements, workflow);
  const titleOf = (id: string) => requirements.items.find((other) => other.id === id)?.title;

  // Planning: which sprint the backlog is being read for, if any.
  const [today] = useState(todayISO);
  const sprints = useMemo(
    () => planningSprints(programIncrements ?? [], today),
    [programIncrements, today],
  );
  const [planFor, setPlanFor] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);
  const planSprint = sprints.find((sprint) => sprint.id === planFor) ?? null;
  const candidates = useMemo(
    () =>
      planSprint
        ? computeSprintCandidates({
            requirements,
            programIncrements: programIncrements ?? [],
            team: team ?? EMPTY_TEAM_DOCUMENT,
            sprintId: planSprint.id,
          })
        : null,
    [planSprint, requirements, programIncrements, team],
  );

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
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragOver.reset();
    onDragEndItem();
    const itemId = e.dataTransfer.getData('text/plain') || draggedItemId;
    if (itemId) {
      onDropItem(itemId);
    }
  };

  const q = query.trim().toLowerCase();
  const matches = (item: RequirementItem) => {
    if (filteredChildItemIds && !filteredChildItemIds.has(item.id)) return false;
    if (q === '') return true;
    return item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q);
  };
  const filteredItems = items.filter(matches);

  const countLabel = `${items.length} unscheduled item${items.length === 1 ? '' : 's'}`;
  const dropHandlers = {
    onDragEnter: handleDragEnter,
    onDragLeave: handleDragLeave,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
  };

  const card = (
    item: RequirementItem,
    extra?: { body?: React.ReactNode; action?: React.ReactNode; hidePriority?: boolean },
  ) => {
    const type = getItemType(requirements, item.typeId);
    const category = item.categoryId
      ? requirements.categories.find((c) => c.id === item.categoryId)
      : undefined;
    const isDragging = draggedItemId === item.id;
    const priority = resolveWorkPriority(item, priorityLevels);
    const isBlocker = blockingItemIds?.has(item.id);
    const parentEpic = parentEpicByItemId?.get(item.id);
    const aside = deprioritized.get(item.id);
    return (
      <div
        key={item.id}
        className={`pi-board-item backlog-panel__item${isDragging ? ' is-dragging' : ''}${isBlocker ? ' is-blocker-highlight' : ''}${aside ? ' is-deprioritized' : ''}`}
        draggable={canEdit}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', item.id);
          e.dataTransfer.effectAllowed = 'move';
          requestAnimationFrame(() => onDragStartItem(item.id));
        }}
        onDragEnd={() => onDragEndItem()}
        onClick={() => onSelectItem(item.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectItem(item.id);
          }
        }}
        title={`Click to view description${canEdit ? ' • Drag into a sprint to schedule it' : ''}`}
      >
        <div className="pi-board-item__header">
          <span
            className="pi-board-item__id"
            style={{
              color: type?.color ?? 'var(--chrome-text-dim)',
              borderColor: `${type?.color ?? 'var(--chrome-border)'}66`,
            }}
          >
            {isBugType(type) && <Bug size={10} aria-label="Bug" />}
            {item.id}
          </span>
          {parentEpic && (
            <span
              className="pi-board-item__epic-badge"
              title={`Epic: ${parentEpic.id} ${parentEpic.title || ''}`}
            >
              {parentEpic.id}
            </span>
          )}
          {isBlocker && (
            <span
              className="pi-board-item__blocker-badge"
              title="Blocks the item currently being dragged"
            >
              Blocker
            </span>
          )}
          {aside && (
            <span
              className="pi-board-item__set-aside-badge"
              title={describeDeprioritized(aside, titleOf)}
            >
              Deprioritized
            </span>
          )}
          {priority && !extra?.hidePriority && (
            <span
              className="pi-board-item__category"
              style={{
                color: priority.color,
                borderColor: `${priority.color}44`,
                background: `${priority.color}18`,
              }}
              title={`Priority: ${priority.label}`}
            >
              {priority.label}
            </span>
          )}
          {category && (
            <span
              className="pi-board-item__category"
              style={{
                color: category.color,
                borderColor: `${category.color}44`,
                background: `${category.color}18`,
              }}
            >
              {category.label}
            </span>
          )}
        </div>
        <div className="pi-board-item__title">{item.title || 'Untitled'}</div>
        {extra?.body}
        <div className="pi-board-item__footer">
          {team && isItemWorkable(requirements, item) && (
            <MemberPicker
              team={team}
              assigneeId={item.assigneeId}
              compact={true}
              onAssign={(assigneeId) => onUpdateItem(item.id, { assigneeId })}
              onClear={() => onUpdateItem(item.id, { assigneeId: undefined })}
            />
          )}
          {isItemWorkable(requirements, item) && (
            <PointsPicker
              points={item.points}
              compact={true}
              onChange={(points) => onUpdateItem(item.id, { points })}
            />
          )}
          {extra?.action}
        </div>
      </div>
    );
  };

  const reasonChip = (reason: CandidateReason) => (
    <span
      key={reason.kind}
      className={`backlog-panel__reason backlog-panel__reason--${reason.kind}`}
      style={
        reason.color
          ? {
              color: reason.color,
              borderColor: `${reason.color}44`,
              background: `${reason.color}18`,
            }
          : undefined
      }
      title={reason.detail}
    >
      {reason.label}
    </span>
  );
  const assign = (itemId: string) => {
    if (!planSprint || !onAssignItem) return;
    setAssignError(onAssignItem(itemId, planSprint.id));
  };
  const group = (id: string, title: string, hint: string, cards: React.ReactNode[]) =>
    cards.length > 0 && (
      <section className="backlog-panel__group" data-group={id}>
        <h4 className="backlog-panel__group-title" title={hint}>
          {title} <span>{cards.length}</span>
        </h4>
        {cards}
      </section>
    );
  const shownReady = candidates?.ready.filter((c) => matches(c.item)) ?? [];
  const shownWaiting = candidates?.waiting.filter((c) => matches(c.item)) ?? [];
  const shownAside = candidates ? filteredItems.filter((item) => deprioritized.has(item.id)) : [];

  if (isCollapsed) {
    return (
      <aside
        className={`backlog-panel is-collapsed${isDragOver ? ' is-drag-over' : ''}`}
        aria-label="Backlog"
        {...dropHandlers}
      >
        <button
          type="button"
          className="backlog-panel__rail"
          onClick={onToggleCollapsed}
          aria-expanded={false}
          aria-label={`Expand backlog (${countLabel})`}
          title={`Backlog - ${countLabel}.${canEdit ? ' Drop a card here to unschedule it.' : ''}`}
        >
          <ChevronRight size={14} />
          <Inbox size={14} />
          <span className="backlog-panel__count">{items.length}</span>
          <span className="backlog-panel__rail-label">Backlog</span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      className={`backlog-panel${isDragOver ? ' is-drag-over' : ''}`}
      aria-label="Backlog"
      {...dropHandlers}
    >
      <div className="backlog-panel__header">
        <Inbox size={14} className="backlog-panel__icon" />
        <span className="backlog-panel__title">Backlog</span>
        <span className="backlog-panel__count" title={countLabel}>
          {items.length}
        </span>
        <button
          type="button"
          className="backlog-panel__collapse-toggle"
          onClick={onToggleCollapsed}
          aria-expanded={true}
          aria-label="Collapse backlog"
          title="Collapse backlog"
        >
          <ChevronLeft size={14} />
        </button>
      </div>
      <input
        className="backlog-panel__search"
        placeholder="Search backlog..."
        aria-label="Search backlog"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {sprints.length > 0 && (
        <div className="backlog-panel__plan">
          <ListOrdered size={13} aria-hidden="true" />
          <MenuPicker
            label="Plan for"
            value={planSprint?.id ?? ''}
            placeholder="Next up for a sprint..."
            width={220}
            options={[
              {
                id: '',
                label: 'Backlog order',
                description: 'The backlog as it is, with nothing worked out',
              },
              ...sprints.map((sprint) => ({
                id: sprint.id,
                label: sprint.name,
                group: sprint.piName,
                description: `What could go into ${sprint.name} next (${formatPlanDateRange(sprint.startDate, sprint.endDate)})`,
              })),
            ]}
            onChange={(id) => {
              setAssignError(null);
              setPlanFor(id);
            }}
          />
          {!planSprint && (
            <button
              type="button"
              className="backlog-panel__plan-start"
              title="Lists what could go into the sprint next, best first, and says why"
              onClick={() => setPlanFor(defaultPlanningSprint(sprints, today)?.id ?? '')}
            >
              Next up
            </button>
          )}
        </div>
      )}
      {candidates ? (
        <p className="backlog-panel__hint" role="status">
          Best candidates for {candidates.sprint.name} first.{' '}
          {candidates.room === null
            ? ''
            : candidates.room >= 0
              ? `It has room for ${candidates.room} more ${candidates.room === 1 ? 'pt' : 'pts'}.`
              : `It is over capacity by ${-candidates.room} ${candidates.room === -1 ? 'pt' : 'pts'}.`}
        </p>
      ) : (
        canEdit && (
          <p className="backlog-panel__hint">
            Drag a card into a sprint to schedule it. Drop one here to unschedule it.
          </p>
        )
      )}
      {assignError && (
        <p className="backlog-panel__error" role="alert">
          {assignError}
        </p>
      )}
      <div className="backlog-panel__items">
        {candidates ? (
          shownReady.length + shownWaiting.length + shownAside.length === 0 ? (
            <p className="backlog-panel__empty">
              {items.length === 0 ? 'Everything is scheduled.' : 'No backlog items match.'}
            </p>
          ) : (
            <>
              {group(
                'ready',
                'Next up',
                `Could start in ${candidates.sprint.name}, best first`,
                shownReady.map((candidate) =>
                  card(candidate.item, {
                    hidePriority: true,
                    body: (candidate.reasons.length > 0 || candidate.overRoom) && (
                      <div className="backlog-panel__reasons">
                        {candidate.reasons.map(reasonChip)}
                        {candidate.overRoom && (
                          <span
                            className="backlog-panel__reason backlog-panel__reason--over"
                            title={`Its points are more than ${candidates.sprint.name} has room left for`}
                          >
                            Over room
                          </span>
                        )}
                      </div>
                    ),
                    action: canEdit && onAssignItem && (
                      <button
                        type="button"
                        className="backlog-panel__add"
                        title={`Add to ${candidates.sprint.name}`}
                        aria-label={`Add ${candidate.item.id} to ${candidates.sprint.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          assign(candidate.item.id);
                        }}
                      >
                        Add <ArrowRight size={11} aria-hidden="true" />
                      </button>
                    ),
                  }),
                ),
              )}
              {group(
                'waiting',
                'Waiting on other work',
                `Something has to be finished first that is not planned to be before ${candidates.sprint.name} begins`,
                shownWaiting.map((candidate) =>
                  card(candidate.item, {
                    hidePriority: true,
                    body: (
                      <div className="backlog-panel__reasons">
                        <span
                          className="backlog-panel__reason backlog-panel__reason--waiting"
                          title={`Not finished, and not planned to be before ${candidates.sprint.name} begins: ${candidate.waitingOn
                            .map((blocker) => `${blocker.id} ${blocker.title || 'Untitled'}`)
                            .join(', ')}`}
                        >
                          Waits on {candidate.waitingOn.map((blocker) => blocker.id).join(', ')}
                        </span>
                        {candidate.reasons.map(reasonChip)}
                      </div>
                    ),
                  }),
                ),
              )}
              {group(
                'deprioritized',
                'Deprioritized',
                'Set aside, so not offered. Open one to keep it in scope.',
                shownAside.map((item) => card(item)),
              )}
            </>
          )
        ) : filteredItems.length === 0 ? (
          <p className="backlog-panel__empty">
            {items.length === 0 ? 'Everything is scheduled.' : 'No backlog items match.'}
          </p>
        ) : (
          filteredItems.map((item) => card(item))
        )}
      </div>
    </aside>
  );
}
