import { useCanEdit } from '../requirements/canEditContext';
import { useState } from 'react';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import { useDragReorder } from '../demos/useDragReorder';
import type { TeamStore } from '../../collab/stores/teamStore';
import { useFollowingDraft } from '../../common/hooks/useFollowingDraft';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import {
  canRemoveStatus,
  cleanStatusLabel,
  MAX_STATUS_LABEL,
  MAX_STATUSES,
  newStatusId,
  resolveStatus,
  STATUS_CATEGORIES,
  STATUS_CATEGORY_COLORS,
  type StatusCategory,
  statusCategoryLabel,
  statusOrderAfterMove,
  type WorkflowStatus,
  workflowOf,
} from '../../domain/requirements/workflow';
import { FilterMenu } from '../requirements/FilterMenu';
import { StatusIcon } from '../requirements/StatusIcon';

interface StatusSettingsCardProps {
  team: TeamDocument;
  teamStore: TeamStore;
  /** The open document, for how many of its items are in each status. */
  requirements?: RequirementsDocument;
}

const CATEGORY_OPTIONS = STATUS_CATEGORIES.map((category) => ({
  value: category.id,
  label: category.label,
  detail: category.description,
}));

interface StatusRowProps {
  status: WorkflowStatus;
  inUse: number;
  /** False for the only status work can start in, or finish in: it can be
   * neither removed nor moved to another category. */
  canGo: boolean;
  onSave: (status: WorkflowStatus) => void;
  handleProps?: ReturnType<ReturnType<typeof useDragReorder>['itemProps']>;
  onDelete: () => void;
}

function StatusRow({ status, inUse, canGo, onSave, handleProps, onDelete }: StatusRowProps) {
  const canEdit = useCanEdit();
  const [draft, setDraft] = useFollowingDraft(status.label);
  const commit = () => {
    const label = cleanStatusLabel(draft);
    // A status has to be called something: an emptied name goes back.
    if (!label) return setDraft(status.label);
    setDraft(label);
    if (label !== status.label) onSave({ ...status, label });
  };
  const pinned = `Work needs a status to ${
    status.category === 'done' ? 'finish in' : 'start in'
  }, and this is the only one. Add another first.`;
  return (
    <div className="priority-level status-level">
      {handleProps && (
        <button
          type="button"
          className="priority-level__grip"
          aria-label={`Reorder ${status.label}`}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          title="Drag to reorder, or press Alt+Up / Alt+Down"
          {...handleProps}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
      )}
      <span className="status-level__icon" style={{ color: status.color }} aria-hidden="true">
        <StatusIcon category={status.category} size={14} />
      </span>
      <input
        type="color"
        className="priority-level__color"
        value={status.color}
        disabled={!canEdit}
        aria-label={`Color of ${status.label}`}
        onChange={(e) => onSave({ ...status, color: e.target.value })}
      />
      <input
        type="text"
        className="priority-level__label"
        value={draft}
        readOnly={!canEdit}
        maxLength={MAX_STATUS_LABEL}
        aria-label={`Name of status ${status.label}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {canEdit && canGo ? (
        <FilterMenu
          single
          label="Means"
          options={CATEGORY_OPTIONS}
          selected={[status.category]}
          onToggle={(category) => onSave({ ...status, category: category as StatusCategory })}
          onClear={() => {}}
          clearText={null}
        />
      ) : (
        <span className="status-level__pinned" title={canEdit ? pinned : undefined}>
          Means: {statusCategoryLabel(status.category)}
        </span>
      )}
      {inUse > 0 && (
        <span
          className="priority-level__in-use"
          title={`${inUse} ${inUse === 1 ? 'item' : 'items'} in this document in this status`}
        >
          {inUse} in use
        </span>
      )}
      {canEdit && (
        <button
          type="button"
          className="extra-day-chip__remove"
          onClick={onDelete}
          disabled={!canGo}
          title={
            !canGo
              ? pinned
              : inUse > 0
                ? `Remove this status. The ${inUse} ${inUse === 1 ? 'item' : 'items'} in it will show as not started.`
                : 'Remove this status'
          }
          aria-label={`Remove ${status.label}`}
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

/**
 * The statuses the team's work moves through, in the Team view's settings:
 * an ordered list the status menus offer, each saying what it means to the
 * editor (workflow.ts). Every change is written as it is made, like the
 * settings beside it.
 */
export function StatusSettingsCard({ team, teamStore, requirements }: StatusSettingsCardProps) {
  const canEdit = useCanEdit();
  const workflow = workflowOf(team.settings);
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<StatusCategory>('in-verification');
  const full = workflow.length >= MAX_STATUSES;

  const { listRef, itemProps, rowState, dragging } = useDragReorder({
    count: workflow.length,
    onMove: (from, to) => teamStore.reorderStatuses(statusOrderAfterMove(workflow, from, to)),
  });

  const inUseById = new Map<string, number>();
  for (const item of requirements?.items ?? []) {
    if (!requirements || !isItemWorkable(requirements, item)) continue;
    const id = resolveStatus(workflow, item.status).id;
    inUseById.set(id, (inUseById.get(id) ?? 0) + 1);
  }

  const add = () => {
    const label = cleanStatusLabel(newLabel);
    if (!label || full) return;
    teamStore.saveStatus({
      id: newStatusId(label, workflow),
      label,
      color: STATUS_CATEGORY_COLORS[newCategory],
      category: newCategory,
    });
    setNewLabel('');
  };

  return (
    <div className="settings-section-card">
      <div className="settings-section-card__header">
        <div>
          <h3>Statuses</h3>
          <p>
            The statuses a ticket moves through, in order. Name them as your team works; what each
            one means decides how it is counted: only <strong>Done</strong> counts as completed, and{' '}
            <strong>Dropped</strong> work counts toward nothing.
          </p>
        </div>
      </div>
      <div className="settings-section-card__body">
        <ol
          ref={listRef}
          className={`extra-days__list priority-levels${dragging ? ' is-reordering' : ''}`}
        >
          {workflow.map((status, index) => (
            <li key={status.id} className={`priority-levels__row${rowState(index)}`}>
              <StatusRow
                status={status}
                inUse={inUseById.get(status.id) ?? 0}
                canGo={canRemoveStatus(workflow, status.id)}
                onSave={teamStore.saveStatus}
                handleProps={canEdit && workflow.length > 1 ? itemProps(index) : undefined}
                onDelete={() => teamStore.deleteStatus(status.id)}
              />
            </li>
          ))}
        </ol>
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
              maxLength={MAX_STATUS_LABEL}
              placeholder="New status, e.g. In review"
              aria-label="Name of a new status"
              disabled={full}
              onChange={(e) => setNewLabel(e.target.value)}
            />
            <FilterMenu
              single
              label="Means"
              options={CATEGORY_OPTIONS}
              selected={[newCategory]}
              onToggle={(category) => setNewCategory(category as StatusCategory)}
              onClear={() => {}}
              clearText={null}
            />
            <button
              type="submit"
              className="team-view__secondary-btn"
              disabled={full || !cleanStatusLabel(newLabel)}
              title={
                full
                  ? `A team can have up to ${MAX_STATUSES} statuses`
                  : 'Add at the end, then move it to where it belongs'
              }
            >
              <Plus size={13} /> Add Status
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
