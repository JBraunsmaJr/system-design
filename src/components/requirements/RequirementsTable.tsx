import type { ProgramIncrement } from '../../domain/timeline/programIncrements';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { mergeRequestCount } from '../../domain/timeline/boardMergeRequests';
import { isWorkspaceView, useItemPlace } from './itemPlaceContext';
import { MergeRequestBadge } from './MergeRequestBadge';
import { WorkspaceBadge } from './WorkspaceBadge';
import { StatusIcon } from './StatusIcon';
import { StatusPicker } from './StatusPicker';
import type { StatusCategory } from '../../domain/requirements/workflow';
import { pointsText } from '../../common/utils/string';
import { SprintPicker } from './SprintPicker';
import { WorkPriorityPicker } from './WorkPriorityPicker';
import { MemberFace, MemberPicker } from '../team/MemberPicker';
import { PointsPicker } from '../team/PointsPicker';
import type { RequirementsSortBy, Sort } from '../../domain/requirements/itemSort';
import { resolveStatus } from '../../domain/requirements/workflow';
import { useWorkflow } from './workflowContext';
import { Fragment, memo, type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  MessageSquare,
  TriangleAlert,
  X,
} from 'lucide-react';
import { describeCommentCount } from '../../domain/requirements/comments';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { DiagramPath, LinkedNodeRef } from '../../domain/canvas/subDiagramTree';
import { isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import { HighlightedText } from '../../common/components/highlight/HighlightText';
import {
  type AcceptanceCriteria,
  describeVerification,
  isVerifiable,
  isVerified,
  parseAcceptanceCriteria,
  summarizeVerification,
  type VerificationSummary,
} from '../../domain/requirements/verification';
import { percentOf } from '../../domain/requirements/requirementsCoverage';
import { getLifecycleMeta } from '../../domain/requirements/requirementAttributes';
import { isExpectedOnDiagram } from '../../domain/requirements/requirementsFilter';
import { getDecisionStatusMeta, isDecisionItem } from '../../domain/requirements/decisionRecords';
import { getObjectiveCommitmentMeta, isObjectiveItem } from '../../domain/requirements/objectives';
import {
  hasWorkPriority,
  priorityIdOf,
  priorityPatch,
  resolveWorkPriority,
  type WorkPriorityLevel,
} from '../../domain/requirements/workPriority';

/** One line of the table. An item shown twice (a ticket under two epics)
 * is two rows with the same item and different keys. */
export interface RequirementsTableRow {
  key: string;
  item: RequirementItem;
  /** Written to data-section-key, which navigation uses to prefer the copy
   * in the section it came from. */
  sectionKey: string;
  /** Nesting under an epic, 0 for a top-level row. */
  depth: number;
  /** How many items sit beneath this one in the epic grouping. */
  descendantCount: number;
  /** The children are folded away. */
  isFolded: boolean;
  /** Shown only because something beneath it matched the search. */
  isContext: boolean;
  domId?: string;
}

export interface RequirementsTableSection {
  key: string;
  /** Left out for the epic tree, which has no heading of its own. */
  label?: string;
  color?: string;
  rows: RequirementsTableRow[];
  /** Folded with its heading; the rows are still counted. */
  isCollapsed: boolean;
}

interface RequirementsTableProps {
  doc: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  sort: Sort;
  onSort: (by: RequirementsSortBy) => void;
  /** Lets the values in a line be changed where they are. Left out for
   * someone who may only look. */
  onUpdateItem?: UpdateItem;
  /** The team's priority levels, for the Priority column. */
  priorityLevels: readonly WorkPriorityLevel[];
  sections: RequirementsTableSection[];
  linkedNodesByItemId: ReadonlyMap<string, LinkedNodeRef[]>;
  /** Open items, by item id: an item shown under two epics opens in both. */
  expandedIds: ReadonlySet<string>;
  onToggleExpanded: (itemId: string) => void;
  /** The full card for an open row. */
  renderExpanded: (row: RequirementsTableRow) => ReactNode;
  onToggleSection: (sectionKey: string) => void;
  onToggleFolded: (itemId: string) => void;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  highlightedId: string | null;
  /** Marked in ids and titles. */
  searchQuery?: string;
  /** Items someone else in the session has their cursor in. */
  editorsByItemId?: ReadonlyMap<string, { names: string; color: string }>;
  /** How many comments each item has, and how many things said about it
   * are waiting to be resolved. Left out, rows show neither. */
  commentCountByItemId?: ReadonlyMap<string, number>;
  openCommentCountByItemId?: ReadonlyMap<string, number>;
  bulkSelectedIds: ReadonlySet<string>;
  /** Set while selecting: rows get a checkbox. */
  onToggleBulkSelected?: (itemId: string, extendRange: boolean) => void;
}

type UpdateItem = (itemId: string, patch: Partial<RequirementItem>) => void;

const MAX_NODE_CHIPS = 2;

interface RowProps {
  row: RequirementsTableRow;
  typeLabel: string;
  typeColor: string;
  status?: { category?: StatusCategory; label: string; color: string };
  priority?: { label: string; color: string };
  /** Undefined for work and epics, which aren't expected on the diagram. */
  linkedNodes?: LinkedNodeRef[];
  /** Undefined for an item that isn't verified - see isVerifiable. */
  verification?: { summary: VerificationSummary; title: string; criteria: AcceptanceCriteria };
  isExpanded: boolean;
  isHighlighted: boolean;
  isBulkSelected: boolean;
  searchQuery?: string;
  /** Who else is editing this item, as text, and the color of their dot.
   * Two plain strings rather than one object so the row stays memoized. */
  editorNames?: string;
  editorColor?: string;
  /** The columns are a ticket's rather than a requirement's. */
  showsWork: boolean;
  sprintName?: string;
  assigneeName?: string;
  /** It is work: it has a status, a sprint and someone who has it. */
  isWork: boolean;
  isPrioritized: boolean;
  programIncrements: ProgramIncrement[];
  team?: TeamDocument;
  onUpdateItem?: UpdateItem;
  commentCount: number;
  openCommentCount: number;
  onToggleExpanded: (itemId: string) => void;
  onToggleFolded: (itemId: string) => void;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onToggleBulkSelected?: (itemId: string, extendRange: boolean) => void;
}

const Row = memo(function Row({
  row,
  typeLabel,
  typeColor,
  status,
  priority,
  linkedNodes,
  verification,
  isExpanded,
  isHighlighted,
  isBulkSelected,
  searchQuery,
  editorNames,
  editorColor,
  showsWork,
  sprintName,
  assigneeName,
  isWork,
  isPrioritized,
  programIncrements,
  team,
  onUpdateItem,
  commentCount,
  openCommentCount,
  onToggleExpanded,
  onToggleFolded,
  onNavigateToNode,
  onToggleBulkSelected,
}: RowProps) {
  const { item } = row;
  const dash = <span className="requirements-table__none">-</span>;
  const requestCount = mergeRequestCount(item);
  // The menus are most of what a row is made of, so they are only made once
  // someone points at the row or tabs into it. Until then the row says the
  // same without them.
  const [isAwake, setIsAwake] = useState(false);
  const isResting = Boolean(onUpdateItem) && !isAwake;
  const onFocus = (e: React.FocusEvent<HTMLElement>) => {
    const row = e.currentTarget;
    const from = e.relatedTarget;
    const isFromBelow =
      from && Boolean(row.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING);
    flushSync(() => setIsAwake(true));
    // Tabbing backward has to arrive at the last of them, not go past them.
    if (isFromBelow) [...row.querySelectorAll<HTMLElement>('button, input, a')].at(-1)?.focus();
  };
  return (
    <div
      role="row"
      id={isExpanded ? undefined : row.domId}
      data-requirement-id={item.id}
      data-section-key={row.sectionKey}
      className={`requirements-table__row${isExpanded ? ' is-expanded' : ''}${
        isHighlighted ? ' is-highlighted' : ''
      }${row.isContext ? ' is-context' : ''}${row.depth === 0 && row.descendantCount > 0 ? ' is-parent' : ''}`}
      // At once: a click may be right behind it, and has to land on a menu.
      onPointerEnter={isResting ? () => flushSync(() => setIsAwake(true)) : undefined}
      onFocus={isResting ? onFocus : undefined}
      onClick={(e) => {
        // A click on a control inside the row is that control's business, and
        // so is one in the menu it opened, which React passes on from outside.
        if (!e.currentTarget.contains(e.target as Node)) return;
        if ((e.target as HTMLElement).closest('button, input, a')) return;
        onToggleExpanded(item.id);
      }}
    >
      <span role="cell" className="requirements-table__lead">
        {onToggleBulkSelected ? (
          <input
            type="checkbox"
            checked={isBulkSelected}
            aria-label={`Select ${item.id}`}
            onClick={(e) => onToggleBulkSelected(item.id, e.shiftKey)}
            onChange={() => undefined}
          />
        ) : isExpanded ? (
          <ChevronDown size={13} aria-hidden />
        ) : (
          <ChevronRight size={13} aria-hidden />
        )}
      </span>
      <span role="cell" className="requirements-table__id" style={{ color: typeColor }}>
        <span className="requirements-table__id-text" title={item.id}>
          <HighlightedText text={item.id} search={searchQuery} />
        </span>
        <WorkspaceBadge item={item} isCompact />
      </span>
      <span
        role="cell"
        className="requirements-table__title-cell"
        style={{ paddingLeft: row.depth * 18 }}
      >
        <button
          type="button"
          className="requirements-table__title"
          aria-expanded={isExpanded}
          onClick={() => onToggleExpanded(item.id)}
          title={item.title || 'Untitled'}
        >
          {item.title ? (
            <HighlightedText text={item.title} search={searchQuery} />
          ) : (
            <span className="requirements-table__none">Untitled</span>
          )}
        </button>
        {editorNames && (
          <span
            className="requirements-table__editing"
            style={{ background: editorColor }}
            role="img"
            aria-label={`${editorNames} ${editorNames.includes(', ') ? 'are' : 'is'} editing this`}
            title={`${editorNames} ${editorNames.includes(', ') ? 'are' : 'is'} editing this`}
          />
        )}
        {commentCount > 0 && (
          <span
            className={`requirements-table__comments${openCommentCount > 0 ? ' is-open' : ''}`}
            title={
              openCommentCount > 0
                ? `${describeCommentCount(commentCount)}, ${openCommentCount} unresolved`
                : describeCommentCount(commentCount)
            }
          >
            <MessageSquare size={11} aria-hidden />
            {commentCount}
          </span>
        )}
        {row.descendantCount > 0 && (
          <button
            type="button"
            className="requirements-table__fold"
            aria-expanded={!row.isFolded}
            aria-label={`${row.isFolded ? 'Show' : 'Hide'} the items under ${item.id}`}
            title={row.isFolded ? 'Show the items under this one' : 'Hide the items under this one'}
            onClick={() => onToggleFolded(item.id)}
          >
            {row.isFolded ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
            {row.descendantCount}
          </button>
        )}
      </span>
      <span role="cell" className="requirements-table__type">
        {typeLabel}
      </span>
      <span role="cell" className="requirements-table__status requirements-table__priority">
        {isPrioritized && isResting ? (
          <span
            className={`status-picker__trigger${priority ? '' : ' is-unset'}`}
            style={priority && { color: priority.color }}
          >
            {priority?.label ?? '-'}
          </span>
        ) : isPrioritized && onUpdateItem ? (
          <WorkPriorityPicker
            team={team}
            priorityId={priorityIdOf(item)}
            placeholder="-"
            onChange={(levelId) => onUpdateItem(item.id, priorityPatch(levelId))}
          />
        ) : priority ? (
          <>
            <span
              className="requirements-table__priority-dot"
              style={{ background: priority.color }}
              aria-hidden
            />
            {priority.label}
          </>
        ) : (
          dash
        )}
      </span>
      <span role="cell" className="requirements-table__status">
        {isWork && isResting && status ? (
          <span className="status-picker__trigger" style={{ color: status.color }}>
            {status.category && <StatusIcon category={status.category} size={11} />}
            {status.label}
          </span>
        ) : isWork && onUpdateItem ? (
          <StatusPicker
            status={item.status}
            onChange={(next) => onUpdateItem(item.id, { status: next })}
          />
        ) : status ? (
          <>
            <span
              className="requirements-table__status-dot"
              style={{ borderColor: status.color }}
              aria-hidden
            />
            {status.label}
          </>
        ) : (
          dash
        )}
      </span>
      {showsWork ? (
        <>
          <span role="cell" className="requirements-table__text" title={sprintName}>
            {isWork && isResting ? (
              <span className={`sprint-picker__trigger${sprintName ? '' : ' is-empty'}`}>
                {sprintName ?? 'Backlog'}
              </span>
            ) : isWork && onUpdateItem ? (
              <SprintPicker
                programIncrements={programIncrements}
                sprintId={item.sprintId}
                placeholder="Backlog"
                onAssign={(sprintId) => onUpdateItem(item.id, { sprintId })}
                onClear={() => onUpdateItem(item.id, { sprintId: undefined })}
              />
            ) : (
              (sprintName ?? (isWork ? 'Backlog' : dash))
            )}
          </span>
          <span role="cell" className="requirements-table__text" title={assigneeName}>
            {isWork && team && isResting ? (
              <span className={`member-picker__trigger${assigneeName ? ' is-assigned' : ''}`}>
                <MemberFace member={team.members.find(({ id }) => id === item.assigneeId)} />
              </span>
            ) : isWork && team && onUpdateItem ? (
              <MemberPicker
                team={team}
                assigneeId={item.assigneeId}
                onAssign={(assigneeId) => onUpdateItem(item.id, { assigneeId })}
                onClear={() => onUpdateItem(item.id, { assigneeId: undefined })}
              />
            ) : (
              (assigneeName ?? dash)
            )}
          </span>
          <span role="cell" className="requirements-table__text">
            {isWork && isResting ? (
              <span
                className={`points-picker__trigger${item.points === undefined ? '' : ' has-points'}`}
              >
                <span className="points-picker__value">{pointsText(item.points)}</span>
              </span>
            ) : isWork && onUpdateItem ? (
              <PointsPicker
                points={item.points}
                onChange={(points) => onUpdateItem(item.id, { points })}
              />
            ) : (
              (item.points ?? dash)
            )}
          </span>
          <span role="cell" className="requirements-table__merge-requests">
            <MergeRequestBadge
              item={item}
              otherwise={
                requestCount > 0 ? (
                  <span className="requirements-table__text">{requestCount} linked</span>
                ) : (
                  dash
                )
              }
            />
          </span>
        </>
      ) : (
        <>
          <span role="cell" className="requirements-table__nodes">
            {linkedNodes === undefined ? (
              dash
            ) : linkedNodes.length === 0 ? (
              <span className="requirements-table__gap">
                <TriangleAlert size={12} aria-hidden /> Not linked
              </span>
            ) : (
              <>
                {linkedNodes.slice(0, MAX_NODE_CHIPS).map((ref) => (
                  <button
                    key={`${ref.path.join('/')}/${ref.nodeId}`}
                    type="button"
                    className="requirements-table__node"
                    onClick={() => onNavigateToNode?.(ref.path, ref.nodeId)}
                    title={`Show ${ref.label || 'this component'} on the diagram`}
                  >
                    {ref.label || 'Untitled'}
                  </button>
                ))}
                {linkedNodes.length > MAX_NODE_CHIPS && (
                  <span
                    className="requirements-table__more"
                    title={linkedNodes
                      .slice(MAX_NODE_CHIPS)
                      .map((ref) => ref.label || 'Untitled')
                      .join(', ')}
                  >
                    +{linkedNodes.length - MAX_NODE_CHIPS}
                  </span>
                )}
              </>
            )}
          </span>
          <span
            role="cell"
            className={`requirements-table__verification${
              verification ? ` is-${verification.summary.tone}` : ''
            }`}
            title={verification?.title}
          >
            {verification ? (
              <>
                {VERIFICATION_ICON[verification.summary.tone]}
                {verification.summary.label}
                {verification.criteria.total > 0 && (
                  <span className="requirements-table__criteria">
                    {verification.criteria.met}/{verification.criteria.total}
                  </span>
                )}
              </>
            ) : (
              dash
            )}
          </span>
        </>
      )}
    </div>
  );
});

/** A column's name, which sorts by it: once, then the other way around, then
 * not at all. */
function Heading({
  by,
  sort,
  onSort,
  title,
  className,
  children,
}: {
  by: RequirementsSortBy;
  sort: Sort;
  onSort: (by: RequirementsSortBy) => void;
  title?: string;
  className?: string;
  children: string;
}) {
  const isSorted = sort.by === by;
  const Arrow = sort.isDescending ? ArrowDown : ArrowUp;
  return (
    <span
      role="columnheader"
      className={className}
      aria-sort={isSorted ? (sort.isDescending ? 'descending' : 'ascending') : 'none'}
    >
      <button
        type="button"
        className={`requirements-table__sort${isSorted ? ' is-sorted' : ''}`}
        title={title ? `${title}. Click to sort` : `Sort by ${children.toLowerCase()}`}
        onClick={() => onSort(by)}
      >
        {children}
        {isSorted && <Arrow size={11} aria-hidden />}
      </button>
    </span>
  );
}

/**
 * The Requirements view as a table: one line per item, with the item in
 * full a click away. The card view shows one item per screen; this shows
 * the whole document's shape and where its gaps are. In a workspace, whose
 * items are all work, it says who has a ticket and when instead of where a
 * requirement is on the diagram and whether it is verified.
 */
export function RequirementsTable({
  doc,
  programIncrements,
  team,
  sort,
  onSort,
  onUpdateItem,
  priorityLevels,
  sections,
  linkedNodesByItemId,
  expandedIds,
  onToggleExpanded,
  renderExpanded,
  onToggleSection,
  onToggleFolded,
  onNavigateToNode,
  highlightedId,
  searchQuery,
  editorsByItemId,
  commentCountByItemId,
  openCommentCountByItemId,
  bulkSelectedIds,
  onToggleBulkSelected,
}: RequirementsTableProps) {
  const workflow = useWorkflow();
  const showsWork = isWorkspaceView(useItemPlace());
  const sorting = { sort, onSort };
  const typeById = new Map(doc.itemTypes.map((t) => [t.id, t]));
  const sprintNames = new Map(
    programIncrements.flatMap((pi) => pi.sprints.map((sprint) => [sprint.id, sprint.name])),
  );
  const memberNames = new Map(
    (team?.members ?? []).map((member) => [member.id, member.name || 'Unnamed']),
  );
  return (
    <div
      className={`requirements-table${showsWork ? ' requirements-table--work' : ''}`}
      role="table"
      aria-label={showsWork ? 'Tickets' : 'Requirements'}
    >
      <div role="row" className="requirements-table__head">
        <span role="columnheader" aria-label="Open" />
        <Heading by="id" {...sorting}>
          ID
        </Heading>
        <Heading by="title" {...sorting}>
          Title
        </Heading>
        <Heading by="type" className="requirements-table__type" {...sorting}>
          Type
        </Heading>
        <Heading by="priority" {...sorting}>
          Priority
        </Heading>
        <Heading by="status" {...sorting}>
          Status
        </Heading>
        {showsWork ? (
          <>
            <Heading by="sprint" {...sorting}>
              Sprint
            </Heading>
            <Heading by="assignee" {...sorting}>
              Assignee
            </Heading>
            <Heading by="points" {...sorting}>
              Points
            </Heading>
            <Heading
              by="merge-requests"
              title="What an open ticket's merge requests are waiting for"
              {...sorting}
            >
              Merge requests
            </Heading>
          </>
        ) : (
          <>
            <Heading by="diagram" {...sorting}>
              On the diagram
            </Heading>
            <Heading
              by="verification"
              title="Whether a requirement is verified, and how many of its acceptance criteria are checked"
              {...sorting}
            >
              Verification
            </Heading>
          </>
        )}
      </div>
      {sections.map((section) => (
        <Fragment key={section.key}>
          {section.label !== undefined && (
            <button
              type="button"
              className="requirements-table__section"
              aria-expanded={!section.isCollapsed}
              onClick={() => onToggleSection(section.key)}
            >
              {section.isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              <span
                className="requirements-table__section-swatch"
                style={{ background: section.color }}
                aria-hidden
              />
              <span className="requirements-table__section-label">{section.label}</span>
              <span className="requirements-table__section-count">{section.rows.length}</span>
              <SectionProgress doc={doc} rows={section.rows} />
            </button>
          )}
          {!section.isCollapsed &&
            section.rows.map((row) => {
              const { item } = row;
              const type = typeById.get(item.typeId);
              const workable = isItemWorkable(doc, item);
              const isPrioritized = hasWorkPriority(doc, item);
              const status = workable
                ? resolveStatus(workflow, item.status)
                : isDecisionItem(item)
                  ? getDecisionStatusMeta(item.decisionStatus)
                  : isVerifiable(doc, item)
                    ? getLifecycleMeta(item.lifecycle)
                    : isObjectiveItem(doc, item)
                      ? getObjectiveCommitmentMeta(item.objectiveCommitment)
                      : undefined;
              const isExpanded = expandedIds.has(item.id);
              const verification = isVerifiable(doc, item) ? verificationCell(item) : undefined;
              return (
                <Fragment key={row.key}>
                  <Row
                    row={row}
                    typeLabel={type?.label ?? 'Unknown'}
                    typeColor={type?.color ?? 'var(--chrome-text-dim)'}
                    status={status}
                    isWork={workable}
                    isPrioritized={isPrioritized}
                    programIncrements={programIncrements}
                    team={team}
                    onUpdateItem={onUpdateItem}
                    priority={isPrioritized ? resolveWorkPriority(item, priorityLevels) : undefined}
                    linkedNodes={
                      isExpectedOnDiagram(doc, item)
                        ? (linkedNodesByItemId.get(item.id) ?? NONE)
                        : undefined
                    }
                    verification={verification}
                    showsWork={showsWork}
                    sprintName={item.sprintId && sprintNames.get(item.sprintId)}
                    assigneeName={item.assigneeId && memberNames.get(item.assigneeId)}
                    commentCount={commentCountByItemId?.get(item.id) ?? 0}
                    openCommentCount={openCommentCountByItemId?.get(item.id) ?? 0}
                    isExpanded={isExpanded}
                    isHighlighted={highlightedId === item.id}
                    isBulkSelected={bulkSelectedIds.has(item.id)}
                    searchQuery={searchQuery}
                    editorNames={editorsByItemId?.get(item.id)?.names}
                    editorColor={editorsByItemId?.get(item.id)?.color}
                    onToggleExpanded={onToggleExpanded}
                    onToggleFolded={onToggleFolded}
                    onNavigateToNode={onNavigateToNode}
                    onToggleBulkSelected={onToggleBulkSelected}
                  />
                  {isExpanded && (
                    <div className="requirements-table__detail">{renderExpanded(row)}</div>
                  )}
                </Fragment>
              );
            })}
        </Fragment>
      ))}
    </div>
  );
}

const NONE: LinkedNodeRef[] = [];

const VERIFICATION_ICON: Record<VerificationSummary['tone'], React.ReactNode> = {
  ok: <Check size={12} aria-hidden />,
  warning: <TriangleAlert size={12} aria-hidden />,
  failing: <X size={12} aria-hidden />,
  neutral: <Eye size={12} aria-hidden />,
};

/** How much of a section is verified, at the right of its heading. Left
 * out where nothing in the section is the kind of thing that gets verified. */
function SectionProgress({
  doc,
  rows,
}: {
  doc: RequirementsDocument;
  rows: RequirementsTableRow[];
}) {
  const verifiable = rows.filter((row) => isVerifiable(doc, row.item));
  if (verifiable.length === 0) return null;
  const percent = percentOf(
    verifiable.filter((row) => isVerified(row.item)).length,
    verifiable.length,
  );
  return (
    <span className="requirements-table__section-progress">
      {percent}% verified
      <span className="requirements-table__section-bar" aria-hidden>
        <span style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

function verificationCell(item: RequirementItem): NonNullable<RowProps['verification']> {
  const criteria = parseAcceptanceCriteria(item.body);
  return {
    summary: summarizeVerification(item),
    criteria,
    title: `${describeVerification(item)}. ${
      criteria.total === 0
        ? 'No acceptance criteria.'
        : `${criteria.met} of ${criteria.total} acceptance criteria checked.`
    }`,
  };
}
