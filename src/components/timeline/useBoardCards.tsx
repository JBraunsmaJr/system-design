import {
  getItemType,
  isBugType,
  isItemWorkable,
  isSecurityType,
} from '../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { deprioritizedIn, describeDeprioritized } from '../../domain/requirements/scope';
import { resolveWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import type { ScheduleConflictSeverity } from '../../domain/timeline/scheduleConflicts';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { useWorkflow } from '../requirements/workflowContext';
import { BoardCard, type BoardCardActions, type BoardCardProps } from './BoardCard';

/**
 * Makes the cards of one list on the board. What a card needs from the rest
 * of the plan is looked up here and handed over as words and as objects that
 * stay the same, since a card renders again when any of it is new.
 */
export function useBoardCards({
  place,
  requirements,
  team,
  draggedItemId,
  blockingItemIds,
  parentEpicByItemId,
  conflictSeverityByItemId,
  actions,
}: {
  place: BoardCardProps['place'];
  requirements: RequirementsDocument;
  team?: TeamDocument;
  draggedItemId: string | null;
  blockingItemIds?: Set<string>;
  parentEpicByItemId?: Map<string, RequirementItem>;
  conflictSeverityByItemId?: Map<
    string,
    { severity: ScheduleConflictSeverity; blocker: RequirementItem }
  >;
  actions: BoardCardActions;
}) {
  const workflow = useWorkflow();
  const deprioritized = deprioritizedIn(requirements, workflow);
  const priorityLevels = workPrioritiesOf(team?.settings);
  const titleOf = (id: string) => requirements.items.find((other) => other.id === id)?.title;

  return (
    item: RequirementItem,
    planning?: Pick<BoardCardProps, 'candidate' | 'sprintName' | 'onAdd'>,
  ) => {
    const type = getItemType(requirements, item.typeId);
    const aside = deprioritized.get(item.id);
    const conflict = conflictSeverityByItemId?.get(item.id);
    return (
      <BoardCard
        key={item.id}
        item={item}
        place={place}
        actions={actions}
        typeColor={type?.color}
        isBug={isBugType(type)}
        isSecurity={isSecurityType(type)}
        category={
          item.categoryId
            ? requirements.categories.find((c) => c.id === item.categoryId)
            : undefined
        }
        priority={resolveWorkPriority(item, priorityLevels)}
        parentEpic={parentEpicByItemId?.get(item.id)}
        team={team}
        isWorkable={isItemWorkable(requirements, item)}
        isDragging={draggedItemId === item.id}
        isBlocker={blockingItemIds?.has(item.id) ?? false}
        setAside={aside && describeDeprioritized(aside, titleOf)}
        conflict={conflict?.severity}
        conflictWith={
          conflict &&
          `${conflict.blocker.id}${conflict.blocker.title ? ` (${conflict.blocker.title})` : ''}`
        }
        {...planning}
      />
    );
  };
}
