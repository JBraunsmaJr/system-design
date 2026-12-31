import { useCanEdit } from './canEditContext';
import { ItemReleaseFields } from './ItemReleaseFields';
import { WorkspaceBadge } from './WorkspaceBadge';
import { CopyItemLink } from './CopyItemLink';
import { ItemCommentsPanel } from './comments/ItemCommentsPanel';
import type { ItemComments } from './comments/useItemComments';
import { commentCount } from '../../domain/requirements/comments';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ListChecks, ListPlus, Maximize2, Trash2 } from 'lucide-react';
import type { ItemMarkdownField } from '../../domain/requirements/requirementsRegistry';
import { getItemType, isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import type { DiagramPath, LinkedNodeRef } from '../../domain/canvas/subDiagramTree';
import { imagePlaceOf } from '../images/imagesContext';
import { RequirementBody } from './RequirementBody';
import { peerBadgesAreEqual } from '../../domain/network/presenceComparison';
import { ItemLinksSection } from './ItemLinksSection';
import { LinkedDiagramsSection } from './LinkedDiagramsSection';
import { RequirementEditor } from './RequirementEditor';
import { CategoryPicker } from './CategoryPicker';
import { StatusPicker } from './StatusPicker';
import { DecisionStatusPicker } from './DecisionStatusPicker';
import { VerificationPicker } from './VerificationPicker';
import { PeerBadges } from './PeerBadges';
import { isVerifiable, parseAcceptanceCriteria } from '../../domain/requirements/verification';
import { DecisionSections } from './DecisionSections';
import { isDecisionItem } from '../../domain/requirements/decisionRecords';
import { TypePicker } from './TypePicker';
import { SprintPicker } from './SprintPicker';
import { RelationshipManager } from './RelationshipManager';
import { ChildQuickAdd } from './ChildQuickAdd';
import { TagEditor } from './TagEditor';
import { isEpicItem } from '../../domain/requirements/requirementsHierarchy';
import { MemberPicker } from '../team/MemberPicker';
import { ChampionPicker } from '../team/ChampionPicker';
import { canHaveChampions } from '../../domain/requirements/champions';
import { WorkPriorityPicker } from './WorkPriorityPicker';
import {
  hasWorkPriority,
  priorityIdOf,
  priorityPatch,
} from '../../domain/requirements/workPriority';
import { PointsPicker } from '../team/PointsPicker';
import { HighlightedText, HighlightedTitle } from '../../common/components/highlight/HighlightText';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import type { SubDiagram } from '../../domain/canvas/types';
import type { PresenceInfo } from '../../collab/sync/session';

interface RequirementCardProps {
  item: RequirementItem;
  doc: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  /** For finding/navigating to diagram nodes that link back to this item.
   * Computed once for ALL items by the parent (see findAllLinkedNodes)
   * rather than this card walking the whole diagram tree itself - with
   * many cards rendered at once, N independent per-card tree walks scale
   * far worse than one shared walk up front. Both optional purely for
   * prop-drilling convenience; the "Linked Diagrams" section simply
   * doesn't render without diagramRoot. */
  diagramRoot?: SubDiagram;
  linkedNodes?: LinkedNodeRef[];
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onUpdateItem: (id: string, patch: Partial<RequirementItem>) => void;
  onConvertItemType?: (id: string, newTypeId: string) => void;
  onDeleteItem: (id: string) => void;
  /** The second argument is this card's sectionKey, so that when the
   * target item is shown in several places (a ticket under two epics) the
   * view can prefer the copy in the section the click came from. */
  onNavigateToItem: (itemId: string, fromSectionKey?: string, fromItemId?: string) => void;
  onCreateAndAssignCategory: (itemId: string, label: string) => void;
  onDeleteCategory: (categoryId: string) => void;
  onAddRelationship: (typeId: string, fromItemId: string, toItemId: string) => string | null;
  onDeleteRelationship: (relationshipId: string) => void;
  /** True briefly after this item was scrolled to via a reference click,
   * so the destination is visually obvious rather than just "the page
   * moved somewhere" - cleared by the parent view after a short timeout. */
  highlighted?: boolean;
  /** Other people in a collaborative session currently editing THIS
   * specific item - already filtered by the parent view. Empty outside
   * of a session, or when no one else has this item open. */
  peersHere?: PresenceInfo[];
  /** Reports whenever this card's own editing state changes, so the
   * parent view can broadcast "I'm now editing item X" (or "no longer
   * editing anything") via presence. */
  /** Takes the item id so the parent can define ONE stable callback for
   * the whole list rather than a per-card closure over item.id. That
   * matters directly for propsAreEqual below: a per-card arrow is a new
   * function identity on every render, so comparing it would disable
   * memoization for every card, permanently. */
  onEditingChange?: (itemId: string, isEditing: boolean) => void;
  searchQuery?: string;
  /** DOM id for this card. Defaults to `requirement-<id>`; the epic
   * grouping passes a distinct one for each extra copy of an item that
   * appears under several parents, since DOM ids must be unique. */
  domId?: string;
  /** Which section this copy sits in (the top-level epic's id when
   * grouping by epic). Written to data-section-key for navigation. */
  sectionKey?: string;
  /** Identifies this particular copy for selection - defaults to the item
   * id, which is unique outside the epic grouping. */
  cardKey?: string;
  /** Whether this copy is the selected card - shows the child quick-add on
   * epics. Passed as a boolean (not the selected key) so selecting a card
   * only re-renders the card losing and the card gaining selection. */
  isSelected?: boolean;
  onSelect?: (cardKey: string | null) => void;
  /** Shown only because something beneath it matched a search. */
  isContext?: boolean;
  onAddChildItem?: (parentId: string, typeId: string, title: string) => string | null;
  defaultChildTypeId?: string;
  /** Collapsed to just its header (id, pickers, title). Only offered when
   * onToggleCollapsed is given. */
  isCollapsed?: boolean;
  onToggleCollapsed?: (itemId: string) => void;
  /** See RelationshipManager's props of the same name; onVerbUsed also
   * receives this item's type, since the memory is per item type. */
  preferredVerbKey?: string;
  onVerbUsed?: (itemTypeId: string, verbKey: string) => void;
  /** Shows an "Open" button that makes this item the focus of the split
   * view's detail pane - used for the children listed under an item. */
  onOpenItem?: (itemId: string) => void;
  /** Every tag in the document, suggested by this card's tag editor. Must
   * keep its identity while the set of tags is unchanged. */
  tagSuggestions?: string[];
  /** What people said about the items. Left out, the card has no comments. */
  comments?: ItemComments;
  /** Selecting items for a bulk edit: when onToggleBulkSelected is given,
   * the card shows a checkbox. The second argument is true for a
   * shift-click, which extends the selection from the last one toggled. */
  isBulkSelected?: boolean;
  onToggleBulkSelected?: (itemId: string, extendRange: boolean) => void;
}

const NO_TAG_SUGGESTIONS: string[] = [];

function RequirementCardImpl({
  item,
  doc,
  programIncrements,
  team,
  diagramRoot,
  linkedNodes = [],
  onNavigateToNode,
  onCreateLinkedNode,
  onUpdateItem,
  onConvertItemType,
  onDeleteItem,
  onNavigateToItem,
  onCreateAndAssignCategory,
  onDeleteCategory,
  onAddRelationship,
  onDeleteRelationship,
  highlighted,
  peersHere = [],
  onEditingChange,
  searchQuery,
  domId,
  sectionKey,
  cardKey,
  isSelected,
  onSelect,
  isContext,
  onAddChildItem,
  defaultChildTypeId,
  isCollapsed = false,
  onToggleCollapsed,
  preferredVerbKey,
  onVerbUsed,
  onOpenItem,
  tagSuggestions = NO_TAG_SUGGESTIONS,
  comments,
  isBulkSelected = false,
  onToggleBulkSelected,
}: RequirementCardProps) {
  // Which markdown field is open in an editor: the body for most items, or
  // any of a decision's sections. One slot rather than a flag per section,
  // so presence ("editing this item") and collapsing treat them all alike.
  const [editingField, setEditingField] = useState<ItemMarkdownField | null>(null);
  const canEdit = useCanEdit();
  const isEditingBody = canEdit && editingField !== null;
  const setIsEditingBody = useCallback(
    (editing: boolean) => setEditingField(editing ? 'body' : null),
    [],
  );
  const cardRef = useRef<HTMLDivElement>(null);
  const pointerIsDownRef = useRef(false);
  const selectionKey = cardKey ?? item.id;
  const navigateFromHere = useCallback(
    (targetId: string) => onNavigateToItem(targetId, sectionKey, item.id),
    [onNavigateToItem, sectionKey, item.id],
  );
  const reportVerbUsed = useCallback(
    (verbKey: string) => onVerbUsed?.(item.typeId, verbKey),
    [onVerbUsed, item.typeId],
  );
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  // Reports every genuine transition, not the initial mount - a card
  // that's never been edited shouldn't fire a spurious "not editing"
  // the moment it renders, since nothing changed yet.
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    onEditingChange?.(item.id, isEditingBody);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditingBody]);
  const type = getItemType(doc, item.typeId);
  const canAddChildren =
    canEdit && Boolean(onAddChildItem) && Boolean(defaultChildTypeId) && isEpicItem(doc, item);
  const collapsed = isCollapsed && Boolean(onToggleCollapsed);
  const isDecision = isDecisionItem(item);
  const verifiable = isVerifiable(doc, item);
  const criteria = parseAcceptanceCriteria(item.body);

  // A collapsed card has no body editor, whoever collapsed it
  const editingBody = isEditingBody && !collapsed;

  // An expanded epic always offers the quick-add; a collapsed one only
  // while it's selected, so collapsing still gets you the compact row.
  const showQuickAdd = canAddChildren && (!collapsed || isSelected);

  const commentTotal = comments
    ? commentCount(comments.threadsByItem.get(item.id) ?? []) +
      (comments.feedbackByItem.get(item.id)?.length ?? 0)
    : 0;

  return (
    <div
      // Used as the scroll-to target for reference navigation - see
      // RequirementsView's onNavigateToItem.
      ref={cardRef}
      id={domId ?? `requirement-${item.id}`}
      data-requirement-id={item.id}
      data-section-key={sectionKey}
      className={`requirement-card${highlighted ? ' is-highlighted' : ''}${
        isSelected ? ' is-selected' : ''
      }${isContext ? ' is-context' : ''}${collapsed ? ' is-collapsed' : ''}${
        onToggleBulkSelected && isBulkSelected ? ' is-bulk-selected' : ''
      }`}
      // Selection changes layout (the previously selected epic's
      // quick-add row disappears), so it must never happen between a mouse
      // press and its release - the content would shift under the pointer
      // and the click would land on a different element (e.g. a title
      // would never enter edit mode). So a mouse selects on CLICK, and
      // focus only selects when no pointer is down (keyboard navigation).
      // Capture phase, so it runs before the clicked control's own handler.
      // Re-selecting the selected card is a no-op update in the parent.
      onPointerDownCapture={
        onSelect
          ? () => {
              pointerIsDownRef.current = true;
              window.addEventListener(
                'pointerup',
                () => {
                  pointerIsDownRef.current = false;
                },
                { once: true, capture: true },
              );
            }
          : undefined
      }
      onClickCapture={onSelect ? () => onSelect(selectionKey) : undefined}
      onFocusCapture={
        onSelect
          ? () => {
              if (!pointerIsDownRef.current) onSelect(selectionKey);
            }
          : undefined
      }
    >
      <div className="requirement-card__header">
        <div className="requirement-card__header-row">
          {onToggleBulkSelected && (
            <input
              type="checkbox"
              className="requirement-card__bulk-check"
              checked={isBulkSelected}
              // The change itself is handled on click, which is where the
              // shift key that extends a range can be read.
              onChange={() => {}}
              onClick={(e) => {
                e.stopPropagation();
                onToggleBulkSelected(item.id, e.shiftKey);
              }}
              aria-label={`Select ${item.id}`}
              title="Select for bulk edit (Shift-click selects a range)"
            />
          )}
          {onToggleCollapsed && (
            <button
              type="button"
              className="requirement-card__collapse"
              onClick={() => {
                // Collapsing hides the body editor, so end the edit rather
                // than leave it (and the "editing" presence) hanging.
                if (!collapsed) setIsEditingBody(false);
                onToggleCollapsed(item.id);
              }}
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${item.id}`}
              title={collapsed ? 'Expand' : 'Collapse'}
            >
              {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </button>
          )}
          <span
            className="requirement-card__id"
            style={{ color: type?.color ?? 'var(--chrome-text-dim)' }}
          >
            <HighlightedText text={item.id} search={searchQuery} />
          </span>
          <CopyItemLink item={item} className="requirement-card__copy-link" size={12} />
          <WorkspaceBadge item={item} doc={doc} />
          <TypePicker
            doc={doc}
            typeId={item.typeId}
            onChange={(newTypeId) => {
              if (onConvertItemType) {
                onConvertItemType(item.id, newTypeId);
              } else {
                onUpdateItem(item.id, { typeId: newTypeId });
              }
            }}
          />
          <PeerBadges peers={peersHere} />
          {isItemWorkable(doc, item) && (
            <StatusPicker
              status={item.status}
              onChange={(status) => onUpdateItem(item.id, { status })}
            />
          )}
          {hasWorkPriority(doc, item) && (
            <WorkPriorityPicker
              team={team}
              priorityId={priorityIdOf(item)}
              onChange={(levelId) => onUpdateItem(item.id, priorityPatch(levelId))}
            />
          )}
          {isDecision && (
            <DecisionStatusPicker
              status={item.decisionStatus}
              onChange={(decisionStatus) => onUpdateItem(item.id, { decisionStatus })}
            />
          )}
          {verifiable && (
            <VerificationPicker
              method={item.verificationMethod}
              status={item.verificationStatus}
              onChange={(patch) => onUpdateItem(item.id, patch)}
            />
          )}
          {verifiable && (
            <span
              className={`requirement-card__criteria${criteria.total === 0 ? ' is-missing' : ''}`}
              title={
                criteria.total === 0
                  ? 'No acceptance criteria. Add task-list lines to the description: "- [ ] what must hold".'
                  : `${criteria.met} of ${criteria.total} acceptance criteria checked in the description`
              }
            >
              <ListChecks size={11} aria-hidden />
              {criteria.total === 0 ? 'No criteria' : `${criteria.met}/${criteria.total}`}
            </span>
          )}
          <CategoryPicker
            doc={doc}
            categoryId={item.categoryId}
            onAssign={(categoryId) => onUpdateItem(item.id, { categoryId })}
            onCreateAndAssign={(label) => onCreateAndAssignCategory(item.id, label)}
            onClear={() => onUpdateItem(item.id, { categoryId: undefined })}
            onDelete={onDeleteCategory}
            searchQuery={searchQuery}
          />
          {isItemWorkable(doc, item) && (
            <SprintPicker
              programIncrements={programIncrements}
              sprintId={item.sprintId}
              onAssign={(sprintId) => onUpdateItem(item.id, { sprintId })}
              onClear={() => onUpdateItem(item.id, { sprintId: undefined })}
            />
          )}
          <ItemReleaseFields doc={doc} item={item} onUpdateItem={onUpdateItem} />
          {team && isItemWorkable(doc, item) && (
            <MemberPicker
              team={team}
              assigneeId={item.assigneeId}
              onAssign={(assigneeId) => onUpdateItem(item.id, { assigneeId })}
              onClear={() => onUpdateItem(item.id, { assigneeId: undefined })}
            />
          )}
          {isItemWorkable(doc, item) && (
            <PointsPicker
              points={item.points}
              onChange={(points) => onUpdateItem(item.id, { points })}
            />
          )}
          {team && canHaveChampions(doc, item) && (
            <ChampionPicker
              team={team}
              championIds={item.championIds}
              onChange={(championIds) => onUpdateItem(item.id, { championIds })}
            />
          )}
          {onOpenItem && (
            <button
              type="button"
              className="requirement-card__open"
              onClick={() => onOpenItem(item.id)}
              aria-label={`Open ${item.id}`}
              title={`Open ${item.id}`}
            >
              <Maximize2 size={12} />
            </button>
          )}
          {canAddChildren && (
            <button
              type="button"
              className="requirement-card__add-child"
              onClick={() => {
                onSelect?.(selectionKey);
                // The row only mounts once the parent re-renders this card
                // as selected, so focus it on the next frame.
                requestAnimationFrame(() =>
                  cardRef.current
                    ?.querySelector<HTMLInputElement>('.child-quick-add__input')
                    ?.focus(),
                );
              }}
              aria-label={`Add a child to ${item.id}`}
              title={`Add a child to ${item.id}`}
            >
              <ListPlus size={13} />
              <span>Child</span>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className="requirement-card__delete"
              onClick={() => onDeleteItem(item.id)}
              aria-label={`Delete ${item.id}`}
              title={`Delete ${item.id}`}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
        {!canEdit ? (
          <div className="requirement-card__title requirement-card__title--display is-read-only">
            <HighlightedTitle text={item.title} search={searchQuery} />
          </div>
        ) : isEditingTitle ? (
          <input
            className="requirement-card__title"
            autoFocus
            value={item.title}
            placeholder="Untitled"
            title={item.title || undefined}
            onChange={(e) => onUpdateItem(item.id, { title: e.target.value })}
            onBlur={() => setIsEditingTitle(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                setIsEditingTitle(false);
              }
            }}
          />
        ) : (
          <div
            className="requirement-card__title requirement-card__title--display"
            tabIndex={0}
            role="textbox"
            aria-label={`Title for ${item.id}`}
            onClick={() => setIsEditingTitle(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsEditingTitle(true);
              }
            }}
            title={item.title || undefined}
          >
            <HighlightedTitle text={item.title} search={searchQuery} />
          </div>
        )}
        <TagEditor
          itemId={item.id}
          tags={item.tags}
          suggestions={tagSuggestions}
          onChange={(tags) => onUpdateItem(item.id, { tags })}
          searchQuery={searchQuery}
        />
      </div>
      {!collapsed && (
        <>
          {isDecision ? (
            <DecisionSections
              item={item}
              doc={doc}
              editingField={editingField}
              onEditField={setEditingField}
              onUpdateItem={onUpdateItem}
              onNavigateToItem={navigateFromHere}
              searchQuery={searchQuery}
            />
          ) : editingBody ? (
            <RequirementEditor
              value={item.body}
              onChange={(body) => onUpdateItem(item.id, { body })}
              typeId={item.typeId}
              imagePlace={imagePlaceOf(item)}
              onDone={() => setIsEditingBody(false)}
              doc={doc}
              autoFocus
              placeholder="Write a description... type # to reference another item"
            />
          ) : (
            <div
              onDoubleClick={canEdit ? () => setIsEditingBody(true) : undefined}
              className="requirement-card__body-wrap"
            >
              <RequirementBody
                text={item.body}
                imagePlace={imagePlaceOf(item)}
                doc={doc}
                onNavigateToItem={navigateFromHere}
                searchQuery={searchQuery}
              />
            </div>
          )}
          <RelationshipManager
            itemId={item.id}
            doc={doc}
            onAddRelationship={onAddRelationship}
            onDeleteRelationship={onDeleteRelationship}
            onNavigateToItem={navigateFromHere}
            preferredVerbKey={preferredVerbKey}
            onVerbUsed={onVerbUsed ? reportVerbUsed : undefined}
          />
        </>
      )}
      {showQuickAdd && onAddChildItem && defaultChildTypeId && (
        <ChildQuickAdd
          doc={doc}
          parentId={item.id}
          defaultTypeId={defaultChildTypeId}
          onAdd={onAddChildItem}
        />
      )}
      {!collapsed && diagramRoot && (
        <LinkedDiagramsSection
          itemId={item.id}
          itemTitle={item.title}
          linkedNodes={linkedNodes}
          onNavigateToNode={onNavigateToNode}
          onCreateLinkedNode={onCreateLinkedNode}
        />
      )}
      {!collapsed && isItemWorkable(doc, item) && (
        <div className="requirement-card__diagrams">
          <div className="requirement-card__diagrams-header">
            <span>Merge requests and links</span>
          </div>
          <ItemLinksSection
            item={item}
            asks={false}
            onChange={(links) => onUpdateItem(item.id, { links })}
          />
        </div>
      )}
      {!collapsed && comments && (
        <div className="requirement-card__diagrams requirement-card__comments">
          <div className="requirement-card__diagrams-header">
            <span>
              Comments
              {commentTotal > 0 && ` · ${commentTotal}`}
            </span>
          </div>
          <ItemCommentsPanel itemId={item.id} comments={comments} imagePlace={imagePlaceOf(item)} />
        </div>
      )}
    </div>
  );
}

/**
 * Memoized with a custom comparator rather than the default shallow-prop
 * check, because `doc` (the whole requirements document) changes
 * reference on EVERY edit to ANY item - a default React.memo would still
 * see "doc changed" for every card on every keystroke, regardless of
 * which item was actually edited, and never skip a re-render at all.
 *
 * Instead this compares the specific parts of `doc` each card actually
 * depends on for its OWN rendering (itemTypes, categories,
 * relationshipTypes, relationships - which only change when someone edits a type,
 * category, or relationship, not on every item edit) plus `item` itself by reference,
 * which is the key guarantee this relies on: editing item B's title
 * produces a new items array where every OTHER item keeps its exact
 * previous object reference (see requirementsRegistry/onUpdateDoc's
 * `.map()` pattern) - so this card only re-renders when it's actually
 * its own item that changed, or when a genuinely shared, rarely-changing
 * part of the document changed.
 *
 * `doc.items` as a WHOLE is deliberately not
 * compared - RelationshipManager (rendered inside this card) uses the
 * full doc to search all other items and show current relationships, so
 * in principle another item's title change could leave this card's
 * relationship search briefly stale until it next re-renders for an
 * unrelated reason. That's an accepted, narrow trade-off: the
 * alternative is every card re-rendering on every keystroke anywhere in
 * the list, which is the actual performance problem this exists to fix.
 */
function propsAreEqual(prev: RequirementCardProps, next: RequirementCardProps): boolean {
  return (
    prev.item === next.item &&
    prev.doc.itemTypes === next.doc.itemTypes &&
    prev.doc.categories === next.doc.categories &&
    prev.doc.relationshipTypes === next.doc.relationshipTypes &&
    prev.doc.relationships === next.doc.relationships &&
    prev.programIncrements === next.programIncrements &&
    prev.team === next.team &&
    prev.diagramRoot === next.diagramRoot &&
    prev.linkedNodes === next.linkedNodes &&
    prev.highlighted === next.highlighted &&
    prev.searchQuery === next.searchQuery &&
    prev.onNavigateToNode === next.onNavigateToNode &&
    prev.onCreateLinkedNode === next.onCreateLinkedNode &&
    prev.onUpdateItem === next.onUpdateItem &&
    prev.onDeleteItem === next.onDeleteItem &&
    prev.onNavigateToItem === next.onNavigateToItem &&
    prev.onCreateAndAssignCategory === next.onCreateAndAssignCategory &&
    prev.onDeleteCategory === next.onDeleteCategory &&
    prev.onAddRelationship === next.onAddRelationship &&
    prev.onDeleteRelationship === next.onDeleteRelationship &&
    prev.onEditingChange === next.onEditingChange &&
    prev.domId === next.domId &&
    prev.sectionKey === next.sectionKey &&
    prev.cardKey === next.cardKey &&
    prev.isSelected === next.isSelected &&
    prev.onSelect === next.onSelect &&
    prev.isContext === next.isContext &&
    prev.onAddChildItem === next.onAddChildItem &&
    prev.defaultChildTypeId === next.defaultChildTypeId &&
    prev.isCollapsed === next.isCollapsed &&
    prev.onToggleCollapsed === next.onToggleCollapsed &&
    prev.preferredVerbKey === next.preferredVerbKey &&
    prev.onVerbUsed === next.onVerbUsed &&
    prev.onOpenItem === next.onOpenItem &&
    prev.tagSuggestions === next.tagSuggestions &&
    prev.comments === next.comments &&
    prev.isBulkSelected === next.isBulkSelected &&
    prev.onToggleBulkSelected === next.onToggleBulkSelected &&
    // Not identity: peersHere is rebuilt by a filter on every parent
    // render, and its elements are rebuilt on every presence update -
    // including cursor movement, which no badge here renders. See
    // peerBadgesAreEqual for why both of those rule out ===.
    peerBadgesAreEqual(prev.peersHere, next.peersHere)
  );
}

export const RequirementCard = memo(RequirementCardImpl, propsAreEqual);
