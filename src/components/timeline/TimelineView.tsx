import { MeetingsMenu } from './MeetingsMenu';
import { useCanEdit } from '../requirements/canEditContext';
import { useWorkflow } from '../requirements/workflowContext';
import type { ItemComments } from '../requirements/comments/useItemComments';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Diamond, FilterX, Flag, Maximize2, Minimize2, Plus, User } from 'lucide-react';
import { useMyTeamMemberId } from '../team/myTeamMember';
import { computeSprintDateRanges, todayISO } from '../../domain/timeline/programIncrements';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import {
  checkScheduleConflict,
  findBlockingItemIds,
  findScheduleConflicts,
  type ScheduleConflictSeverity,
} from '../../domain/timeline/scheduleConflicts';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { addObjective } from '../../collab/stores/addObjective';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';
import { useItemDialogActions } from './useItemDialogActions';
import type { ProgramIncrementsStore } from '../../collab/stores/programIncrementsStore';
import type { MilestonesStore } from '../../collab/stores/milestonesStore';
import { createLocalMilestonesStore } from '../../collab/stores/milestonesStore';
import type { Milestone } from '../../domain/timeline/milestones';
import {
  getAllEpicsWithInferredSchedule,
  getChildItemsForParent,
} from '../../domain/timeline/epicScheduling';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from '../../domain/timeline/teamTypes';
import type { SubDiagram } from '../../domain/canvas/types';
import type { DiagramPath } from '../../domain/canvas/subDiagramTree';
import type { PresenceInfo } from '../../collab/sync/session';
import type { PlanChartMode } from '../../app/planNavigation';
import {
  SHOW_EVERYTHING,
  focusBoardFilter,
  visibleProgramIncrements,
  visibleSprintIds,
  type BoardFilter,
} from '../../domain/timeline/boardFilter';
import { loadPlanBoardPrefs, savePlanBoardPrefs } from '../../domain/timeline/planBoardPrefs';
import {
  type BoardPeopleFilter,
  type BoardPeopleFilterKey,
  clearPeopleFilterKey,
  EVERYONE,
  isPeopleFilterActive,
  peopleFilteredItemIds,
  togglePeopleFilterValue,
} from '../../domain/timeline/boardPeopleFilter';
import { memberOptions } from '../../domain/requirements/requirementsFilterOptions';
import { UNASSIGNED_FILTER_VALUE } from '../../domain/requirements/requirementsFilter';
import { FilterMenu } from '../requirements/FilterMenu';
import { PlanningPokerModal } from './poker/PlanningPokerModal';
import { type PlanningPokerSource, usePlanningPoker } from './poker/usePlanningPoker';
import { ScrumView, type ScrumSource } from './scrum/ScrumView';
import { GitlabStatus } from './scrum/GitlabStatus';
import { useAskAbout } from './scrum/useMergeRequests';
import { useWorkspaceMergeRequests } from '../requirements/mergeRequestsContext';
import { boardMergeRequestItems } from '../../domain/timeline/boardMergeRequests';
import { sortByWorkPriority, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { isObjectiveType } from '../../domain/requirements/objectives';
import { RequirementDetailModal } from './RequirementDetailModal';
import { MilestoneDetailModal } from './MilestoneDetailModal';
import { AddMilestoneModal } from './AddMilestoneModal';
import { GanttChart } from './GanttChart';
import { RetroView } from './RetroView';
import { LATE_REASONS, type LateReason } from '../../domain/requirements/itemHistory';
import { lateAdditionSprint, latestSprintEntry } from '../../domain/timeline/retrospective';
import { Button } from '../../common/components/button/Button';
import { PresenceAvatarStack } from './PresenceAvatarStack';
import { MilestonesSection } from './MilestonesSection';
import { BacklogPanel } from './BacklogPanel';
import type { BoardCardActions } from './BoardCard';
import { WhatsNextDialog } from './WhatsNextDialog';
import { useTrackedServices } from '../security/securityContext';
import { BoardFilterBar } from './BoardFilterBar';
import { ProgramIncrementCard } from './ProgramIncrementCard';

interface TimelineViewProps {
  programIncrementsStore: ProgramIncrementsStore;
  requirementsStore: RequirementsStore;
  milestonesStore?: MilestonesStore;
  team?: TeamDocument;
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onNavigateToRequirement?: (itemId: string) => void;
  /** Other people currently on this same view, in a collaborative
   * session - already filtered by the caller to just those actually on
   * "timeline" (never includes peers on a different view). Empty
   * outside of a session. */
  peers?: PresenceInfo[];
  /** Reports which item this person currently has open, for presence
   * broadcasting - null when nothing's selected. */
  onFocusedItemChange?: (itemId: string | null) => void;
  /** Board or Gantt - chosen in the Plan tab's section links, which sit
   * above this view. Defaults to the board. */
  chartMode?: PlanChartMode;
  /** Keys the per-person board preferences (which sprints are showing,
   * whether the backlog is folded) - see planBoardPrefs.ts. */
  documentId?: string;
  /** What people said about the items (useItemComments). */
  comments?: ItemComments;
  /** Where the document's or workspace's planning poker session is held: the
   * workspace's store. Null anywhere else, and nothing is offered. */
  pokerSource?: PlanningPokerSource | null;
  /** The workspace's scrums. Null for a document's board, which has none. */
  scrumSource?: ScrumSource | null;
  /** A marker to open on. Read once. */
  initialMilestoneId?: string | null;
}

const NO_EPIC: readonly string[] = [];

export function TimelineView({
  programIncrementsStore,
  requirementsStore,
  milestonesStore,
  team,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  onNavigateToRequirement,
  peers = [],
  onFocusedItemChange,
  chartMode = 'board',
  documentId,
  comments,
  pokerSource = null,
  scrumSource = null,
  initialMilestoneId = null,
}: TimelineViewProps) {
  const workflow = useWorkflow();
  const mergeRequests = useWorkspaceMergeRequests() ?? undefined;
  // Estimating together (see poker/). Followed while the Plan tab is open,
  // so the toolbar can say when the team has started without this person.
  const poker = usePlanningPoker(pokerSource);
  const [isPokerOpen, setIsPokerOpen] = useState(false);
  const [isNextOpen, setIsNextOpen] = useState(false);
  const isScrumOpen = scrumSource?.isOpen ?? false;
  const fallbackMilestonesStore = useMemo(() => createLocalMilestonesStore([]), []);
  const activeMilestonesStore = milestonesStore ?? fallbackMilestonesStore;

  const programIncrements = useSyncExternalStore(
    programIncrementsStore.subscribe,
    programIncrementsStore.getSnapshot,
    programIncrementsStore.getSnapshot,
  );
  const requirements = useSyncExternalStore(
    requirementsStore.subscribe,
    requirementsStore.getSnapshot,
    requirementsStore.getSnapshot,
  );
  const milestones = useSyncExternalStore(
    activeMilestonesStore.subscribe,
    activeMilestonesStore.getSnapshot,
    activeMilestonesStore.getSnapshot,
  );

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string | null>(initialMilestoneId);
  const services = useTrackedServices();
  const canEdit = useCanEdit();
  const [isAddingMilestone, setIsAddingMilestone] = useState(false);
  const [addMilestoneDate, setAddMilestoneDate] = useState<string | undefined>(undefined);
  // Board preferences are this person's, per document, and never part of
  // the document itself (see planBoardPrefs.ts).
  const [prefsDocumentId, setPrefsDocumentId] = useState(documentId);
  const [boardFilter, setBoardFilterState] = useState<BoardFilter>(
    () => loadPlanBoardPrefs(documentId).filter ?? SHOW_EVERYTHING,
  );
  const [isBacklogCollapsed, setIsBacklogCollapsed] = useState(
    () => loadPlanBoardPrefs(documentId).backlogCollapsed ?? false,
  );
  const [sortByPriority, setSortByPriority] = useState(
    () => loadPlanBoardPrefs(documentId).sortByPriority ?? false,
  );
  const [peopleFilter, setPeopleFilterState] = useState<BoardPeopleFilter>(
    () => loadPlanBoardPrefs(documentId).people ?? EVERYONE,
  );
  const [focusMode, setFocusMode] = useState(
    () => loadPlanBoardPrefs(documentId).focusMode ?? false,
  );
  // Opening another document while this view is showing keeps it mounted,
  // so its preferences are swapped in here - during render, which React
  // handles by re-rendering before anything is painted, rather than in an
  // effect that would show one frame of the previous document's filter.
  if (prefsDocumentId !== documentId) {
    const prefs = loadPlanBoardPrefs(documentId);
    setPrefsDocumentId(documentId);
    setBoardFilterState(prefs.filter ?? SHOW_EVERYTHING);
    setIsBacklogCollapsed(prefs.backlogCollapsed ?? false);
    setSortByPriority(prefs.sortByPriority ?? false);
    setPeopleFilterState(prefs.people ?? EVERYONE);
    setFocusMode(prefs.focusMode ?? false);
  }
  // Focus mode: the board takes the whole window and shows one program
  // increment, each sprint scrolling its own cards. Only the board has it.
  const isFocused = focusMode && chartMode === 'board';
  const setFocus = useCallback(
    (next: boolean) => {
      setFocusMode(next);
      savePlanBoardPrefs(documentId, { focusMode: next });
    },
    [documentId],
  );
  const setPeopleFilter = (people: BoardPeopleFilter) => {
    setPeopleFilterState(people);
    savePlanBoardPrefs(documentId, { people });
  };
  const togglePerson = (key: BoardPeopleFilterKey) => (value: string) =>
    setPeopleFilter(togglePeopleFilterValue(peopleFilter, key, value));
  const clearPeople = (key: BoardPeopleFilterKey) => () =>
    setPeopleFilter(clearPeopleFilterKey(peopleFilter, key));
  const toggleSortByPriority = () => {
    const next = !sortByPriority;
    setSortByPriority(next);
    savePlanBoardPrefs(documentId, { sortByPriority: next });
  };
  const setBoardFilter = (filter: BoardFilter) => {
    setBoardFilterState(filter);
    savePlanBoardPrefs(documentId, { filter });
  };
  const toggleBacklogCollapsed = () => {
    const next = !isBacklogCollapsed;
    setIsBacklogCollapsed(next);
    savePlanBoardPrefs(documentId, { backlogCollapsed: next });
  };
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [filterEpicId, setFilterEpicId] = useState<string>('all');

  // Escape leaves focus mode - unless it is for something else: a field
  // being typed in, or a dialog or menu that is open and closes on it.
  const hasDialogOpen =
    selectedItemId !== null ||
    selectedMilestoneId !== null ||
    isAddingMilestone ||
    isPokerOpen ||
    isScrumOpen ||
    isNextOpen;
  useEffect(() => {
    if (!isFocused || hasDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (
        document.querySelector(
          // The workspace's view is a dialog too, and is what the board is in.
          '.modal-overlay, [role="dialog"]:not(.workspace-page), .filter-menu__dropdown, .sprint-quick-add__dropdown',
        )
      )
        return;
      setFocus(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocused, hasDialogOpen, setFocus]);

  useEffect(() => {
    if (!draggedItemId) return;
    const handleDragEnd = () => {
      setDraggedItemId(null);
    };
    window.addEventListener('dragend', handleDragEnd);
    window.addEventListener('drop', handleDragEnd);
    return () => {
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('drop', handleDragEnd);
    };
  }, [draggedItemId]);

  const epicsWithSchedule = useMemo(() => {
    return getAllEpicsWithInferredSchedule(requirements, programIncrements, milestones, workflow);
  }, [requirements, programIncrements, milestones, workflow]);

  const parentEpicByItemId = useMemo(() => {
    const map = new Map<string, RequirementItem>();
    const epics = requirements.items.filter(
      (i) => i.typeId === 'epic' || i.typeId.toLowerCase().includes('epic'),
    );
    const epicIds = new Set(epics.map((e) => e.id));
    for (const rel of requirements.relationships) {
      if (epicIds.has(rel.fromItemId) && rel.typeId === 'parent-of') {
        const epic = epics.find((e) => e.id === rel.fromItemId);
        if (epic) map.set(rel.toItemId, epic);
      }
    }
    return map;
  }, [requirements]);

  // "My work": only what is assigned to the person using this browser.
  // Offered when the editor knows which team member that is.
  const myMemberId = useMyTeamMemberId();
  const [onlyMine, setOnlyMine] = useState(false);
  const showOnlyMine = onlyMine && myMemberId !== null;
  // The cards the Assignee and Champion checklists leave showing, or null
  // for all of them (boardPeopleFilter.ts).
  const peopleItemIds = useMemo(
    () => peopleFilteredItemIds(peopleFilter, requirements, team),
    [peopleFilter, requirements, team],
  );
  // Every narrowing of the cards - epic, people, "My work" - as one set, or
  // null when nothing narrows them. An item has to pass all of them.
  const filteredChildItemIds = useMemo(() => {
    const inEpic =
      filterEpicId === 'all'
        ? null
        : new Set(getChildItemsForParent(filterEpicId, requirements).map((i) => i.id));
    if (!showOnlyMine && !peopleItemIds) return inEpic;
    return new Set(
      requirements.items
        .filter(
          (i) =>
            (!showOnlyMine || i.assigneeId === myMemberId) &&
            (!inEpic || inEpic.has(i.id)) &&
            (!peopleItemIds || peopleItemIds.has(i.id)),
        )
        .map((i) => i.id),
    );
  }, [filterEpicId, requirements, showOnlyMine, myMemberId, peopleItemIds]);

  // Rebroadcasts this peer's own selection so others' "someone else has
  // this item open" indicator (see ItemCard's peersHere prop) stays
  // current - selectedItemId is exactly "which item this person has
  // open" already, nothing extra to track for that purpose.
  useEffect(() => {
    onFocusedItemChange?.(selectedItemId);
  }, [selectedItemId, onFocusedItemChange]);

  const onAddPI = () => {
    programIncrementsStore.addPI();
  };

  const onUpdatePIName = (piId: string, name: string) => {
    programIncrementsStore.updatePIName(piId, name);
  };

  const onUpdatePIStart = (piId: string, startDate: string) => {
    programIncrementsStore.updatePIStart(piId, startDate);
  };

  // Deletes the whole PI and unassigns any requirement items that were in
  // any of its sprints - two separate store calls (program increments,
  // then requirements), but both happen synchronously within this one
  // handler, well under the undo history's debounce window, so they still
  // land as a single undo step rather than two.
  const onDeletePI = (piId: string) => {
    const pi = programIncrements.find((p) => p.id === piId);
    if (!pi) return;
    const sprintIds = pi.sprints.map((s) => s.id);
    programIncrementsStore.deletePI(piId);
    requirementsStore.unassignItemsFromSprints(sprintIds);
  };

  const onAddSprint = (piId: string) => {
    programIncrementsStore.addSprint(piId);
  };

  const onUpdateSprintName = (piId: string, sprintId: string, name: string) => {
    programIncrementsStore.updateSprintName(piId, sprintId, name);
  };

  const onUpdateSprintEnd = (piId: string, sprintId: string, newEndDate: string) => {
    programIncrementsStore.updateSprintEnd(piId, sprintId, newEndDate);
  };

  const onDeleteSprint = (piId: string, sprintId: string) => {
    programIncrementsStore.deleteSprint(piId, sprintId);
    requirementsStore.unassignItemsFromSprints([sprintId]);
  };

  const onMoveSprint = (piId: string, sprintId: string, direction: 'up' | 'down') => {
    programIncrementsStore.moveSprint(piId, sprintId, direction);
  };

  // Work added to a sprint that has already started: asked why, once, in a
  // bar that can be dismissed. The answer can also be given later (Retro).
  const [latePrompt, setLatePrompt] = useState<{
    itemId: string;
    sprintId: string;
    sprintName: string;
  } | null>(null);
  const moveToSprint = (itemId: string, patch: Partial<RequirementItem>) => {
    const before = requirementsStore.getSnapshot().items.find((i) => i.id === itemId);
    requirementsStore.updateItem(itemId, patch);
    if (!patch.sprintId || before?.sprintId === patch.sprintId) return;
    const sprint = lateAdditionSprint(programIncrements, patch.sprintId, Date.now());
    // Only when it did move: a change can be refused.
    const after = requirementsStore.getSnapshot().items.find((i) => i.id === itemId);
    if (sprint && after?.sprintId === patch.sprintId) {
      setLatePrompt({ itemId, sprintId: patch.sprintId, sprintName: sprint.name });
    }
  };
  const answerLatePrompt = (reason: LateReason) => {
    const asked = latePrompt;
    setLatePrompt(null);
    if (!asked) return;
    // The entry the reason goes on is there at once for a document's own
    // ticket, and a moment later for a workspace's, whose history the
    // store records.
    const attempt = (left: number) => {
      const item = requirementsStore.getSnapshot().items.find((i) => i.id === asked.itemId);
      if (!item || item.sprintId !== asked.sprintId) return;
      const entry = latestSprintEntry(item);
      if (entry) requirementsStore.setItemHistoryReason(asked.itemId, entry.id, reason);
      else if (left > 0) setTimeout(() => attempt(left - 1), 300);
    };
    attempt(15);
  };

  const onUpdateItem = (id: string, patch: Partial<RequirementItem>) => {
    moveToSprint(id, patch);
  };

  const dialogActions = useItemDialogActions(requirementsStore, setSelectedItemId);

  const onAddMilestone = (candidate: Omit<Milestone, 'id' | 'createdAt' | 'updatedAt'>) => {
    return activeMilestonesStore.addMilestone(candidate);
  };

  const onUpdateMilestone = (id: string, patch: Partial<Omit<Milestone, 'id'>>) => {
    activeMilestonesStore.updateMilestone(id, patch);
  };

  const onDeleteMilestone = (id: string) => {
    activeMilestonesStore.deleteMilestone(id);
  };

  const onMoveItemToSprint = (itemId: string, targetSprintId: string): string | null => {
    const targetRange = allSprintRangesById.get(targetSprintId);
    if (targetRange) {
      const conflict = checkScheduleConflict(
        itemId,
        targetSprintId,
        targetRange,
        requirements.items,
        requirements.relationships,
        requirements.relationshipTypes,
        requirements.itemTypes,
        sprintRangesByItemId,
      );
      if (conflict && conflict.severity === 'blocked') {
        return conflict.blockerRange
          ? `Can't schedule here - blocked by ${conflict.blocker.id}, which isn't finished until ${conflict.blockerRange.endDate}.`
          : `Can't schedule here - blocked by ${conflict.blocker.id}, which isn't scheduled yet.`;
      }
    }
    moveToSprint(itemId, { sprintId: targetSprintId });
    return null;
  };

  // Grouped once for both count badges and the visual board
  // columns - a single pass over requirements.items builds a lookup all
  // sprint rows and board columns share.
  const priorityLevels = workPrioritiesOf(team?.settings);
  const itemsBySprintId = useMemo(() => {
    const bySprint = new Map<string, RequirementItem[]>();
    for (const item of requirements.items) {
      if (!item.sprintId) continue;
      if (!isItemWorkable(requirements, item)) continue;
      const list = bySprint.get(item.sprintId);
      if (list) {
        list.push(item);
      } else {
        bySprint.set(item.sprintId, [item]);
      }
    }
    // Most urgent first within each sprint, when asked for. Stable, so cards
    // at the same priority keep the document's order.
    if (sortByPriority) {
      for (const [sprintId, list] of bySprint) {
        bySprint.set(sprintId, sortByWorkPriority(list, priorityLevels));
      }
    }
    return bySprint;
  }, [requirements, sortByPriority, priorityLevels]);

  // GitLab is asked about the work under way when the board opens.
  const isBoard = chartMode === 'board';
  const askedAbout = useMemo(
    () =>
      isBoard ? boardMergeRequestItems(requirements, programIncrements, workflow, todayISO()) : [],
    [isBoard, requirements, programIncrements, workflow],
  );
  useAskAbout(mergeRequests, askedAbout);

  // An objective is added to a PI from that PI's card, and opened so its
  // title and business value can be filled in straight away.
  const canAddObjective = requirements.itemTypes.some(isObjectiveType);
  const onAddObjective = (piId: string) => {
    const id = addObjective(requirementsStore, piId);
    if (id) setSelectedItemId(id);
  };

  const selectedItem = selectedItemId
    ? requirements.items.find((it) => it.id === selectedItemId)
    : null;

  // Items with no sprintId at all were previously invisible anywhere on
  // this board - there was no way to see them or drag them into a sprint
  // without leaving for the Requirements view first. Surfacing them here
  // as a dedicated, always-a-valid-drop-target section closes that gap.
  // So is an item whose sprint is no longer in the schedule: in a workspace
  // the sprints are shared, and one can be deleted from another document.
  const backlogItems = useMemo(() => {
    const known = new Set(programIncrements.flatMap((pi) => pi.sprints.map((s) => s.id)));
    const unscheduled = requirements.items.filter(
      (item) => (!item.sprintId || !known.has(item.sprintId)) && isItemWorkable(requirements, item),
    );
    return sortByPriority ? sortByWorkPriority(unscheduled, priorityLevels) : unscheduled;
  }, [requirements, programIncrements, sortByPriority, priorityLevels]);

  // Every sprint's date range, across ALL program increments - needed
  // here (unlike within a single PICard, which only knows its own PI's
  // sprints) because a blocker and the item it blocks can sit in sprints
  // that belong to entirely different PIs.
  const { allSprintRangesById, sprintRangesByItemId, conflictSeverityByItemId } = useMemo(() => {
    const allRanges = new Map<string, { startDate: string; endDate: string }>();
    for (const pi of programIncrements) {
      for (const range of computeSprintDateRanges(pi)) {
        allRanges.set(range.sprintId, { startDate: range.startDate, endDate: range.endDate });
      }
    }
    // Each currently-scheduled workable item's own sprint range - the
    // same shape the Gantt view's conflict detector expects, built once
    // here so both the passive "is this card currently in conflict"
    // check and the "would assigning it here create one" pre-check share
    // one source.
    const byItemId = new Map<string, { startDate: string; endDate: string }>();
    for (const item of requirements.items) {
      if (!item.sprintId || !isItemWorkable(requirements, item)) continue;
      const range = allRanges.get(item.sprintId);
      if (range) byItemId.set(item.id, range);
    }
    // Items already on the board whose blocker won't finish in time -
    // same detector the Gantt view uses, applied here so the board can
    // flag these directly on their cards rather than only being visible
    // in a separate view.
    const conflicts = findScheduleConflicts(
      requirements.items,
      requirements.relationships,
      requirements.relationshipTypes,
      requirements.itemTypes,
      byItemId,
    );
    // An item can have more than one conflict at once (e.g. one blocker
    // in the same sprint - a risk - and another entirely unscheduled - a
    // hard block). The card should reflect the MOST severe one, so a
    // "blocked" is never masked by a milder "risk" that happens to
    // appear later in the conflicts list. Keeps the specific blocker too
    // (not just the severity), so the card can name it directly rather
    // than just flagging "something's wrong".
    const severityById = new Map<
      string,
      { severity: ScheduleConflictSeverity; blocker: RequirementItem }
    >();
    for (const c of conflicts) {
      const existing = severityById.get(c.item.id);
      if (!existing || existing.severity !== 'blocked') {
        severityById.set(c.item.id, { severity: c.severity, blocker: c.blocker });
      }
    }
    return {
      allSprintRangesById: allRanges,
      sprintRangesByItemId: byItemId,
      conflictSeverityByItemId: severityById,
    };
  }, [programIncrements, requirements]);
  // What the cards call. They are memoized, so it stays the same while what
  // it does is renewed with every render.
  const latest = useRef({ onUpdateItem, onMoveItemToSprint });
  useEffect(() => {
    latest.current = { onUpdateItem, onMoveItemToSprint };
  });
  const moveToSprintFromCard = useCallback(
    (itemId: string, sprintId: string) => latest.current.onMoveItemToSprint(itemId, sprintId),
    [],
  );
  const updateFromCard = useCallback(
    (itemId: string, patch: Partial<RequirementItem>) => latest.current.onUpdateItem(itemId, patch),
    [],
  );
  const cardActions = useMemo<BoardCardActions>(
    () => ({
      onSelect: setSelectedItemId,
      onDragStart: setDraggedItemId,
      onDragEnd: () => setDraggedItemId(null),
      onUpdate: updateFromCard,
    }),
    [updateFromCard],
  );
  const onUnassignItem = (itemId: string) => onUpdateItem(itemId, { sprintId: undefined });

  const blockingItemIds = useMemo(() => {
    if (!draggedItemId) return new Set<string>();
    return findBlockingItemIds(
      draggedItemId,
      requirements.relationships,
      requirements.relationshipTypes,
      requirements.itemTypes,
      requirements.items,
    );
  }, [
    draggedItemId,
    requirements.relationships,
    requirements.relationshipTypes,
    requirements.itemTypes,
    requirements.items,
  ]);

  const selectedMilestone = selectedMilestoneId
    ? milestones.find((m) => m.id === selectedMilestoneId)
    : null;

  // What the board draws: in focus mode, always exactly one program increment.
  const shownFilter = isFocused
    ? focusBoardFilter(programIncrements, boardFilter, todayISO())
    : boardFilter;

  // Ahead of the filters, so that on a narrow window it is never the one
  // control that wraps onto a line of its own.
  const focusButton = chartMode === 'board' && (
    <button
      type="button"
      className={`timeline-view__focus${isFocused ? ' is-active' : ''}`}
      aria-pressed={isFocused}
      onClick={() => setFocus(!isFocused)}
      title={
        isFocused
          ? 'Back to the full planning view (Esc)'
          : 'Give the whole window to one program increment and its tickets'
      }
    >
      {isFocused ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      {isFocused ? 'Exit focus' : 'Focus'}
    </button>
  );

  return (
    <div className={`timeline-view${isFocused ? ' timeline-view--focus' : ''}`}>
      <div className="timeline-view__toolbar" hidden={chartMode === 'retro'}>
        {!isFocused && canEdit && (
          <>
            <button type="button" className="timeline-view__add-pi" onClick={onAddPI}>
              <Plus size={13} />
              Program Increment
            </button>
            <button
              type="button"
              className="timeline-view__add-milestone"
              onClick={() => {
                setAddMilestoneDate(undefined);
                setIsAddingMilestone(true);
              }}
              title="Create a new Marker"
            >
              <Diamond size={13} />
              Marker
            </button>
          </>
        )}
        {focusButton}
        {chartMode === 'board' && (
          <BoardFilterBar
            programIncrements={programIncrements}
            filter={shownFilter}
            onChange={setBoardFilter}
            requireOne={isFocused}
          />
        )}

        {epicsWithSchedule.length > 0 && (
          <div className="timeline-view__epic-filter">
            <FilterMenu
              single
              label="Epic"
              anyText="All"
              options={epicsWithSchedule.map(({ epic, schedule }) => ({
                value: epic.id,
                label: `${epic.id}: ${epic.title || 'Untitled'}`,
                detail: `${schedule.scheduledChildrenCount}/${schedule.totalChildrenCount} scheduled`,
              }))}
              selected={filterEpicId === 'all' ? NO_EPIC : [filterEpicId]}
              onToggle={(epicId) => setFilterEpicId(epicId === filterEpicId ? 'all' : epicId)}
              onClear={() => setFilterEpicId('all')}
            />
          </div>
        )}

        {((team?.members.length ?? 0) > 0 || services.length > 0) && (
          <div className="timeline-view__people-filter" role="group" aria-label="Filter by person">
            <FilterMenu
              label="Assignee"
              options={[
                { value: UNASSIGNED_FILTER_VALUE, label: 'Unassigned' },
                ...memberOptions(team),
              ]}
              selected={peopleFilter.assigneeIds}
              onToggle={togglePerson('assigneeIds')}
              onClear={clearPeople('assigneeIds')}
            />
            <FilterMenu
              label="Champion"
              options={memberOptions(team)}
              selected={peopleFilter.championIds}
              onToggle={togglePerson('championIds')}
              onClear={clearPeople('championIds')}
              emptyText="Nobody on the team yet."
            />
            {services.length > 0 && (
              <FilterMenu
                label="Service"
                options={services}
                selected={peopleFilter.serviceIds ?? []}
                onToggle={togglePerson('serviceIds')}
                onClear={clearPeople('serviceIds')}
              />
            )}
            {isPeopleFilterActive(peopleFilter) && (
              <button
                type="button"
                className="requirements-filter-bar__clear"
                onClick={() => setPeopleFilter(EVERYONE)}
                title="Show everyone's cards again. Capacity always counts the whole sprint."
              >
                <FilterX size={12} /> Clear
              </button>
            )}
          </div>
        )}

        {chartMode === 'board' && (
          <button
            type="button"
            className={`timeline-view__sort-priority${sortByPriority ? ' is-active' : ''}`}
            aria-pressed={sortByPriority}
            onClick={toggleSortByPriority}
            title={
              sortByPriority
                ? 'Cards are in priority order, most urgent first'
                : 'Put the cards in the backlog and in each sprint in priority order'
            }
          >
            <Flag size={12} />
            Sort by priority
          </button>
        )}

        {myMemberId !== null && (
          <button
            type="button"
            className={`timeline-view__my-work${showOnlyMine ? ' is-active' : ''}`}
            aria-pressed={showOnlyMine}
            onClick={() => setOnlyMine((value) => !value)}
            title={
              showOnlyMine
                ? 'Showing only items assigned to you'
                : 'Show only items assigned to you'
            }
          >
            <User size={12} />
            My work
          </button>
        )}

        <MeetingsMenu
          onWhatsNext={programIncrements.length > 0 ? () => setIsNextOpen(true) : undefined}
          poker={poker}
          onPoker={() => setIsPokerOpen(true)}
          onScrum={
            scrumSource && chartMode === 'board' ? () => scrumSource.onOpenChange(true) : undefined
          }
        />

        {isBoard && mergeRequests?.connected && (askedAbout.length > 0 || scrumSource) && (
          <GitlabStatus mergeRequests={mergeRequests} items={askedAbout} />
        )}

        <PresenceAvatarStack peers={peers} requirements={requirements} />
      </div>

      {latePrompt && (
        <div className="late-prompt" role="status">
          <span className="late-prompt__text">
            <strong>{latePrompt.itemId}</strong> was added to {latePrompt.sprintName} after it
            started. Why?
          </span>
          {LATE_REASONS.map((reason) => (
            <Button
              key={reason.id}
              variant="secondary"
              size="sm"
              title={reason.description}
              onClick={() => answerLatePrompt(reason.id)}
            >
              {reason.label}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            title="Leave it for now. The reason can be given later on the Retro."
            onClick={() => setLatePrompt(null)}
          >
            Skip
          </Button>
        </div>
      )}

      {chartMode === 'retro' ? (
        <RetroView
          programIncrements={programIncrements}
          requirements={requirements}
          team={team}
          onSelectItem={(id) => setSelectedItemId(id)}
          onSetReason={canEdit ? requirementsStore.setItemHistoryReason : undefined}
        />
      ) : chartMode === 'gantt' ? (
        <GanttChart
          key={documentId}
          documentId={documentId}
          programIncrements={programIncrements}
          requirements={requirements}
          milestones={milestones}
          team={team}
          filterEpicId={filterEpicId}
          filteredChildItemIds={filteredChildItemIds}
          onSelectItem={(id) => setSelectedItemId(id)}
          onSelectMilestone={(id) => setSelectedMilestoneId(id)}
          onNavigateToRequirement={onNavigateToRequirement}
        />
      ) : (
        <div className="timeline-view__board">
          <BacklogPanel
            items={backlogItems}
            requirements={requirements}
            team={team}
            programIncrements={programIncrements}
            onAssignItem={moveToSprintFromCard}
            draggedItemId={draggedItemId}
            blockingItemIds={blockingItemIds}
            parentEpicByItemId={parentEpicByItemId}
            filteredChildItemIds={filteredChildItemIds}
            cardActions={cardActions}
            onDropItem={onUnassignItem}
            isCollapsed={isBacklogCollapsed}
            onToggleCollapsed={toggleBacklogCollapsed}
          />
          <div className="timeline-view__content">
            {/* Scheduled Releases & Milestones Overview Section (FR-003, AC-002, AC-009) */}
            <MilestonesSection
              milestones={milestones}
              onSelectMilestone={(id) => setSelectedMilestoneId(id)}
              onAddMilestone={
                canEdit
                  ? () => {
                      setAddMilestoneDate(undefined);
                      setIsAddingMilestone(true);
                    }
                  : undefined
              }
              isSingleLine={isFocused}
            />

            {programIncrements.length === 0 ? (
              <p className="timeline-view__empty">
                No program increments yet
                {canEdit ? ' - add one above to start defining sprints.' : '.'}
              </p>
            ) : (
              visibleProgramIncrements(programIncrements, shownFilter).map((pi) => (
                <ProgramIncrementCard
                  key={pi.id}
                  pi={pi}
                  isFocused={isFocused}
                  visibleSprintIds={visibleSprintIds(pi, shownFilter)}
                  requirements={requirements}
                  milestones={milestones}
                  team={team}
                  itemsBySprintId={itemsBySprintId}
                  backlogItems={backlogItems}
                  conflictSeverityByItemId={conflictSeverityByItemId}
                  draggedItemId={draggedItemId}
                  blockingItemIds={blockingItemIds}
                  sprintRangesByItemId={sprintRangesByItemId}
                  parentEpicByItemId={parentEpicByItemId}
                  filteredChildItemIds={filteredChildItemIds}
                  cardActions={cardActions}
                  onSelectMilestone={(id) => setSelectedMilestoneId(id)}
                  onDropItem={onMoveItemToSprint}
                  onUpdateName={(name) => onUpdatePIName(pi.id, name)}
                  onUpdateStart={(startDate) => onUpdatePIStart(pi.id, startDate)}
                  onUpdateDetails={(patch) => programIncrementsStore.updatePIDetails(pi.id, patch)}
                  onDelete={() => onDeletePI(pi.id)}
                  onAddSprint={() => onAddSprint(pi.id)}
                  onAddObjective={
                    canEdit && canAddObjective ? () => onAddObjective(pi.id) : undefined
                  }
                  onUpdateSprintName={(sprintId, name) => onUpdateSprintName(pi.id, sprintId, name)}
                  onUpdateSprintEnd={(sprintId, endDate) =>
                    onUpdateSprintEnd(pi.id, sprintId, endDate)
                  }
                  onUpdateSprintDetails={(sprintId, patch) =>
                    programIncrementsStore.updateSprintDetails(pi.id, sprintId, patch)
                  }
                  onDeleteSprint={(sprintId) => onDeleteSprint(pi.id, sprintId)}
                  onMoveSprint={(sprintId, direction) => onMoveSprint(pi.id, sprintId, direction)}
                  programIncrementsStore={programIncrementsStore}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* Before the item dialog, which can be opened from it and goes on top. */}
      {isNextOpen && (
        <WhatsNextDialog
          requirements={requirements}
          programIncrements={programIncrements}
          team={team}
          onUpdateItem={onUpdateItem}
          onAssignItem={onMoveItemToSprint}
          onOpenItem={(itemId) => setSelectedItemId(itemId)}
          onClose={() => setIsNextOpen(false)}
        />
      )}
      {poker && isPokerOpen && (
        <PlanningPokerModal
          poker={poker}
          requirements={requirements}
          programIncrements={programIncrements}
          team={team}
          onSetPoints={(itemId, points) => onUpdateItem(itemId, { points })}
          onOpenItem={(itemId) => setSelectedItemId(itemId)}
          onClose={() => setIsPokerOpen(false)}
        />
      )}

      {scrumSource && isScrumOpen && (
        <ScrumView
          source={scrumSource}
          mergeRequests={mergeRequests}
          requirements={requirements}
          programIncrements={programIncrements}
          team={team ?? EMPTY_TEAM_DOCUMENT}
          documentId={documentId}
          isCovered={Boolean(selectedItem ?? selectedMilestone)}
          openItemId={selectedItem?.id ?? null}
          onOpenItem={setSelectedItemId}
          onExit={() => scrumSource.onOpenChange(false)}
        />
      )}

      {selectedItem && (
        <RequirementDetailModal
          item={selectedItem}
          doc={requirements}
          programIncrements={programIncrements}
          milestones={milestones}
          team={team}
          diagramRoot={diagramRoot}
          onNavigateToNode={onNavigateToNode}
          onCreateLinkedNode={onCreateLinkedNode}
          onClose={() => setSelectedItemId(null)}
          onUpdateItem={onUpdateItem}
          comments={comments}
          onNavigateToRequirement={onNavigateToRequirement}
          onSelectMilestone={(id) => setSelectedMilestoneId(id)}
          {...dialogActions}
        />
      )}

      {selectedMilestone && (
        <MilestoneDetailModal
          milestone={selectedMilestone}
          doc={requirements}
          programIncrements={programIncrements}
          onClose={() => setSelectedMilestoneId(null)}
          onUpdateMilestone={onUpdateMilestone}
          onDeleteMilestone={onDeleteMilestone}
          onNavigateToRequirement={onNavigateToRequirement}
          onSelectItem={(id) => setSelectedItemId(id)}
          onUpdateItems={(updates) => requirementsStore.updateItems(updates)}
        />
      )}

      {isAddingMilestone && (
        <AddMilestoneModal
          initialDate={addMilestoneDate}
          doc={requirements}
          onClose={() => {
            setIsAddingMilestone(false);
            setAddMilestoneDate(undefined);
          }}
          onCreateMilestone={onAddMilestone}
          onMilestoneCreated={(id) => setSelectedMilestoneId(id)}
        />
      )}
    </div>
  );
}
