import { useCanEdit } from '../requirements/canEditContext';
import { useState } from 'react';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import { useDragReorder } from '../demos/useDragReorder';
import type { TeamStore } from '../../collab/stores/teamStore';
import { useFollowingDraft } from '../../common/hooks/useFollowingDraft';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import {
  cleanWorkPriorityLabel,
  MAX_WORK_PRIORITIES,
  MAX_WORK_PRIORITY_LABEL,
  newWorkPriorityId,
  nextWorkPriorityColor,
  priorityIdOf,
  type WorkPriorityLevel,
  workPrioritiesOf,
  workPriorityOrderAfterMove,
} from '../../domain/requirements/workPriority';

interface PrioritySettingsCardProps {
  team: TeamDocument;
  teamStore: TeamStore;
  /** The open document, for how many of its items are at each level. */
  requirements?: RequirementsDocument;
}

interface LevelRowProps {
  level: WorkPriorityLevel;
  position: number;
  inUse: number;
  onSave: (level: WorkPriorityLevel) => void;
  /** What makes the handle drag the row; absent when there is one level. */
  handleProps?: ReturnType<ReturnType<typeof useDragReorder>['itemProps']>;
  onDelete: () => void;
}

function LevelRow({ level, position, inUse, onSave, handleProps, onDelete }: LevelRowProps) {
  const canEdit = useCanEdit();
  const [draft, setDraft] = useFollowingDraft(level.label);
  const commit = () => {
    const label = cleanWorkPriorityLabel(draft);
    // A level has to be called something: an emptied name goes back.
    if (!label) return setDraft(level.label);
    setDraft(label);
    if (label !== level.label) onSave({ ...level, label });
  };
  return (
    <div className="priority-level">
      {/* The handle, as on a demo's segments: drag it, or Alt+Up / Alt+Down. */}
      {handleProps && (
        <button
          type="button"
          className="priority-level__grip"
          aria-label={`Reorder ${level.label}`}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          title="Drag to reorder, or press Alt+Up / Alt+Down"
          {...handleProps}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
      )}
      <span className="priority-level__rank" aria-hidden>
        {position + 1}
      </span>
      <input
        type="color"
        className="priority-level__color"
        value={level.color}
        disabled={!canEdit}
        aria-label={`Color of ${level.label}`}
        onChange={(e) => onSave({ ...level, color: e.target.value })}
      />
      <input
        type="text"
        className="priority-level__label"
        value={draft}
        readOnly={!canEdit}
        maxLength={MAX_WORK_PRIORITY_LABEL}
        aria-label={`Name of priority ${position + 1}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {inUse > 0 && (
        <span
          className="priority-level__in-use"
          title={`${inUse} ${inUse === 1 ? 'item' : 'items'} in this document at this priority`}
        >
          {inUse} in use
        </span>
      )}
      {canEdit && (
        <button
          type="button"
          className="extra-day-chip__remove"
          onClick={onDelete}
          title={
            inUse > 0
              ? `Remove this priority. The ${inUse} ${inUse === 1 ? 'item' : 'items'} at it will show as having no priority.`
              : 'Remove this priority'
          }
          aria-label={`Remove ${level.label}`}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

/**
 * The team's priority levels for work, in the Team view's settings: an
 * ordered list, most urgent first, that decides what the priority menus
 * offer and how "sort by priority" orders items (workPriority.ts). Every
 * change is written as it is made, like the settings beside it.
 */
export function PrioritySettingsCard({ team, teamStore, requirements }: PrioritySettingsCardProps) {
  const canEdit = useCanEdit();
  const levels = workPrioritiesOf(team.settings);
  const [newLabel, setNewLabel] = useState('');
  const full = levels.length >= MAX_WORK_PRIORITIES;

  // Dragged into order the way a demo's segments are (useDragReorder).
  const { listRef, itemProps, rowState, dragging } = useDragReorder({
    count: levels.length,
    onMove: (from, to) => teamStore.reorderPriorities(workPriorityOrderAfterMove(levels, from, to)),
  });

  const inUseById = new Map<string, number>();
  for (const item of requirements?.items ?? []) {
    const levelId = priorityIdOf(item);
    if (levelId) inUseById.set(levelId, (inUseById.get(levelId) ?? 0) + 1);
  }

  const add = () => {
    const label = cleanWorkPriorityLabel(newLabel);
    if (!label || full) return;
    teamStore.savePriority({
      id: newWorkPriorityId(label, levels),
      label,
      color: nextWorkPriorityColor(levels),
    });
    setNewLabel('');
  };

  return (
    <div className="settings-section-card">
      <div className="settings-section-card__header">
        <div>
          <h3>Priorities</h3>
          <p>
            The priorities a requirement, a ticket or an epic can be given, most urgent first.
            Sorting by priority follows this order, and items with no priority come last.
          </p>
        </div>
      </div>
      <div className="settings-section-card__body">
        {levels.length === 0 ? (
          <div className="extra-days__empty">
            No priorities.{canEdit && ' Add one below to be able to prioritize work.'}
          </div>
        ) : (
          <ol
            ref={listRef}
            className={`extra-days__list priority-levels${dragging ? ' is-reordering' : ''}`}
          >
            {levels.map((level, index) => (
              <li key={level.id} className={`priority-levels__row${rowState(index)}`}>
                <LevelRow
                  level={level}
                  position={index}
                  inUse={inUseById.get(level.id) ?? 0}
                  onSave={teamStore.savePriority}
                  handleProps={canEdit && levels.length > 1 ? itemProps(index) : undefined}
                  onDelete={() => teamStore.deletePriority(level.id)}
                />
              </li>
            ))}
          </ol>
        )}
        {canEdit && (
          <form
            className="priority-level-add"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              type="text"
              className="priority-level__label"
              value={newLabel}
              maxLength={MAX_WORK_PRIORITY_LABEL}
              placeholder="New priority, e.g. Mission critical"
              aria-label="Name of a new priority"
              disabled={full}
              onChange={(e) => setNewLabel(e.target.value)}
            />
            <button
              type="submit"
              className="team-view__secondary-btn"
              disabled={full || !cleanWorkPriorityLabel(newLabel)}
              title={
                full
                  ? `A team can have up to ${MAX_WORK_PRIORITIES} priorities`
                  : 'Add at the bottom, then move it to where it belongs'
              }
            >
              <Plus size={13} /> Add Priority
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
