import { formatPlanDateRange } from '../../domain/timeline/planDates';
import { useCanEdit } from '../requirements/canEditContext';
import { useCallback, useMemo, useState } from 'react';
import { useDragOverState } from './useDragOverState';
import { ChevronLeft, ChevronRight, Inbox, ListOrdered } from 'lucide-react';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { type ProgramIncrement, todayISO } from '../../domain/timeline/programIncrements';
import {
  computeSprintCandidates,
  defaultPlanningSprint,
  planningSprints,
} from '../../domain/timeline/sprintCandidates';
import { deprioritizedIn } from '../../domain/requirements/scope';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { ShowMore } from '../../common/components/ShowMore';
import { useBatches } from '../../common/hooks/useBatches';
import type { BoardCardActions } from './BoardCard';
import { useBoardCards } from './useBoardCards';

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
  cardActions: BoardCardActions;
  onDropItem: (itemId: string) => void;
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
 * is not unusual, and there can be a thousand). Only the first of them are
 * on the page, and more as it is scrolled; the count, the search and what is
 * next up are always of the whole backlog. The drag bookkeeping (counter-based enter/leave,
 * dataTransfer with a state fallback) mirrors SprintBoardColumn's.
 *
 * Not memoized, but its cards are (BoardCard): it renders with TimelineView,
 * and again as a card is dragged on and off it.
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
  cardActions,
  onDropItem,
  isCollapsed,
  onToggleCollapsed,
}: BacklogPanelProps) {
  const dragOver = useDragOverState(draggedItemId);
  const isDragOver = dragOver.isDragOver;
  const [query, setQuery] = useState('');
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  const deprioritized = deprioritizedIn(requirements, workflow);
  const card = useBoardCards({
    place: 'backlog',
    requirements,
    team,
    draggedItemId,
    blockingItemIds,
    parentEpicByItemId,
    actions: cardActions,
  });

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
    cardActions.onDragEnd();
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

  const planSprintId = planSprint?.id;
  const assign = useCallback(
    (itemId: string) => {
      if (planSprintId && onAssignItem) setAssignError(onAssignItem(itemId, planSprintId));
    },
    [planSprintId, onAssignItem],
  );

  const { limit, showMore } = useBatches(`${planFor} ${q}`);
  /** A part of the backlog as read for a sprint, of `total` cards. */
  const group = (
    id: string,
    title: string,
    hint: string,
    total: number,
    cards: React.ReactNode[],
  ) =>
    cards.length > 0 && (
      <section className="backlog-panel__group" data-group={id}>
        <h4 className="backlog-panel__group-title" title={hint}>
          {title} <span>{total}</span>
        </h4>
        {cards}
      </section>
    );
  const shownReady = candidates?.ready.filter((c) => matches(c.item)) ?? [];
  const shownWaiting = candidates?.waiting.filter((c) => matches(c.item)) ?? [];
  const shownAside = candidates ? filteredItems.filter((item) => deprioritized.has(item.id)) : [];
  // The groups are one list, one after the other, as far as it is drawn.
  const waitingFrom = shownReady.length;
  const asideFrom = waitingFrom + shownWaiting.length;
  const total = candidates ? asideFrom + shownAside.length : filteredItems.length;
  const upTo = (from: number) => Math.max(0, limit - from);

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
          total === 0 ? (
            <p className="backlog-panel__empty">
              {items.length === 0 ? 'Everything is scheduled.' : 'No backlog items match.'}
            </p>
          ) : (
            <>
              {group(
                'ready',
                'Next up',
                `Could start in ${candidates.sprint.name}, best first`,
                shownReady.length,
                shownReady.slice(0, limit).map((candidate) =>
                  card(candidate.item, {
                    candidate,
                    sprintName: candidates.sprint.name,
                    onAdd: onAssignItem && assign,
                  }),
                ),
              )}
              {group(
                'waiting',
                'Waiting on other work',
                `Something has to be finished first that is not planned to be before ${candidates.sprint.name} begins`,
                shownWaiting.length,
                shownWaiting
                  .slice(0, upTo(waitingFrom))
                  .map((candidate) =>
                    card(candidate.item, { candidate, sprintName: candidates.sprint.name }),
                  ),
              )}
              {group(
                'deprioritized',
                'Deprioritized',
                'Set aside, so not offered. Open one to keep it in scope.',
                shownAside.length,
                shownAside.slice(0, upTo(asideFrom)).map((item) => card(item)),
              )}
            </>
          )
        ) : filteredItems.length === 0 ? (
          <p className="backlog-panel__empty">
            {items.length === 0 ? 'Everything is scheduled.' : 'No backlog items match.'}
          </p>
        ) : (
          filteredItems.slice(0, limit).map((item) => card(item))
        )}
        <ShowMore left={total - limit} onMore={showMore} />
      </div>
    </aside>
  );
}
