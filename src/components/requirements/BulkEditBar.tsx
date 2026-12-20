import { NO_RELEASE } from '../../domain/timeline/releases';
import { releaseOptions } from './releaseMenu';
import { useMarkers } from './releasesContext';
import { useWorkflow } from './workflowContext';
import { useId, useState } from 'react';
import { Building2, CheckSquare, Square, Tag, X } from 'lucide-react';
import { canPromote } from '../../domain/requirements/workspaceItems';
import { promoteAfterAsking, useWorkspaceTickets } from './workspaceTicketsContext';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import { collectTags, normalizeTag } from '../../domain/requirements/requirementTags';
import { MenuPicker } from './MenuPicker';
import { type BulkItemUpdate, bulkPatches } from '../../domain/requirements/requirementsBulkEdit';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { hasWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { workPriorityIdFromOption, workPriorityMenuOptions } from './workPriorityMenu';

/** A native select value meaning "none" - can't collide with an id. */
const NONE = '__none__';

interface BulkEditBarProps {
  doc: RequirementsDocument;
  /** The selected items that are currently shown. */
  selectedItems: RequirementItem[];
  /** How many items are shown - what "Select all" would select. */
  visibleCount: number;
  team?: TeamDocument;
  programIncrements: ProgramIncrement[];
  /** Every tag in the document, suggested when adding one. */
  allTags: string[];
  onSelectAll: () => void;
  onClearSelection: () => void;
  onApply: (updates: BulkItemUpdate[]) => void;
  onExit: () => void;
}

/**
 * Shown while selecting items in the Requirements view: what's selected,
 * and changes to make to all of it at once. Each change is one store
 * operation - one undo step - however many items it touches.
 *
 * The controls are native selects: picking a value applies it right away
 * and the select returns to its label, ready for the next change.
 */
export function BulkEditBar({
  doc,
  selectedItems,
  visibleCount,
  team,
  programIncrements,
  allTags,
  onSelectAll,
  onClearSelection,
  onApply,
  onExit,
}: BulkEditBarProps) {
  const workflow = useWorkflow();
  const workspaceTickets = useWorkspaceTickets();
  const releases = releaseOptions(useMarkers());
  const [tagDraft, setTagDraft] = useState('');
  const tagListId = useId();
  const count = selectedItems.length;
  const workableCount = selectedItems.filter((i) => isItemWorkable(doc, i)).length;
  const nothing = count === 0;
  const typeOf = new Map(doc.itemTypes.map((type) => [type.id, type]));
  const promotable = selectedItems.filter((item) => canPromote(item, typeOf.get(item.typeId)));
  const noWork = workableCount === 0;
  const prioritizedCount = selectedItems.filter((i) => hasWorkPriority(doc, i)).length;
  const priorityTitle =
    prioritizedCount === 0
      ? 'Only requirements, work items and epics have a priority - none are selected'
      : prioritizedCount < count
        ? `Applies to the ${prioritizedCount} selected ${prioritizedCount === 1 ? 'item that has' : 'items that have'} a priority`
        : undefined;
  const selectedTags = collectTags(selectedItems);
  const workTitle = noWork
    ? 'Only work items have this - none are selected'
    : workableCount < count
      ? `Applies to the ${workableCount} work ${workableCount === 1 ? 'item' : 'items'} selected`
      : undefined;

  const addTag = () => {
    const tag = normalizeTag(tagDraft);
    if (!tag) return;
    onApply(bulkPatches.addTag(selectedItems, tag));
    setTagDraft('');
  };

  return (
    <div className="bulk-edit-bar" role="toolbar" aria-label="Bulk edit">
      <div className="bulk-edit-bar__selection">
        <strong aria-live="polite">{count} selected</strong>
        <button
          type="button"
          className="bulk-edit-bar__link"
          onClick={onSelectAll}
          disabled={visibleCount === 0 || count === visibleCount}
        >
          <CheckSquare size={12} /> Select all {visibleCount}
        </button>
        <button
          type="button"
          className="bulk-edit-bar__link"
          onClick={onClearSelection}
          disabled={nothing}
        >
          <Square size={12} /> Clear
        </button>
      </div>

      <div className="bulk-edit-bar__actions">
        <MenuPicker
          label="Set status of selected items"
          value=""
          placeholder="Status"
          options={workflow}
          disabled={nothing || noWork}
          title={workTitle}
          onChange={(id) =>
            onApply(
              bulkPatches.status(doc, selectedItems, id as RequirementItem['status'], workflow),
            )
          }
        />

        <MenuPicker
          label="Set priority of selected items"
          value=""
          placeholder="Priority"
          width={170}
          options={workPriorityMenuOptions(workPrioritiesOf(team?.settings))}
          disabled={nothing || prioritizedCount === 0}
          title={priorityTitle}
          onChange={(id) =>
            onApply(bulkPatches.priority(doc, selectedItems, workPriorityIdFromOption(id)))
          }
        />

        <MenuPicker
          label="Move selected items to a sprint"
          value=""
          placeholder="Sprint"
          width={220}
          options={[
            { id: NONE, label: 'Backlog (no sprint)' },
            ...programIncrements.flatMap((pi) =>
              pi.sprints.map((sp) => ({
                id: sp.id,
                label: sp.name || 'Unnamed sprint',
                group: pi.name || 'Unnamed PI',
              })),
            ),
          ]}
          disabled={nothing || noWork}
          title={workTitle}
          onChange={(id) =>
            onApply(bulkPatches.sprint(doc, selectedItems, id === NONE ? undefined : id))
          }
        />

        {releases.length > 0 && (
          <MenuPicker
            label="Put selected items in a release"
            value=""
            placeholder="Release"
            width={230}
            options={[
              { id: NONE, label: 'Not chosen' },
              { id: NO_RELEASE, label: 'No release' },
              ...releases,
            ]}
            disabled={nothing}
            onChange={(id) =>
              onApply(bulkPatches.release(doc, selectedItems, id === NONE ? undefined : id))
            }
          />
        )}

        <MenuPicker
          label="Set category of selected items"
          value=""
          placeholder="Category"
          width={200}
          options={[
            { id: NONE, label: 'No category' },
            ...doc.categories.map((c) => ({ id: c.id, label: c.label, color: c.color })),
          ]}
          disabled={nothing}
          onChange={(id) =>
            onApply(bulkPatches.category(selectedItems, id === NONE ? undefined : id))
          }
        />

        {team && (
          <MenuPicker
            label="Assign selected items"
            value=""
            placeholder="Assignee"
            width={210}
            options={[
              { id: NONE, label: 'Unassigned' },
              ...team.members.map((m) => ({ id: m.id, label: m.name || 'Unnamed' })),
            ]}
            disabled={nothing || noWork}
            title={workTitle}
            onChange={(id) =>
              onApply(bulkPatches.assignee(doc, selectedItems, id === NONE ? undefined : id))
            }
          />
        )}

        <div className="bulk-edit-bar__tag">
          <Tag size={11} aria-hidden />
          <input
            className="bulk-edit-bar__tag-input"
            value={tagDraft}
            placeholder="Add tag"
            list={tagListId}
            disabled={nothing}
            aria-label="Add a tag to selected items"
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTag();
              }
            }}
          />
          <datalist id={tagListId}>
            {allTags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          <button
            type="button"
            className="bulk-edit-bar__tag-add"
            disabled={nothing || !normalizeTag(tagDraft)}
            onClick={addTag}
          >
            Add
          </button>
        </div>

        {selectedTags.length > 0 && (
          <MenuPicker
            label="Remove a tag from selected items"
            value=""
            placeholder="Remove tag"
            options={selectedTags.map((t) => ({ id: t, label: t }))}
            onChange={(tag) => onApply(bulkPatches.removeTag(selectedItems, tag))}
          />
        )}
        {workspaceTickets?.editable && (
          <button
            type="button"
            className="bulk-edit-bar__link"
            disabled={promotable.length === 0}
            title={
              promotable.length === 0
                ? 'Work items and epics can be moved to the workspace - none are selected'
                : promotable.length < count
                  ? `Moves the ${promotable.length} selected work ${promotable.length === 1 ? 'item or epic' : 'items and epics'} to ${workspaceTickets.workspaceName}`
                  : `Moves the selected items to ${workspaceTickets.workspaceName}, where any document can plan them`
            }
            onClick={() => {
              promoteAfterAsking(
                workspaceTickets,
                doc,
                promotable.map((item) => item.id),
              );
              onClearSelection();
            }}
          >
            <Building2 size={12} /> Move to workspace
          </button>
        )}
      </div>

      <button
        type="button"
        className="bulk-edit-bar__exit"
        onClick={onExit}
        title="Stop selecting"
        aria-label="Stop selecting"
      >
        <X size={13} />
      </button>
    </div>
  );
}
