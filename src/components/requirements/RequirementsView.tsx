import { WorkspaceItemsModal } from './WorkspaceItemsModal';
import { useWorkspaceTickets } from './workspaceTicketsContext';
import { isClosed, isOpen, resolveStatus } from '../../domain/requirements/workflow';
import { nextSort, type RequirementsSortBy, type Sort } from '../../domain/requirements/itemSort';
import { mergeRequestNeed } from '../../domain/timeline/boardMergeRequests';
import { useMyTeamMemberId } from '../team/myTeamMember';
import { useWorkspaceMergeRequests } from './mergeRequestsContext';
import { useWorkflow } from './workflowContext';
import { useCanEdit } from './canEditContext';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  Columns2,
  Filter,
  Globe,
  ListChecks,
  Rows3,
  Search,
  Table2,
  Settings2,
  User,
  Waypoints,
  X,
} from 'lucide-react';
import { RequirementCard } from './RequirementCard';
import { AskAboutCards } from './AskAboutCards';
import { isTheWorkspaces, isWorkspaceView, useItemPlace } from './itemPlaceContext';
import { ManageTypesModal } from './ManageTypesModal';
import { ManageRelationshipTypesModal } from './ManageRelationshipTypesModal';
import { AddItemDropdown } from './AddItemDropdown';
import { RequirementsFilterBar } from './RequirementsFilterBar';
import { BulkEditBar } from './BulkEditBar';
import type { BulkItemUpdate } from '../../domain/requirements/requirementsBulkEdit';
import { collectTags } from '../../domain/requirements/requirementTags';
import {
  activeFilterCount,
  clearFilterKey,
  type RequirementGap,
  type RequirementsFilter,
  toggleFilterValue,
} from '../../domain/requirements/requirementsFilter';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import type { Milestone } from '../../domain/timeline/milestones';
import type { SubDiagram } from '../../domain/canvas/types';
import type { DiagramPath, LinkedNodeRef } from '../../domain/canvas/subDiagramTree';
import type { RequirementsStore } from '../../collab/stores/requirementsStore';
import type { PresenceInfo } from '../../collab/sync/session';
import {
  countDescendants,
  type EpicTreeNode,
  isEpicItem,
} from '../../domain/requirements/requirementsHierarchy';
import {
  loadRequirementsViewPrefs,
  type RequirementsGroupBy,
  type RequirementsLayout,
  saveRequirementsViewPrefs,
} from '../../domain/requirements/requirementsViewPrefs';
import { type WorkPriorityLevel, workPrioritiesOf } from '../../domain/requirements/workPriority';
import { commentCount } from '../../domain/requirements/comments';
import type { ItemComments } from './comments/useItemComments';
import { RequirementsOutline } from './RequirementsOutline';
import { NO_EPIC_KEY, useRequirementGroups } from './useRequirementGroups';
import { RequirementsCoverageBar } from './RequirementsCoverageBar';
import { type ItemViewContext, RequirementItemView } from './RequirementItemView';
import { ChildQuickAdd } from './ChildQuickAdd';
import { MenuPicker, type MenuOption } from './MenuPicker';
import {
  RequirementsTable,
  type RequirementsTableRow,
  type RequirementsTableSection,
} from './RequirementsTable';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import {
  computeCoverage,
  type RequirementsCoverage,
} from '../../domain/requirements/requirementsCoverage';
import { useRequirementStoreActions } from './useRequirementStoreActions';

interface RequirementsViewProps {
  requirementsStore: RequirementsStore;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  /** Offered as a requirement's target. Left out, no targets are offered. */
  milestones?: readonly Milestone[];
  /** The full diagram tree, for finding which nodes (anywhere, at any
   * nesting depth) link back to a given requirement item - see
   * findLinkedNodes. Optional purely for prop-drilling convenience at
   * call sites that don't have it handy; every real caller passes it. */
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  /** Set by App.tsx when the user clicks a linked requirement pill from
   * the Inspector (while viewing the diagram) - scrolls to and briefly
   * highlights that item once this view mounts/updates, then reports
   * back via onFocusHandled so App.tsx can clear it (avoiding
   * re-triggering the same scroll on an unrelated re-render). */
  focusItemId?: string | null;
  onFocusHandled?: () => void;
  /** Other people currently on this same view, in a collaborative
   * session - already filtered by the caller to just those actually on
   * "requirements" (never includes peers on a different view). Empty
   * outside of a session. */
  peers?: PresenceInfo[];
  /** Reports which item this person currently has open for editing, for
   * presence broadcasting - null when nothing's being edited. */
  onFocusedItemChange?: (itemId: string | null) => void;
  initialSearch?: string;
  /** Keys this person's locally-stored view preferences (grouping mode)
   * to the open document. Optional: without it, one shared "default"
   * entry is used. */
  documentId?: string;
  /** Overrides the stored grouping preference - for tests and for callers
   * that want to open the view in a specific mode. */
  initialGroupBy?: RequirementsGroupBy;
  /** Same, for the list/split layout. */
  initialLayout?: RequirementsLayout;
  /** What people said about the items (useItemComments). Left out, items
   * have no comments. */
  comments?: ItemComments;
  /** Looks for what was typed in the search box beyond this view. Left out,
   * that is not offered. */
  onSearchEverywhere?: (query: string) => void;
}

const HIGHLIGHT_DURATION_MS = 2000;

/**
 * A single shared reference for "no linked nodes" - `linkedNodesByItemId.get(id) ?? []`
 * would otherwise allocate a brand new array on every single render for
 * every item with no links, which defeats RequirementCard's React.memo
 * comparison (a new array is never === the previous one, even though the
 * actual content - nothing - never changes).
 */
const EMPTY_LINKED_NODES: LinkedNodeRef[] = [];
/**
 * Same reasoning as EMPTY_LINKED_NODES above: a fresh [] every render
 * for every item with no one else looking at it would defeat
 * RequirementCard's own React.memo comparison just as surely.
 */
const EMPTY_PEERS: PresenceInfo[] = [];
const NO_GAPS: readonly RequirementGap[] = [];
const NO_IDS: ReadonlySet<string> = new Set();
const ALL_DONE = 'Every ticket is done. Turn on Show done to see them.';

const EPIC_SECTION_KEY = '__epics__';

/** The headings of the table say the same and more: see RequirementsTable. */
const SORT_BY_OPTIONS: (MenuOption & { id: RequirementsSortBy })[] = [
  { id: 'manual', label: 'Default', description: 'The order items were added in' },
  { id: 'priority', label: 'Priority', description: 'Most urgent work first within each group' },
  { id: 'status', label: 'Status', description: 'Least far along first' },
  { id: 'sprint', label: 'Sprint', description: 'Earliest first' },
  { id: 'assignee', label: 'Assignee', description: 'By name' },
  { id: 'points', label: 'Points', description: 'Smallest first' },
  {
    id: 'merge-requests',
    label: 'Merge requests',
    description: 'The ones that are blocked first',
  },
  { id: 'title', label: 'Title', description: 'A to Z' },
  { id: 'id', label: 'ID' },
];

const GROUP_BY_OPTIONS: MenuOption[] = [
  { id: 'type', label: 'Type', description: 'Requirements, goals, tickets and so on' },
  { id: 'category', label: 'Category', description: 'By assigned category' },
  { id: 'epic', label: 'Epic', description: 'Each epic with its children beneath it' },
  { id: 'status', label: 'Status', description: 'Work by how far along it is' },
  { id: 'sprint', label: 'Sprint', description: 'Work by sprint, and the backlog' },
  { id: 'assignee', label: 'Assignee', description: 'Work by who has it' },
];

/** The gaps offered as one-click filters beside the coverage line, each
 * with how many items have it. */
