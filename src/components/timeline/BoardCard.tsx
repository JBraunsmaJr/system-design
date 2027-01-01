import { memo } from 'react';
import { AlertTriangle, ArrowRight, Bug, ShieldAlert } from 'lucide-react';
import type {
  RequirementCategory,
  RequirementItem,
} from '../../domain/requirements/requirementsTypes';
import type { WorkPriorityLevel } from '../../domain/requirements/workPriority';
import type { ScheduleConflictSeverity } from '../../domain/timeline/scheduleConflicts';
import type { CandidateReason, SprintCandidate } from '../../domain/timeline/sprintCandidates';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { MergeRequestBadge } from '../requirements/MergeRequestBadge';
import { useCanEdit } from '../requirements/canEditContext';
import { MemberPicker } from '../team/MemberPicker';
import { PointsPicker } from '../team/PointsPicker';

/** What can be done with any card on the board. One object for all of them,
 * the same for as long as the board is open. */
export interface BoardCardActions {
  onSelect: (itemId: string) => void;
  onDragStart: (itemId: string) => void;
  onDragEnd: () => void;
  onUpdate: (itemId: string, patch: Partial<RequirementItem>) => void;
}

export interface BoardCardProps {
  item: RequirementItem;
  place: 'backlog' | 'sprint';
  actions: BoardCardActions;
  typeColor?: string;
  isBug: boolean;
  isSecurity: boolean;
  category?: RequirementCategory;
  priority?: WorkPriorityLevel;
  parentEpic?: RequirementItem;
  team?: TeamDocument;
  isWorkable: boolean;
  isDragging: boolean;
  /** It blocks the item being dragged. */
  isBlocker: boolean;
  /** Why it is deprioritized, when it is. */
  setAside?: string;
  conflict?: ScheduleConflictSeverity;
  /** What it is in conflict with. */
  conflictWith?: string;
  /** How it does as a candidate for `sprintName`, in a backlog read for that
   * sprint. */
  candidate?: SprintCandidate;
  sprintName?: string;
  onAdd?: (itemId: string) => void;
}

function Reason({ reason }: { reason: CandidateReason }) {
  return (
    <span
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
}

function CandidateReasons({
  candidate,
  sprintName,
}: {
  candidate: SprintCandidate;
  sprintName?: string;
}) {
  const { reasons, waitingOn } = candidate;
  const isWaiting = waitingOn.length > 0;
  const isOverRoom = !isWaiting && candidate.overRoom;
  if (reasons.length === 0 && !isWaiting && !isOverRoom) return null;
  return (
    <div className="backlog-panel__reasons">
      {isWaiting && (
        <span
          className="backlog-panel__reason backlog-panel__reason--waiting"
          title={`Not finished, and not planned to be before ${sprintName} begins: ${waitingOn
            .map((blocker) => `${blocker.id} ${blocker.title || 'Untitled'}`)
            .join(', ')}`}
        >
          Waits on {waitingOn.map((blocker) => blocker.id).join(', ')}
        </span>
      )}
      {reasons.map((reason) => (
        <Reason key={reason.kind} reason={reason} />
      ))}
      {isOverRoom && (
        <span
          className="backlog-panel__reason backlog-panel__reason--over"
          title={`Its points are more than ${sprintName} has room left for`}
        >
          Over room
        </span>
      )}
    </div>
  );
}

/**
 * A card on the board, in a sprint or in the backlog.
 *
 * Memoized, and there can be a thousand: picking one up, moving it over the
 * board and dropping it each render the lists they are in, and only the cards
 * that look different after may render with them. So everything here has to
 * stay the same object until it changes; useBoardCards sees to that.
 */
export const BoardCard = memo(function BoardCard({
  item,
  place,
  actions,
  typeColor,
  isBug,
  isSecurity,
  category,
  priority,
  parentEpic,
  team,
  isWorkable,
  isDragging,
  isBlocker,
  setAside,
  conflict,
  conflictWith,
  candidate,
  sprintName,
  onAdd,
}: BoardCardProps) {
  const canEdit = useCanEdit();
  const classes = [
    'pi-board-item',
    place === 'backlog' && 'backlog-panel__item',
    isDragging && 'is-dragging',
    conflict === 'blocked' && 'is-conflicted',
    conflict === 'risk' && 'is-at-risk',
    isBlocker && 'is-blocker-highlight',
    setAside && 'is-deprioritized',
  ];
  const dragHint =
    place === 'backlog' ? 'Drag into a sprint to schedule it' : 'Drag to move to another sprint';
  return (
    <div
      className={classes.filter(Boolean).join(' ')}
      draggable={canEdit}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id);
        e.dataTransfer.effectAllowed = 'move';
        requestAnimationFrame(() => actions.onDragStart(item.id));
      }}
      onDragEnd={() => actions.onDragEnd()}
      onClick={() => actions.onSelect(item.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          actions.onSelect(item.id);
        }
      }}
      title={`Click to view description${canEdit ? ` • ${dragHint}` : ''}`}
    >
      <div className="pi-board-item__header">
        <span
          className="pi-board-item__id"
          style={{
            color: typeColor ?? 'var(--chrome-text-dim)',
            borderColor: `${typeColor ?? 'var(--chrome-border)'}66`,
          }}
        >
          {isBug && <Bug size={10} aria-label="Bug" />}
          {isSecurity && <ShieldAlert size={10} aria-label="Security" />}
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
        {conflict === 'blocked' && (
          <AlertTriangle
            size={12}
            className="pi-board-item__conflict-warning"
            aria-label={`Blocked by ${conflictWith} - move this or its blocker to a different sprint to resolve`}
          />
        )}
        {conflict === 'risk' && (
          <AlertTriangle
            size={12}
            className="pi-board-item__risk-warning"
            aria-label={`Same sprint as its blocker ${conflictWith} - make sure that's done first`}
          />
        )}
        {setAside && (
          <span className="pi-board-item__set-aside-badge" title={setAside}>
            Deprioritized
          </span>
        )}
        {/* A candidate's reasons say its priority. */}
        {priority && !candidate && (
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
      {place === 'sprint' && <MergeRequestBadge item={item} />}
      {candidate && <CandidateReasons candidate={candidate} sprintName={sprintName} />}
      <div className="pi-board-item__footer">
        {team && isWorkable && (
          <MemberPicker
            team={team}
            assigneeId={item.assigneeId}
            compact={true}
            onAssign={(assigneeId) => actions.onUpdate(item.id, { assigneeId })}
            onClear={() => actions.onUpdate(item.id, { assigneeId: undefined })}
          />
        )}
        {isWorkable && (
          <PointsPicker
            points={item.points}
            compact={true}
            onChange={(points) => actions.onUpdate(item.id, { points })}
          />
        )}
        {onAdd && canEdit && (
          <button
            type="button"
            className="backlog-panel__add"
            title={`Add to ${sprintName}`}
            aria-label={`Add ${item.id} to ${sprintName}`}
            onClick={(e) => {
              e.stopPropagation();
              onAdd(item.id);
            }}
          >
            Add <ArrowRight size={11} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
});