const GAP_CHIPS: {
  gap: RequirementGap;
  label: string;
  title: string;
  count: (coverage: RequirementsCoverage, unresolvedComments: number) => number;
}[] = [
  {
    gap: 'unresolved-comments',
    label: 'Unresolved comments',
    title: 'Items with a comment thread that needs resolution, or open feedback from a demo',
    count: (_coverage, unresolvedComments) => unresolvedComments,
  },
  {
    gap: 'not-on-diagram',
    label: 'Not on diagram',
    title: 'Requirements, goals and other descriptive items no component is linked to',
    count: (c) => c.descriptive - c.onDiagram,
  },
  {
    gap: 'not-verified',
    label: 'Not verified',
    title: 'Requirements and constraints not marked verified',
    count: (c) => c.verifiable - c.verified,
  },
  {
    gap: 'no-acceptance-criteria',
    label: 'No acceptance criteria',
    title: 'Requirements and constraints with no task-list line saying what must hold',
    count: (c) => c.verifiable - c.withCriteria,
  },
  {
    gap: 'no-description',
    label: 'No description',
    title: 'Items with nothing written in them, other than finished work',
    count: (c) => c.undescribed,
  },
];
const DETAIL_KEY = '__detail__';
const MAX_NAV_HISTORY = 20;
/** The verb an epic's Add relationship picker opens on when nothing has
 * been used from an epic yet - decomposing an epic is the common case. */
const EPIC_DEFAULT_VERB_KEY = 'parent-of::forward';

/**
 * Where "Back" returns to after following a link between items: in the
 * list, the scroll position the jump started from; in the split view, the
 * item that was open. `label` is the item the jump was made from.
 */
type NavHistoryEntry =
  | { kind: 'scroll'; scrollTop: number; label: string }
  | { kind: 'select'; itemId: string; label: string };

function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type GroupBy = RequirementsGroupBy;

/**
 * Finds the card for `itemId` on screen. An item can be shown more than
 * once when grouping by epic (a ticket under two epics), so this prefers
 * the copy in `preferSectionKey` - the section the navigation came from -
 * and otherwise takes the first copy in document order.
 */
function findCardElement(itemId: string, preferSectionKey?: string): HTMLElement | null {
  const escaped =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(itemId)
      : itemId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const copies = Array.from(
    document.querySelectorAll<HTMLElement>(`[data-requirement-id="${escaped}"]`),
  );
  if (copies.length === 0) return null;
  if (preferSectionKey) {
    const inSection = copies.find((el) => el.dataset.sectionKey === preferSectionKey);
    if (inSection) return inSection;
  }
  return copies[0];
}

export function RequirementsView({
  requirementsStore,
  programIncrements,
  team,
  milestones,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  focusItemId,
  onFocusHandled,
  peers = [],
  onFocusedItemChange,
  initialSearch = '',
  documentId,
  initialGroupBy,
  initialLayout,
  comments,
  onSearchEverywhere,
}: RequirementsViewProps) {
  const workflow = useWorkflow();
  const doc = useSyncExternalStore(
    requirementsStore.subscribe,
    requirementsStore.getSnapshot,
    requirementsStore.getSnapshot,
  );
  const [search, setSearch] = useState(initialSearch);
  const [activeMatchItemId, setActiveMatchItemId] = useState<string | null>(null);
  // Per-person view preferences - see requirementsViewPrefs.ts. Read once;
  // written back by the effect further down whenever any of them change.
  const [initialPrefs] = useState(() => loadRequirementsViewPrefs(documentId));
  const [groupBy, setGroupByState] = useState<GroupBy>(
    () => initialGroupBy ?? initialPrefs.groupBy ?? 'type',
  );
  const [sort, setSort] = useState<Sort>(() => ({
    by: initialPrefs.sortBy ?? 'manual',
    isDescending: initialPrefs.sortDescending ?? false,
  }));
  const onSort = useCallback((by: RequirementsSortBy) => setSort((now) => nextSort(now, by)), []);
  const [layout, setLayoutState] = useState<RequirementsLayout>(
    () => initialLayout ?? initialPrefs.layout ?? 'table',
  );
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialPrefs.collapsedIds),
  );
  const [foldedIds, setFoldedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialPrefs.foldedIds),
  );
  const [collapsedSectionKeys, setCollapsedSectionKeys] = useState<ReadonlySet<string>>(
    () => new Set(initialPrefs.collapsedSectionKeys),
  );
  const [lastVerbByTypeId, setLastVerbByTypeId] = useState<Record<string, string>>(
    () => initialPrefs.lastVerbByTypeId ?? {},
  );
  const [chosenFilter, setFilter] = useState<RequirementsFilter>(() => initialPrefs.filter ?? {});
  // The filter row stays out of the way until it's wanted, but is always
  // shown while a filter is narrowing the list - so a filtered view never
  // looks like a complete one.
  const [isFilterBarOpen, setIsFilterBarOpen] = useState(false);
  // Selecting items for a bulk edit. Only the selected items that are
  // currently shown count (see bulkSelectedItems), so what a bulk change
  // touches is always exactly what's checked on screen.
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [navHistory, setNavHistory] = useState<NavHistoryEntry[]>([]);
  // Back positions only make sense within the arrangement they were taken
  // in, so switching grouping or layout starts a fresh history.
  const setGroupBy = (next: GroupBy) => {
    setGroupByState(next);
    setNavHistory([]);
  };
  const setLayout = (next: RequirementsLayout) => {
    setLayoutState(next);
    setNavHistory([]);
  };
  /** Rows open in the table, by item id. Not kept between visits: the
   * table is for scanning, and reopening it with a dozen cards unfolded
   * would defeat that. */
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const onToggleExpanded = useCallback((itemId: string) => {
    setExpandedIds((prev) => toggled(prev, itemId));
  }, []);
  /** The item open in the split view's detail pane. */
  const [splitSelectedId, setSplitSelectedId] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** Which card copy is selected (see RequirementCard's cardKey) - drives
   * where the child quick-add row appears. Local UI state only. */
  const [selectedCardKey, setSelectedCardKey] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [isManagingTypes, setIsManagingTypes] = useState(false);
  const workspaceTickets = useWorkspaceTickets();
  const place = useItemPlace();
  const isTickets = isWorkspaceView(place);
  const myMemberId = useMyTeamMemberId();
  const mergeRequests = useWorkspaceMergeRequests();
  const hasMergeRequests = mergeRequests?.connected ?? false;
  // One kept from when there was a GitLab to ask is no longer offered, and
  // so must not hide anything.
  const filter = useMemo(
    () => (hasMergeRequests ? chosenFilter : clearFilterKey(chosenFilter, 'mergeRequests')),
    [chosenFilter, hasMergeRequests],
  );
  const filtersByMergeRequests = (filter.mergeRequests?.length ?? 0) > 0;
  // Only where it decides what is shown: what GitLab says changes often.
  const answers =
    hasMergeRequests && (filtersByMergeRequests || sort.by === 'merge-requests')
      ? mergeRequests?.answers
      : undefined;
  const mergeRequestNeedOf = useMemo(
    () =>
      answers &&
      ((item: RequirementItem) =>
        isTheWorkspaces(item, place) && isItemWorkable(doc, item) && isOpen(workflow, item)
          ? mergeRequestNeed(item, answers)
          : null),
    [answers, place, doc, workflow],
  );
  const canEdit = useCanEdit();
  const noun = isTickets ? 'tickets' : 'requirements';
  const emptyText = `No ${noun} yet${canEdit ? ' - add one above to get started' : ''}.`;
  // Finished tickets are left out until asked for. Looking for something in
  // particular looks through them too, and one that was closed here or is
  // open on screen stays, rather than vanish from under its reader.
  const [showDone, setShowDone] = useState(() => initialPrefs.showDone ?? false);
  const [keptIds, setKeptIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const keepShown = useCallback((ids: readonly string[]) => {
    if (ids.length > 0) setKeptIds((prev) => new Set([...prev, ...ids]));
  }, []);
  const doneIds = useMemo(
    () =>
      isTickets
        ? new Set(
            doc.items
              .filter((item) => isItemWorkable(doc, item) && isClosed(workflow, item))
              .map((item) => item.id),
          )
        : NO_IDS,
    [isTickets, doc, workflow],
  );
  const looksThroughDone =
    Boolean(search.trim()) ||
    (filter.gaps ?? NO_GAPS).includes('unresolved-comments') ||
    (filter.statuses ?? []).some((status) => isClosed(workflow, { status }));
  const hiddenIds = useMemo(
    () =>
      showDone || looksThroughDone || doneIds.size === 0
        ? NO_IDS
        : new Set(
            [...doneIds].filter(
              (id) => !keptIds.has(id) && !expandedIds.has(id) && id !== splitSelectedId,
            ),
          ),
    [showDone, looksThroughDone, doneIds, keptIds, expandedIds, splitSelectedId],
  );
  const typesLabel = `Manage ${isTickets ? 'ticket' : 'requirement'} types`;
  const [isAddingFromWorkspace, setIsAddingFromWorkspace] = useState(false);
  const [isManagingRelationshipTypes, setIsManagingRelationshipTypes] = useState(false);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const {
    requirementsStoreRef,
    onAddChildItem,
    onUpdateItem: updateItem,
    onConvertItemType,
    onConvertAllItemsOfType,
    onDeleteItem,
    onCreateAndAssignCategory,
    onDeleteCategory,
    onEditingChange,
    onAddRelationship,
    onDeleteRelationship,
    onAddCustomType,
    onUpdateType,
    onDeleteCustomType,
    onAddCustomRelationshipType,
    onDeleteCustomRelationshipType,
    onSetRelationshipTypeBlockerSide,
  } = useRequirementStoreActions({ requirementsStore, onFocusedItemChange });
  const onUpdateItem = useCallback<typeof updateItem>(
    (id, patch) => {
      if (isTickets && patch.status && isClosed(workflow, patch)) keepShown([id]);
      updateItem(id, patch);
    },
    [isTickets, workflow, keepShown, updateItem],
  );
  const onFocusHandledRef = useRef(onFocusHandled);
  // Was one layout effect together with requirementsStoreRef's, which now
  // lives in useRequirementStoreActions. Each ref is still set in the layout
  // phase, before any effect or handler reads it.
  useLayoutEffect(() => {
    onFocusHandledRef.current = onFocusHandled;
  }, [onFocusHandled]);

  useEffect(() => {
    saveRequirementsViewPrefs(documentId, {
      groupBy,
      sortBy: sort.by,
      sortDescending: sort.isDescending,
      showDone,
      layout,
      collapsedIds: [...collapsedIds],
      foldedIds: [...foldedIds],
      collapsedSectionKeys: [...collapsedSectionKeys],
      lastVerbByTypeId,
      filter: chosenFilter,
    });
  }, [
    documentId,
    groupBy,
    sort,
    showDone,
    layout,
    collapsedIds,
    foldedIds,
    collapsedSectionKeys,
    lastVerbByTypeId,
    chosenFilter,
  ]);

  const onToggleCollapsed = useCallback((itemId: string) => {
    setCollapsedIds((prev) => toggled(prev, itemId));
  }, []);
  const onToggleFolded = useCallback((itemId: string) => {
    setFoldedIds((prev) => toggled(prev, itemId));
  }, []);
  const onToggleSection = useCallback((fullSectionKey: string) => {
    setCollapsedSectionKeys((prev) => toggled(prev, fullSectionKey));
  }, []);
  const onCollapseOutline = useCallback((fullSectionKeys: string[], parentIds: string[]) => {
    setCollapsedSectionKeys((prev) => new Set([...prev, ...fullSectionKeys]));
    setFoldedIds((prev) => new Set([...prev, ...parentIds]));
  }, []);
  const onExpandOutline = useCallback((fullSectionKeys: string[]) => {
    const keys = new Set(fullSectionKeys);
    setCollapsedSectionKeys((prev) => new Set([...prev].filter((k) => !keys.has(k))));
    setFoldedIds(new Set());
  }, []);
  const onVerbUsed = useCallback((itemTypeId: string, verbKey: string) => {
    setLastVerbByTypeId((prev) =>
      prev[itemTypeId] === verbKey ? prev : { ...prev, [itemTypeId]: verbKey },
    );
  }, []);

  // What "backlog" and "unassigned" mean to the filter: a sprint or member
  // that no longer exists counts as none, as the pickers show it.
  const existingSprintIds = useMemo(
    () => new Set(programIncrements.flatMap((pi) => pi.sprints.map((sp) => sp.id))),
    [programIncrements],
  );
  const existingMemberIds = useMemo(
    () => (team ? new Set(team.members.map((m) => m.id)) : undefined),
    [team],
  );

  // The team's levels, by content: the settings object is new whenever
  // anything about the team changes, and every group depends on this.
  const priorityLevelsKey = JSON.stringify(workPrioritiesOf(team?.settings));
  const priorityLevels = useMemo(
    () => JSON.parse(priorityLevelsKey) as WorkPriorityLevel[],
    [priorityLevelsKey],
  );

  // Comments: followed while this view is open, and counted per item for
  // the rows and for the "Unresolved comments" filter. Only items that
  // exist count; what was said about one that is gone is not shown.
  const watchComments = comments?.watch;
  useEffect(() => watchComments?.(), [watchComments]);
  const openCommentCounts = comments?.openCountByItem;
  const openCommentItemIds = useMemo(
    () =>
      openCommentCounts
        ? new Set(doc.items.filter((i) => openCommentCounts.has(i.id)).map((i) => i.id))
        : undefined,
    [openCommentCounts, doc.items],
  );
  const commentThreads = comments?.threadsByItem;
  const linkedFeedback = comments?.feedbackByItem;
  const commentCountByItemId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [itemId, threads] of commentThreads ?? []) {
      counts.set(itemId, commentCount(threads));
    }
    for (const [itemId, entries] of linkedFeedback ?? []) {
      counts.set(itemId, (counts.get(itemId) ?? 0) + entries.length);
    }
    return counts;
  }, [commentThreads, linkedFeedback]);

  const {
    linkedNodesByItemId,
    linkedItemIds,
    hierarchyIndex,
    epicTree,
    domIdByNodeKey,
    groups,
    defaultChildTypeId,
    visibleItems,
    outlineSectionOf,
    itemCountsByType,
    filterActive,
  } = useRequirementGroups({
    doc,
    search,
    groupBy,
    diagramRoot,
    filter,
    hiddenIds,
    existingSprintIds,
    existingMemberIds,
    sortBy: sort.by,
    sortDescending: sort.isDescending,
    programIncrements,
    team,
    mergeRequestNeedOf,
    priorityLevels,
    openCommentItemIds,
  });

  // Every tag in the document. Keyed by its contents so the array keeps its
  // identity across edits that don't change the tag set - every card
  // compares it in its memo check.
  const allTagsKey = useMemo(() => JSON.stringify(collectTags(doc.items)), [doc.items]);
  const allTags = useMemo(() => JSON.parse(allTagsKey) as string[], [allTagsKey]);

  /** Shown items in on-screen order, once each (an item can appear under
   * two epics) - what "Select all" selects and a shift-click range spans. */
  const visibleUniqueItems = useMemo(() => {
    const seen = new Set<string>();
    return visibleItems.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
  }, [visibleItems]);
  const bulkSelectedItems = useMemo(
    () => visibleUniqueItems.filter((i) => bulkSelectedIds.has(i.id)),
    [visibleUniqueItems, bulkSelectedIds],
  );

  // Read by onToggleBulkSelected, which every card compares by identity
  // and so must not change when the list does.
  const bulkRangeRef = useRef({ anchorId: null as string | null, order: [] as string[] });
  useLayoutEffect(() => {
    bulkRangeRef.current.order = visibleUniqueItems.map((i) => i.id);
  }, [visibleUniqueItems]);

  const onToggleBulkSelected = useCallback((itemId: string, extendRange: boolean) => {
    const range = bulkRangeRef.current;
    const anchorId = range.anchorId;
    range.anchorId = itemId;
    setBulkSelectedIds((prev) => {
      const next = new Set(prev);
      const from = anchorId ? range.order.indexOf(anchorId) : -1;
      const to = range.order.indexOf(itemId);
      if (extendRange && from !== -1 && to !== -1) {
        // Shift-click: everything between the last toggled item and this
        // one takes this one's new state.
        const select = !prev.has(itemId);
        const [lo, hi] = from < to ? [from, to] : [to, from];
        for (const id of range.order.slice(lo, hi + 1)) {
          if (select) next.add(id);
          else next.delete(id);
        }
        return next;
      }
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const onApplyBulk = useCallback(
    (updates: BulkItemUpdate[]) => {
      if (updates.length === 0) return;
      if (isTickets) {
        keepShown(
          updates
            .filter(({ patch }) => patch.status && isClosed(workflow, patch))
            .map(({ id }) => id),
        );
      }
      requirementsStoreRef.current.updateItems(updates);
    },
    [requirementsStoreRef, isTickets, workflow, keepShown],
  );

  const exitSelectMode = () => {
    setIsSelectMode(false);
    setBulkSelectedIds(new Set());
    bulkRangeRef.current.anchorId = null;
  };

  const isMyWork = filter.assigneeIds?.length === 1 && filter.assigneeIds[0] === myMemberId;
  const isNarrowed = Boolean(search.trim()) || filterActive;

  const coverage = useMemo(
    () => computeCoverage(doc, linkedItemIds, workflow),
    [doc, linkedItemIds, workflow],
  );
  const onToggleGap = useCallback(
    (gap: RequirementGap) => setFilter((prev) => toggleFilterValue(prev, 'gaps', gap)),
    [],
  );

  const onAddItem = (typeId: string) => {
    const id = requirementsStoreRef.current.addItem(typeId);
    // Nothing was made, and the store has said why: leave the list as it is.
    if (!id) return;
    /*
     * New items should be immediately visible even if a search is
     * narrowing the list, and land at the bottom of their group - scroll
     * to it the same way a reference-click navigation would.
     */
    setSearch('');
    setFilter({});
    if (layout === 'split') {
      setSplitSelectedId(id);
      return;
    }
    // In the table a new item opens straight away, ready to be written.
    if (layout === 'table') setExpandedIds((prev) => new Set(prev).add(id));
    requestAnimationFrame(() => {
      findCardElement(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  /** Read by the stable callbacks below, which must not change identity
   * (every card compares them in its memo check). Updated after render. */
  const navStateRef = useRef({
    layout,
    groupBy,
    selectedId: null as string | null,
    hierarchyIndex,
    outlineSectionOf: new Map<string, string>(),
    collapsedSectionKeys,
    hiddenIds,
  });

  const flash = useCallback((itemId: string) => {
    setHighlightedId(itemId);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightedId(null), HIGHLIGHT_DURATION_MS);
  }, []);

  const pushHistory = useCallback((entry: NavHistoryEntry) => {
    setNavHistory((prev) => [...prev.slice(-(MAX_NAV_HISTORY - 1)), entry]);
  }, []);

  /**
   * Follows a link to another item. `fromItemId` is set when the jump came
   * from a card (a relationship chip, a #reference, an Open button), which
   * is what makes it worth a "Back" entry; search-match stepping and
   * external focus requests leave it out.
   *
   * - Split view: opens the item in the detail pane.
   * - List: scrolls to its card, preferring the copy in `fromSectionKey`.
   *   If the target sits inside a folded epic, its ancestors are unfolded
   *   first, then the scroll happens once they've rendered.
   */
  const onNavigateToItem = useCallback(
    (itemId: string, fromSectionKey?: string, fromItemId?: string) => {
      const nav = navStateRef.current;
      const ancestorsOf = (id: string) => {
        const ancestors = new Set<string>();
        const stack = [...(nav.hierarchyIndex.parentsByChildId.get(id) ?? [])];
        while (stack.length > 0) {
          const next = stack.pop()!;
          if (ancestors.has(next)) continue;
          ancestors.add(next);
          stack.push(...(nav.hierarchyIndex.parentsByChildId.get(next) ?? []));
        }
        return ancestors;
      };
      if (nav.layout === 'split') {
        if (fromItemId && nav.selectedId && nav.selectedId !== itemId) {
          pushHistory({ kind: 'select', itemId: nav.selectedId, label: nav.selectedId });
        }
        // Reveal the target in the outline: unfold its section and every
        // parent above it (only what's needed - other folds stay).
        const section = nav.outlineSectionOf.get(itemId);
        if (section) {
          setCollapsedSectionKeys((prev) => {
            if (!prev.has(section)) return prev;
            const next = new Set(prev);
            next.delete(section);
            return next;
          });
        }
        if (nav.groupBy === 'epic') {
          const ancestors = ancestorsOf(itemId);
          if (ancestors.size > 0) {
            setFoldedIds((prev) =>
              [...prev].some((id) => ancestors.has(id))
                ? new Set([...prev].filter((id) => !ancestors.has(id)))
                : prev,
            );
          }
        }
        setSplitSelectedId(itemId);
        flash(itemId);
        return;
      }
      const scrollTo = (el: HTMLElement) => {
        if (fromItemId && contentRef.current) {
          pushHistory({
            kind: 'scroll',
            scrollTop: contentRef.current.scrollTop,
            label: fromItemId,
          });
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        flash(itemId);
      };
      if (nav.layout === 'table') {
        // Following a link opens the row; stepping through search matches
        // only moves to it, or every match would end up open.
        if (fromItemId)
          setExpandedIds((prev) => (prev.has(itemId) ? prev : new Set(prev).add(itemId)));
        const section = nav.outlineSectionOf.get(itemId);
        if (section && nav.collapsedSectionKeys.has(section)) {
          setCollapsedSectionKeys((prev) => {
            const next = new Set(prev);
            next.delete(section);
            return next;
          });
          requestAnimationFrame(() => {
            const revealed = findCardElement(itemId, fromSectionKey);
            if (revealed) scrollTo(revealed);
          });
          return;
        }
      }
      const el = findCardElement(itemId, fromSectionKey);
      if (el) {
        scrollTo(el);
        return;
      }
      if (nav.hiddenIds.has(itemId)) {
        keepShown([itemId]);
        requestAnimationFrame(() => {
          const shown = findCardElement(itemId, fromSectionKey);
          if (shown) scrollTo(shown);
        });
        return;
      }
      if (nav.groupBy !== 'epic') return;
      const ancestors = ancestorsOf(itemId);
      if (ancestors.size === 0) return;
      setFoldedIds((prev) => new Set([...prev].filter((id) => !ancestors.has(id))));
      requestAnimationFrame(() => {
        const unfolded = findCardElement(itemId, fromSectionKey);
        if (unfolded) scrollTo(unfolded);
      });
    },
    [flash, pushHistory, keepShown],
  );

  const goBack = () => {
    const entry = navHistory[navHistory.length - 1];
    if (!entry) return;
    setNavHistory((prev) => prev.slice(0, -1));
    if (entry.kind === 'select') {
      setSplitSelectedId(entry.itemId);
      flash(entry.itemId);
    } else {
      contentRef.current?.scrollTo({ top: entry.scrollTop, behavior: 'smooth' });
      flash(entry.label);
    }
  };

  /** "Open" on a child card in the split view's detail pane. */
  const onOpenFromDetail = useCallback(
    (itemId: string) =>
      onNavigateToItem(itemId, undefined, navStateRef.current.selectedId ?? undefined),
    [onNavigateToItem],
  );

  /** The split view's open item: the chosen one while it still exists,
   * otherwise the first visible item. */
  const selectedItemId = useMemo(() => {
    if (splitSelectedId && doc.items.some((i) => i.id === splitSelectedId)) return splitSelectedId;
    return visibleItems[0]?.id ?? null;
  }, [splitSelectedId, doc.items, visibleItems]);

  useLayoutEffect(() => {
    navStateRef.current = {
      layout,
      groupBy,
      selectedId: selectedItemId,
      hierarchyIndex,
      outlineSectionOf,
      collapsedSectionKeys,
      hiddenIds,
    };
  }, [
    layout,
    groupBy,
    selectedItemId,
    hierarchyIndex,
    outlineSectionOf,
    collapsedSectionKeys,
    hiddenIds,
  ]);

  const activeIndex = useMemo(() => {
    if (!search.trim() || visibleItems.length === 0) return 0;
    if (!activeMatchItemId) return 0;
    const idx = visibleItems.findIndex((item) => item.id === activeMatchItemId);
    return idx >= 0 ? idx : 0;
  }, [search, visibleItems, activeMatchItemId]);

  const activeItem = useMemo(() => {
    if (!search.trim() || visibleItems.length === 0) return null;
    return visibleItems[activeIndex] ?? null;
  }, [search, visibleItems, activeIndex]);

  const navigateToMatch = useCallback(
    (index: number) => {
      if (visibleItems.length === 0) return;
      const normalizedIndex =
        ((index % visibleItems.length) + visibleItems.length) % visibleItems.length;
      const targetItem = visibleItems[normalizedIndex];
      if (!targetItem) return;
      setActiveMatchItemId(targetItem.id);
      onNavigateToItem(targetItem.id);
    },
    [visibleItems, onNavigateToItem],
  );

  const goToNextMatch = useCallback(() => {
    if (visibleItems.length === 0) return;
    if (activeMatchItemId === null) {
      navigateToMatch(0);
    } else {
      navigateToMatch(activeIndex + 1);
    }
  }, [visibleItems.length, activeMatchItemId, activeIndex, navigateToMatch]);

  const goToPrevMatch = useCallback(() => {
    if (visibleItems.length === 0) return;
    if (activeMatchItemId === null) {
      navigateToMatch(visibleItems.length - 1);
    } else {
      navigateToMatch(activeIndex - 1);
    }
  }, [visibleItems.length, activeMatchItemId, activeIndex, navigateToMatch]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        goToPrevMatch();
      } else {
        goToNextMatch();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSearch('');
      setActiveMatchItemId(null);
      searchInputRef.current?.blur();
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g')) {
        if (search.trim().length > 0) {
          e.preventDefault();
          if (e.shiftKey) {
            goToPrevMatch();
          } else {
            goToNextMatch();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [search, goToNextMatch, goToPrevMatch]);

  /*
   * Responds to a navigation request from OUTSIDE this view - e.g. the
   * user clicked a linked requirement pill in the Inspector while looking
   * at the diagram, which switches viewMode to "requirements" (in
   * App.tsx) and sets focusItemId at the same time. This view may be
   * mounting fresh at that exact moment, but a plain useEffect (not
   * useLayoutEffect) still runs after the initial render, by which point
   * every RequirementCard's DOM element - including the one this needs to
   * scroll to - already exists.
   */
  const focusIsHidden =
    Boolean(focusItemId) &&
    (isNarrowed || hiddenIds.size > 0) &&
    !visibleItems.some((item) => item.id === focusItemId) &&
    doc.items.some((item) => item.id === focusItemId);
  useEffect(() => {
    if (!focusItemId) return;
    const frame = requestAnimationFrame(() => {
      // A filter left on from last time would hide the very item asked for,
      // and nothing would seem to happen. Goes to it once it is showing.
      if (focusIsHidden) {
        setSearch('');
        setFilter({});
        keepShown([focusItemId]);
        return;
      }
      setExpandedIds((prev) => (prev.has(focusItemId) ? prev : new Set(prev).add(focusItemId)));
      onNavigateToItem(focusItemId);
      onFocusHandledRef.current?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusItemId, focusIsHidden, onNavigateToItem, keepShown]);

  const trimmedSearch = search.trim();

  /**
   * One card, however it's grouped. `cardKey` and `domId` only differ from
   * the item id in the epic grouping, where an item can appear several
   * times.
   */
  const renderCard = (
    item: RequirementItem,
    options: {
      sectionKey: string;
      cardKey?: string;
      domId?: string;
      isContext?: boolean;
      /** False for the split view's open item, which is always expanded. */
      collapsible?: boolean;
      /** Show an Open button (children in the split view's detail pane). */
      openable?: boolean;
    },
  ) => {
    const cardKey = options.cardKey ?? item.id;
    const collapsible = options.collapsible ?? true;
    return (
      <RequirementCard
        key={cardKey}
        item={item}
        doc={doc}
        programIncrements={programIncrements}
        team={team}
        diagramRoot={diagramRoot}
        linkedNodes={linkedNodesByItemId.get(item.id) ?? EMPTY_LINKED_NODES}
        onNavigateToNode={onNavigateToNode}
        onCreateLinkedNode={onCreateLinkedNode}
        onUpdateItem={onUpdateItem}
        onConvertItemType={onConvertItemType}
        onDeleteItem={onDeleteItem}
        onNavigateToItem={onNavigateToItem}
        onCreateAndAssignCategory={onCreateAndAssignCategory}
        onDeleteCategory={onDeleteCategory}
        onAddRelationship={onAddRelationship}
        onDeleteRelationship={onDeleteRelationship}
        highlighted={
          highlightedId === item.id || (Boolean(trimmedSearch) && activeItem?.id === item.id)
        }
        peersHere={
          peers.length === 0 ? EMPTY_PEERS : peers.filter((p) => p.focusedItemId === item.id)
        }
        onEditingChange={onEditingChange}
        searchQuery={trimmedSearch}
        domId={options.domId}
        sectionKey={options.sectionKey}
        cardKey={cardKey}
        isSelected={selectedCardKey === cardKey}
        onSelect={setSelectedCardKey}
        isContext={options.isContext}
        onAddChildItem={onAddChildItem}
        defaultChildTypeId={defaultChildTypeId}
        isCollapsed={collapsible && collapsedIds.has(item.id)}
        onToggleCollapsed={collapsible ? onToggleCollapsed : undefined}
        preferredVerbKey={
          lastVerbByTypeId[item.typeId] ??
          (isEpicItem(doc, item) ? EPIC_DEFAULT_VERB_KEY : undefined)
        }
        onVerbUsed={onVerbUsed}
        onOpenItem={options.openable ? onOpenFromDetail : undefined}
        tagSuggestions={allTags}
        isBulkSelected={bulkSelectedIds.has(item.id)}
        onToggleBulkSelected={isSelectMode && !options.isContext ? onToggleBulkSelected : undefined}
        comments={comments}
      />
    );
  };

  /**
   * An epic (or any item with children) renders as a block: a compact
   * header that sticks to the top of the list while you're anywhere in
   * its subtree, then its own card, then its children indented beneath.
   * Nested headers stack below their parent's (--epic-depth), so deep in
   * a nested epic you can still see the whole path above you. A plain
   * leaf is just its card.
   */
  const renderEpicNode = (node: EpicTreeNode): React.ReactNode => {
    const card = renderCard(node.item, {
      sectionKey: node.rootId,
      cardKey: node.key,
      domId: domIdByNodeKey.get(node.key),
      isContext: node.isContext,
    });
    const isEpic = isEpicItem(doc, node.item);
    if (!isEpic && node.children.length === 0) {
      return <div key={node.key}>{card}</div>;
    }
    const type = doc.itemTypes.find((t) => t.id === node.item.typeId);
    const color = type?.color ?? 'var(--chrome-text-dim)';
    const descendantCount = countDescendants(node);
    const hasChildren = node.children.length > 0;
    // A search or filter shows every match, folded or not.
    const isFolded = hasChildren && foldedIds.has(node.item.id) && !isNarrowed;
    return (
      <div
        key={node.key}
        className={`epic-tree__node${isFolded ? ' is-folded' : ''}`}
        style={{ '--epic-depth': node.depth, '--epic-color': color } as React.CSSProperties}
      >
        <div className={`epic-tree__header${node.isContext ? ' is-context' : ''}`}>
          {hasChildren ? (
            <button
              type="button"
              className="epic-tree__fold"
              onClick={() => onToggleFolded(node.item.id)}
              aria-expanded={!isFolded}
              aria-label={`${isFolded ? 'Show' : 'Hide'} the items under ${node.item.id}`}
              title={isFolded ? 'Show children' : 'Hide children'}
            >
              {isFolded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          ) : (
            <span className="epic-tree__fold-spacer" />
          )}
          <button
            type="button"
            className="epic-tree__header-link"
            onClick={() => onNavigateToItem(node.item.id, node.rootId)}
            title={`Go to ${node.item.id}`}
          >
            <span className="epic-tree__header-id" style={{ color }}>
              {node.item.id}
            </span>
            <span className="epic-tree__header-title">{node.item.title || 'Untitled'}</span>
            <span className="epic-tree__header-count">
              {descendantCount} {descendantCount === 1 ? 'item' : 'items'}
              {isFolded ? ' hidden' : ''}
            </span>
          </button>
        </div>
        {card}
        {hasChildren && !isFolded && (
          <div className="epic-tree__children">{node.children.map(renderEpicNode)}</div>
        )}
      </div>
    );
  };

  /** The split view's right-hand side: the open item in full, the path of
   * parents above it, and its children beneath - so an epic and its
   * tickets are on screen together. */
  const memberOptions = useMemo(
    () => (team?.members ?? []).map((m) => ({ id: m.id, name: m.name || 'Unnamed' })),
    [team],
  );
  const milestoneOptions = useMemo(
    () => (milestones ?? []).map((m) => ({ id: m.id, name: m.name || 'Unnamed milestone' })),
    [milestones],
  );

  /** For each item someone else has their cursor in: their names, and the
   * first one's color for the dot on its table line. Rebuilt only when
   * the people or what they are in changes, so table lines stay memoized. */
  const editorsKey = peers
    .filter((p) => p.focusedItemId)
    .map((p) => `${p.focusedItemId}\u0000${p.name}\u0000${p.color}`)
    .join('\u0001');
  const editorsByItemId = useMemo(() => {
    const byItem = new Map<string, { names: string; color: string }>();
    for (const entry of editorsKey ? editorsKey.split('\u0001') : []) {
      const [itemId, name, color] = entry.split('\u0000');
      const existing = byItem.get(itemId);
      byItem.set(itemId, {
        names: existing ? `${existing.names}, ${name}` : name,
        color: existing?.color ?? color,
      });
    }
    return byItem;
  }, [editorsKey]);

  /** What every opened item needs - see ItemViewContext. */
  const itemViewContext: ItemViewContext = {
    doc,
    programIncrements,
    team,
    members: memberOptions,
    milestones: milestoneOptions,
    tagSuggestions: allTags,
    searchQuery: trimmedSearch,
    onUpdateItem,
    onConvertItemType,
    onDeleteItem,
    onCreateAndAssignCategory,
    onDeleteCategory,
    onAddRelationship,
    onDeleteRelationship,
    onNavigateToNode,
    onCreateLinkedNode,
    preferredVerbKeyFor: (item) =>
      lastVerbByTypeId[item.typeId] ?? (isEpicItem(doc, item) ? EPIC_DEFAULT_VERB_KEY : undefined),
    onVerbUsed,
    peers,
    onEditingChange,
    comments,
  };

  const renderDetail = () => {
    const item = selectedItemId ? doc.items.find((i) => i.id === selectedItemId) : undefined;
    if (!item) {
      return <p className="requirements-view__empty">Select an item on the left to open it.</p>;
    }
    const itemById = new Map(doc.items.map((i) => [i.id, i]));
    const parents = hierarchyIndex.parentsByChildId.get(item.id) ?? [];
    // The path through the first parent, root first.
    const path: RequirementItem[] = [];
    const seen = new Set([item.id]);
    let cursor: string | undefined = parents[0];
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const parent = itemById.get(cursor);
      if (!parent) break;
      path.unshift(parent);
      cursor = hierarchyIndex.parentsByChildId.get(cursor)?.[0];
    }
    const otherParents = parents
      .slice(1)
      .map((id) => itemById.get(id))
      .filter((p): p is RequirementItem => Boolean(p));
    const children = (hierarchyIndex.childrenByParentId.get(item.id) ?? [])
      .map((id) => itemById.get(id))
      .filter((c): c is RequirementItem => Boolean(c));
    const canHaveChildren = isEpicItem(doc, item);
    const crumb = (p: RequirementItem) => (
      <button
        key={p.id}
        type="button"
        className="requirements-split__crumb"
        onClick={() => onNavigateToItem(p.id, undefined, item.id)}
        title={p.title || p.id}
      >
        <span style={{ color: doc.itemTypes.find((t) => t.id === p.typeId)?.color }}>{p.id}</span>{' '}
        {p.title || 'Untitled'}
      </button>
    );
    return (
      <>
        {(path.length > 0 || otherParents.length > 0) && (
          <nav className="requirements-split__breadcrumbs" aria-label="Parents">
            {path.map((p) => (
              <span key={p.id} className="requirements-split__crumb-wrap">
                {crumb(p)}
                <ChevronRight size={12} aria-hidden />
              </span>
            ))}
            <span className="requirements-split__crumb-current">{item.id}</span>
            {otherParents.length > 0 && (
              <span className="requirements-split__also">also under {otherParents.map(crumb)}</span>
            )}
          </nav>
        )}
        <RequirementItemView
          key={item.id}
          variant="page"
          item={item}
          linkedNodes={linkedNodesByItemId.get(item.id) ?? EMPTY_LINKED_NODES}
          context={itemViewContext}
          onNavigateToItem={(itemId) => onNavigateToItem(itemId, undefined, item.id)}
          sectionKey={DETAIL_KEY}
        />
        {(children.length > 0 || (canEdit && canHaveChildren)) && (
          <section className="requirements-split__children">
            <h3 className="requirements-view__group-title requirements-split__children-title">
              Children <span className="requirements-split__children-count">{children.length}</span>
            </h3>
            {children.length > 0 && (
              <ul className="requirement-children">
                {children.map((child) => {
                  const childType = doc.itemTypes.find((t) => t.id === child.typeId);
                  const childStatus = isItemWorkable(doc, child)
                    ? resolveStatus(workflow, child.status)
                    : undefined;
                  return (
                    <li key={child.id}>
                      <button
                        type="button"
                        className="requirement-children__row"
                        onClick={() => onOpenFromDetail(child.id)}
                        title={`Open ${child.id}`}
                      >
                        <span
                          className="requirement-children__id"
                          style={{ color: childType?.color }}
                        >
                          {child.id}
                        </span>
                        <span className="requirement-children__title">
                          {child.title || 'Untitled'}
                        </span>
                        {childStatus && (
                          <span
                            className="requirement-children__status"
                            style={{ color: childStatus.color }}
                          >
                            {childStatus.label}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {canEdit && canHaveChildren && defaultChildTypeId && (
              <ChildQuickAdd
                doc={doc}
                parentId={item.id}
                defaultTypeId={defaultChildTypeId}
                onAdd={onAddChildItem}
              />
            )}
          </section>
        )}
      </>
    );
  };

  /** The table's lines: the same groups and epic tree the cards use,
   * flattened, with folded epics and collapsed sections left out. */
  const tableSections = useMemo<RequirementsTableSection[]>(() => {
    if (layout !== 'table') return [];
    // A search or filter shows every match, folded or not.
    const collapsed = (key: string) => !isNarrowed && collapsedSectionKeys.has(key);
    const plain = (item: RequirementItem, sectionKey: string): RequirementsTableRow => ({
      key: `${sectionKey}/${item.id}`,
      item,
      sectionKey,
      depth: 0,
      descendantCount: 0,
      isFolded: false,
      isContext: false,
    });
    if (groupBy !== 'epic') {
      return groups.map((group) => ({
        key: `${groupBy}:${group.key}`,
        label: group.label,
        color: group.color,
        rows: group.items.map((item) => plain(item, group.key)),
        isCollapsed: collapsed(`${groupBy}:${group.key}`),
      }));
    }
    const rows: RequirementsTableRow[] = [];
    const visit = (node: EpicTreeNode) => {
      const isFolded = node.children.length > 0 && foldedIds.has(node.item.id) && !isNarrowed;
      rows.push({
        key: node.key,
        item: node.item,
        sectionKey: node.rootId,
        depth: node.depth,
        descendantCount: countDescendants(node),
        isFolded,
        isContext: Boolean(node.isContext),
        domId: domIdByNodeKey.get(node.key),
      });
      if (!isFolded) node.children.forEach(visit);
    };
    epicTree.roots.forEach(visit);
    const sections: RequirementsTableSection[] = [];
    if (rows.length > 0) sections.push({ key: EPIC_SECTION_KEY, rows, isCollapsed: false });
    if (epicTree.unparented.length > 0) {
      sections.push({
        key: `epic:${NO_EPIC_KEY}`,
        label: 'No epic',
        color: 'var(--chrome-text-dim)',
        rows: epicTree.unparented.map((item) => plain(item, NO_EPIC_KEY)),
        isCollapsed: collapsed(`epic:${NO_EPIC_KEY}`),
      });
    }
    return sections;
  }, [
    layout,
    groupBy,
    groups,
    epicTree,
    domIdByNodeKey,
    foldedIds,
    collapsedSectionKeys,
    isNarrowed,
  ]);

  const renderTableDetail = (row: RequirementsTableRow) => (
    <RequirementItemView
      key={row.item.id}
      variant="row"
      item={row.item}
      linkedNodes={linkedNodesByItemId.get(row.item.id) ?? EMPTY_LINKED_NODES}
      context={itemViewContext}
      onNavigateToItem={(itemId) => onNavigateToItem(itemId, undefined, row.item.id)}
    />
  );

  const backEntry = navHistory[navHistory.length - 1];
  const backButton = backEntry ? (
    <button type="button" className="requirements-view__back" onClick={goBack}>
      <ArrowLeft size={13} />
      Back to {backEntry.label}
    </button>
  ) : null;

  return (
    <div className="requirements-view">
      <div className="requirements-view__toolbar">
        <div className="requirements-view__toolbar-left">
          <div className={`requirements-view__search-wrap${search.trim() ? ' has-query' : ''}`}>
            <Search size={13} className="requirements-view__search-icon" />
            <input
              ref={searchInputRef}
              className="requirements-view__search-input"
              placeholder={`Search ${noun}...`}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (!e.target.value.trim()) {
                  setActiveMatchItemId(null);
                }
              }}
              onKeyDown={handleSearchKeyDown}
            />
            {search.trim().length > 0 && (
              <div className="requirements-view__search-actions">
                <span className="requirements-view__search-counter">
                  {visibleItems.length > 0
                    ? `${activeIndex + 1} of ${visibleItems.length}`
                    : '0 of 0'}
                </span>
                <button
                  type="button"
                  className="requirements-view__search-nav-btn"
                  onClick={goToPrevMatch}
                  onMouseDown={(e) => e.preventDefault()}
                  disabled={visibleItems.length === 0}
                  title="Previous match (Shift+Enter, Shift+F3)"
                  aria-label="Previous match"
                >
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  className="requirements-view__search-nav-btn"
                  onClick={goToNextMatch}
                  onMouseDown={(e) => e.preventDefault()}
                  disabled={visibleItems.length === 0}
                  title="Next match (Enter, F3)"
                  aria-label="Next match"
                >
                  <ChevronDown size={13} />
                </button>
                {onSearchEverywhere && (
                  <button
                    type="button"
                    className="requirements-view__search-nav-btn"
                    onClick={() => onSearchEverywhere(search.trim())}
                    title="Search everywhere: pages, components and other documents too"
                    aria-label="Search everywhere"
                  >
                    <Globe size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="requirements-view__search-clear"
                  onClick={() => {
                    setSearch('');
                    setActiveMatchItemId(null);
                    searchInputRef.current?.focus();
                  }}
                  title="Clear search (Escape)"
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              </div>
            )}
            {search.length > 0 && search.trim().length === 0 && (
              <button
                type="button"
                className="requirements-view__search-clear"
                onClick={() => {
                  setSearch('');
                  setActiveMatchItemId(null);
                }}
                title="Clear search"
                aria-label="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="requirements-view__group-toggle requirements-view__tools-toggle">
            <button
              type="button"
              className={isFilterBarOpen || filterActive ? 'active' : undefined}
              aria-pressed={isFilterBarOpen || filterActive}
              onClick={() => setIsFilterBarOpen((open) => !open)}
              title={`Filter by status, priority, assignee, sprint, tag${hasMergeRequests ? ', champion or merge requests' : ' or champion'}`}
            >
              <Filter size={12} />
              <span>Filter</span>
              {filterActive && (
                <span className="requirements-view__filter-count">{activeFilterCount(filter)}</span>
              )}
            </button>
            {isTickets && myMemberId !== null && (
              <button
                type="button"
                className={isMyWork ? 'active' : undefined}
                aria-pressed={isMyWork}
                onClick={() =>
                  setFilter((prev) =>
                    isMyWork
                      ? clearFilterKey(prev, 'assigneeIds')
                      : { ...prev, assigneeIds: [myMemberId] },
                  )
                }
                title={
                  isMyWork
                    ? 'Showing only tickets assigned to you'
                    : 'Show only tickets assigned to you'
                }
              >
                <User size={12} />
                <span>My work</span>
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className={isSelectMode ? 'active' : undefined}
                aria-pressed={isSelectMode}
                onClick={() => (isSelectMode ? exitSelectMode() : setIsSelectMode(true))}
                title="Select items to change their status, priority, sprint, category, assignee or tags together"
              >
                <ListChecks size={12} />
                <span>Select</span>
              </button>
            )}
          </div>
        </div>

        <div className="requirements-view__toolbar-right">
          <div className="requirements-view__group-by">
            <span className="requirements-view__toolbar-label">Sort by</span>
            <MenuPicker
              label="Sort by"
              value={sort.by}
              placeholder="Default"
              width={150}
              options={
                hasMergeRequests
                  ? SORT_BY_OPTIONS
                  : SORT_BY_OPTIONS.filter(({ id }) => id !== 'merge-requests')
              }
              onChange={(id) => setSort({ by: id as RequirementsSortBy, isDescending: false })}
            />
          </div>
          <div className="requirements-view__group-by">
            <span className="requirements-view__toolbar-label">Group by</span>
            <MenuPicker
              label="Group by"
              value={groupBy}
              placeholder="Type"
              width={150}
              options={GROUP_BY_OPTIONS}
              onChange={(id) => setGroupBy(id as RequirementsGroupBy)}
            />
          </div>
          <div className="requirements-view__group-control">
            <div className="requirements-view__group-toggle">
              <button
                type="button"
                className={layout === 'table' ? 'active' : undefined}
                aria-pressed={layout === 'table'}
                onClick={() => setLayout('table')}
                title="One line per item; click a line to open it"
              >
                <Table2 size={12} />
                <span>Table</span>
              </button>
              <button
                type="button"
                className={layout === 'list' ? 'active' : undefined}
                aria-pressed={layout === 'list'}
                onClick={() => setLayout('list')}
                title="Every item as a full card, in one scrolling list"
              >
                <Rows3 size={12} />
                <span>Cards</span>
              </button>
              <button
                type="button"
                className={layout === 'split' ? 'active' : undefined}
                aria-pressed={layout === 'split'}
                onClick={() => setLayout('split')}
                title="An outline on the left, the open item and its children on the right"
              >
                <Columns2 size={12} />
                <span>Split</span>
              </button>
            </div>
            {/* Folding every card only means something where there are cards. */}
            {layout === 'list' && (
              <div className="requirements-view__group-toggle">
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedIds(new Set(doc.items.map((i) => i.id)));
                    setExpandedIds(new Set());
                  }}
                  title="Collapse all cards to their headers"
                  aria-label="Collapse all cards"
                >
                  <ChevronsDownUp size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedIds(new Set());
                    setFoldedIds(new Set());
                  }}
                  title="Expand all cards and show every epic's children"
                  aria-label="Expand all cards"
                >
                  <ChevronsUpDown size={12} />
                </button>
              </div>
            )}
          </div>

          {canEdit && (
            <>
              <div className="requirements-view__group-toggle">
                <button
                  type="button"
                  onClick={() => setIsManagingTypes(true)}
                  title={typesLabel}
                  aria-label={typesLabel}
                >
                  <Settings2 size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setIsManagingRelationshipTypes(true)}
                  title="Manage relationship types"
                  aria-label="Manage relationship types"
                >
                  <Waypoints size={13} />
                </button>
                {workspaceTickets && (
                  <button
                    type="button"
                    onClick={() => setIsAddingFromWorkspace(true)}
                    title={`Add tickets of ${workspaceTickets.workspaceName} to this document`}
                    aria-label="Add tickets from the workspace"
                  >
                    <Building2 size={13} />
                  </button>
                )}
              </div>
              <AddItemDropdown
                itemTypes={doc.itemTypes}
                onAddItem={onAddItem}
                onOpenManageTypes={() => setIsManagingTypes(true)}
                itemCountsByType={itemCountsByType}
              />
            </>
          )}
        </div>
      </div>

      <RequirementsCoverageBar
        coverage={coverage}
        noun={isTickets ? 'ticket' : 'item'}
        after={
          doneIds.size > 0 && (
            <label
              className="requirements-view__show-done"
              title={
                looksThroughDone
                  ? 'What you are looking for is looked for among finished tickets too'
                  : 'List the tickets that are done or were dropped too'
              }
            >
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={showDone || looksThroughDone}
                  disabled={looksThroughDone}
                  onChange={(event) => {
                    setShowDone(event.target.checked);
                    setKeptIds(NO_IDS);
                  }}
                />
                <span className="toggle-slider" />
              </span>
              Show done <span className="requirements-coverage__of">({doneIds.size})</span>
            </label>
          )
        }
      >
        <div className="requirements-view__gaps" role="group" aria-label="Show only gaps">
          {GAP_CHIPS.map(({ gap, label, title, count }) => {
            const missing = count(coverage, openCommentItemIds?.size ?? 0);
            const active = (filter.gaps ?? NO_GAPS).includes(gap);
            if (missing === 0 && !active) return null;
            return (
              <button
                key={gap}
                type="button"
                className={`requirements-view__gap${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => onToggleGap(gap)}
                title={title}
              >
                {label}
                <span className="requirements-view__gap-count">{missing}</span>
              </button>
            );
          })}
        </div>
      </RequirementsCoverageBar>
      {(isFilterBarOpen || filterActive) && (
        <RequirementsFilterBar
          filter={filter}
          onChange={setFilter}
          team={team}
          programIncrements={programIncrements}
          allTags={allTags}
          hasMergeRequests={hasMergeRequests}
          shownCount={visibleUniqueItems.length}
          totalCount={doc.items.length}
        />
      )}
      {isAddingFromWorkspace && workspaceTickets && (
        <WorkspaceItemsModal
          tickets={workspaceTickets}
          doc={doc}
          onAdded={(ids) => {
            if (ids.length > 0) flash(ids[0]);
          }}
          onClose={() => setIsAddingFromWorkspace(false)}
        />
      )}
      {canEdit && isSelectMode && (
        <BulkEditBar
          doc={doc}
          selectedItems={bulkSelectedItems}
          visibleCount={visibleUniqueItems.length}
          team={team}
          programIncrements={programIncrements}
          allTags={allTags}
          onSelectAll={() => setBulkSelectedIds(new Set(visibleUniqueItems.map((i) => i.id)))}
          onClearSelection={() => setBulkSelectedIds(new Set())}
          onApply={onApplyBulk}
          onExit={exitSelectMode}
        />
      )}

      {/* A document's table says nothing about merge requests. Choosing by
          them needs to know about the ones not shown too. */}
      {(layout !== 'table' || isTickets || answers) && (
        <AskAboutCards items={answers ? doc.items : visibleItems} openOnly={layout !== 'list'} />
      )}
      {layout === 'split' ? (
        <div className="requirements-split">
          <aside className="requirements-split__outline">
            {doc.items.length === 0 ? (
              <p className="requirements-view__empty">No {noun} yet.</p>
            ) : visibleItems.length === 0 ? (
              <p className="requirements-view__empty">{isNarrowed ? 'No matches.' : ALL_DONE}</p>
            ) : (
              <RequirementsOutline
                doc={doc}
                groups={groups}
                epicTree={groupBy === 'epic' ? epicTree : undefined}
                sectionKeyPrefix={groupBy}
                noEpicSectionKey={NO_EPIC_KEY}
                selectedId={selectedItemId}
                onSelect={setSplitSelectedId}
                foldedIds={foldedIds}
                onToggleFolded={onToggleFolded}
                collapsedSectionKeys={collapsedSectionKeys}
                onToggleSection={onToggleSection}
                onCollapseAll={onCollapseOutline}
                onExpandAll={onExpandOutline}
                searchQuery={trimmedSearch}
                isFiltered={filterActive}
                bulkSelectedIds={bulkSelectedIds}
                onToggleBulkSelected={canEdit && isSelectMode ? onToggleBulkSelected : undefined}
                // A workspace has no diagram.
                linkedItemIds={isTickets ? undefined : linkedItemIds}
              />
            )}
          </aside>
          <div className="requirements-split__detail">
            {doc.items.length === 0 ? (
              <p className="requirements-view__empty">{emptyText}</p>
            ) : (
              renderDetail()
            )}
          </div>
          {backButton}
        </div>
      ) : layout === 'table' ? (
        <div className="requirements-view__list-wrap">
          <div
            ref={contentRef}
            className="requirements-view__content requirements-view__content--table"
          >
            {doc.items.length === 0 ? (
              <p className="requirements-view__empty">{emptyText}</p>
            ) : visibleItems.length === 0 ? (
              <p className="requirements-view__empty">
                {isNarrowed
                  ? `No ${noun} match your search${filterActive ? ' and filters' : ''}.`
                  : ALL_DONE}
              </p>
            ) : (
              <RequirementsTable
                doc={doc}
                programIncrements={programIncrements}
                team={team}
                priorityLevels={priorityLevels}
                commentCountByItemId={commentCountByItemId}
                openCommentCountByItemId={comments?.openCountByItem}
                sections={tableSections}
                sort={sort}
                onSort={onSort}
                onUpdateItem={canEdit ? onUpdateItem : undefined}
                linkedNodesByItemId={linkedNodesByItemId}
                expandedIds={expandedIds}
                onToggleExpanded={onToggleExpanded}
                renderExpanded={renderTableDetail}
                onToggleSection={onToggleSection}
                onToggleFolded={onToggleFolded}
                onNavigateToNode={onNavigateToNode}
                highlightedId={highlightedId ?? (trimmedSearch ? (activeItem?.id ?? null) : null)}
                searchQuery={trimmedSearch}
                editorsByItemId={editorsByItemId}
                bulkSelectedIds={bulkSelectedIds}
                onToggleBulkSelected={canEdit && isSelectMode ? onToggleBulkSelected : undefined}
              />
            )}
          </div>
          {backButton}
        </div>
      ) : (
        <div className="requirements-view__list-wrap">
          <div
            ref={contentRef}
            className={`requirements-view__content requirements-view__content--${groupBy}`}
            // Clicking empty space (not a card) clears the selection, which
            // also hides the child quick-add row.
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) setSelectedCardKey(null);
            }}
          >
            {doc.items.length === 0 ? (
              <p className="requirements-view__empty">{emptyText}</p>
            ) : visibleItems.length === 0 ? (
              <p className="requirements-view__empty">
                {isNarrowed
                  ? `No ${noun} match your search${filterActive ? ' and filters' : ''}.`
                  : ALL_DONE}
              </p>
            ) : groupBy === 'epic' ? (
              <>
                {epicTree.roots.length > 0 && (
                  <section className="requirements-view__group epic-tree">
                    {epicTree.roots.map(renderEpicNode)}
                  </section>
                )}
                {epicTree.unparented.length > 0 && (
                  <section className="requirements-view__group">
                    <h3
                      className="requirements-view__group-title"
                      style={{ color: 'var(--chrome-text-dim)' }}
                    >
                      No epic
                    </h3>
                    {epicTree.unparented.map((item) =>
                      renderCard(item, { sectionKey: NO_EPIC_KEY }),
                    )}
                  </section>
                )}
              </>
            ) : (
              groups.map((group) => (
                <section key={group.key} className="requirements-view__group">
                  <h3 className="requirements-view__group-title" style={{ color: group.color }}>
                    {group.label}
                  </h3>
                  {group.items.map((item) => renderCard(item, { sectionKey: group.key }))}
                </section>
              ))
            )}
          </div>
          {backButton}
        </div>
      )}

      {isManagingTypes && (
        <ManageTypesModal
          doc={doc}
          onAddCustomType={onAddCustomType}
          onUpdateType={onUpdateType}
          onDeleteCustomType={onDeleteCustomType}
          onConvertAllItemsOfType={onConvertAllItemsOfType}
          onClose={() => setIsManagingTypes(false)}
        />
      )}
      {isManagingRelationshipTypes && (
        <ManageRelationshipTypesModal
          doc={doc}
          onAddCustomType={onAddCustomRelationshipType}
          onDeleteCustomType={onDeleteCustomRelationshipType}
          onSetBlockerSide={onSetRelationshipTypeBlockerSide}
          onClose={() => setIsManagingRelationshipTypes(false)}
        />
      )}
    </div>
  );
}
