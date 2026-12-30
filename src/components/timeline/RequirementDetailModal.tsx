import { resolveStatus } from '../../domain/requirements/workflow';
import { ItemReleaseFields } from '../requirements/ItemReleaseFields';
import { WorkspaceBadge } from '../requirements/WorkspaceBadge';
import { CopyItemLink } from '../requirements/CopyItemLink';
import { promoteAfterAsking, useWorkspaceTickets } from '../requirements/workspaceTicketsContext';
import { canPromote } from '../../domain/requirements/workspaceItems';
import { ItemLinksSection } from '../requirements/ItemLinksSection';
import { formatRetroDays, itemStatusTime } from '../../domain/timeline/retrospective';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import { describeLink } from '../../domain/requirements/itemLinks';
import { useWorkflow } from '../requirements/workflowContext';
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  X,
  ExternalLink,
  Calendar,
  Edit3,
  Check,
  Trash2,
  Diamond,
  Package,
  Flag,
  ClipboardCheck,
  Rocket,
  Snowflake,
  Building2,
} from 'lucide-react';
import { getItemType, isItemWorkable } from '../../domain/requirements/requirementsRegistry';
import { findLinkedNodes, type DiagramPath } from '../../domain/canvas/subDiagramTree';
import {
  computeSprintDateRanges,
  type ProgramIncrement,
} from '../../domain/timeline/programIncrements';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { SubDiagram } from '../../domain/canvas/types';
import type { Milestone } from '../../domain/timeline/milestones';
import {
  findMilestonesForItem,
  getMilestoneColor,
  getMilestoneTypeLabel,
} from '../../domain/timeline/milestones';
import { computeEpicInferredSchedule } from '../../domain/timeline/epicScheduling';
import { imagePlaceOf } from '../images/imagesContext';
import { RequirementBody } from '../requirements/RequirementBody';
import { LinkedDiagramsSection } from '../requirements/LinkedDiagramsSection';
import { RequirementEditor } from '../requirements/RequirementEditor';
import { CategoryPicker } from '../requirements/CategoryPicker';
import { StatusPicker } from '../requirements/StatusPicker';
import { TypePicker } from '../requirements/TypePicker';
import { SprintPicker } from '../requirements/SprintPicker';
import { RelationshipManager } from '../requirements/RelationshipManager';
import { MemberPicker } from '../team/MemberPicker';
import { ChampionPicker, InheritedChampions } from '../team/ChampionPicker';
import { canHaveChampions, resolveChampions } from '../../domain/requirements/champions';
import { WorkPriorityPicker } from '../requirements/WorkPriorityPicker';
import { ScopePicker } from '../requirements/ScopePicker';
import { hasScope } from '../../domain/requirements/scope';
import { ObjectiveFields } from '../requirements/ObjectiveFields';
import { ItemCommentsPanel } from '../requirements/comments/ItemCommentsPanel';
import { MergeRequestLines } from './scrum/MergeRequestLines';
import type { MergeRequests } from './scrum/useMergeRequests';
import type { ItemComments } from '../requirements/comments/useItemComments';
import { isObjectiveItem } from '../../domain/requirements/objectives';
import {
  hasWorkPriority,
  priorityIdOf,
  priorityPatch,
} from '../../domain/requirements/workPriority';
import { PointsPicker } from '../team/PointsPicker';
import { BaseModal } from '../../common/components/modal/BaseModal';
import type { TeamDocument } from '../../domain/timeline/teamTypes';

interface RequirementDetailModalProps {
  item: RequirementItem;
  doc: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  milestones?: Milestone[];
  team?: TeamDocument;
  diagramRoot?: SubDiagram;
  onNavigateToNode?: (path: DiagramPath, nodeId: string) => void;
  onCreateLinkedNode?: (itemId: string, label: string) => void;
  onClose: () => void;
  onUpdateItem?: (id: string, patch: Partial<RequirementItem>) => void;
  onConvertItemType?: (id: string, newTypeId: string) => void;
  onDeleteItem?: (id: string) => void;
  onNavigateToRequirement?: (itemId: string) => void;
  onSelectItem?: (itemId: string) => void;
  onSelectMilestone?: (milestoneId: string) => void;
  onCreateAndAssignCategory?: (itemId: string, label: string) => void;
  onDeleteCategory?: (categoryId: string) => void;
  onAddRelationship?: (typeId: string, fromItemId: string, toItemId: string) => string | null;
  onDeleteRelationship?: (relationshipId: string) => void;
  /** What people said about the items. Left out, none are shown. */
  comments?: ItemComments;
  /** What GitLab says about its merge requests, in a workspace. */
  mergeRequests?: MergeRequests;
}

export function RequirementDetailModal({
  item,
  doc,
  programIncrements,
  milestones = [],
  team,
  diagramRoot,
  onNavigateToNode,
  onCreateLinkedNode,
  onClose,
  onUpdateItem,
  onConvertItemType,
  onDeleteItem,
  onNavigateToRequirement,
  onSelectItem,
  onSelectMilestone,
  onCreateAndAssignCategory,
  onDeleteCategory,
  onAddRelationship,
  onDeleteRelationship,
  comments,
  mergeRequests,
}: RequirementDetailModalProps) {
  const workflow = useWorkflow();
  const workspaceTickets = useWorkspaceTickets();
  const [openedAt] = useState(() => Date.now());
  const spent = itemStatusTime(item, team ?? EMPTY_TEAM_DOCUMENT, openedAt);
  const [isEditing, setIsEditing] = useState(false);

  // GitLab is asked when the ticket is opened, and again when a link is added.
  const requestUrls = (item.links ?? [])
    .filter((link) => describeLink(link).kind === 'pull-request')
    .map((link) => link.url)
    .join(' ');
  // Said when the last to move it was GitLab, so nobody wonders who did.
  const lastMove = item.history?.findLast((entry) => entry.field === 'status');
  const movedByGitlab =
    lastMove?.by?.id === 'gitlab' && typeof lastMove.to === 'string' ? lastMove : null;
  const checkMergeRequests = mergeRequests?.check;
  useEffect(() => {
    if (requestUrls !== '') checkMergeRequests?.([item.id]);
  }, [checkMergeRequests, requestUrls, item.id]);

  // Close edit mode on Escape
  useEffect(() => {
    if (!isEditing) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsEditing(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEditing]);

  const type = getItemType(doc, item.typeId);
  const linkedNodes = useMemo(
    () => (diagramRoot ? findLinkedNodes(diagramRoot, item.id) : []),
    [diagramRoot, item.id],
  );
  const category = item.categoryId
    ? doc.categories.find((c) => c.id === item.categoryId)
    : undefined;

  const isEpic = item.typeId === 'epic' || item.typeId.toLowerCase().includes('epic');
  // Anything beneath a championed epic shows whose feature it is.
  const inheritedChampions = useMemo(() => {
    const found = resolveChampions(doc).get(item.id);
    return found?.inherited ? found : null;
  }, [doc, item.id]);
  const epicSchedule = useMemo(() => {
    return computeEpicInferredSchedule(item.id, doc, programIncrements, milestones, workflow);
  }, [item.id, doc, programIncrements, milestones, workflow]);

  const linkedMilestones = useMemo(() => {
    return findMilestonesForItem(milestones, item.id);
  }, [milestones, item.id]);

  // Find the PI and sprint information for this item
  let sprintInfo:
    { piName: string; sprintName: string; startDate?: string; endDate?: string } | undefined;
  if (item.sprintId) {
    for (const pi of programIncrements) {
      const sprint = pi.sprints.find((s) => s.id === item.sprintId);
      if (sprint) {
        const ranges = computeSprintDateRanges(pi);
        const range = ranges.find((r) => r.sprintId === sprint.id);
        sprintInfo = {
          piName: pi.name,
          sprintName: sprint.name,
          startDate: range?.startDate,
          endDate: range?.endDate,
        };
        break;
      }
    }
  }

  const renderMilestoneIcon = (t: string) => {
    switch (t) {
      case 'release':
        return <Package size={13} />;
      case 'deadline':
        return <Flag size={13} />;
      case 'review':
        return <ClipboardCheck size={13} />;
      case 'launch':
        return <Rocket size={13} />;
      case 'code-freeze':
        return <Snowflake size={13} />;
      default:
        return <Diamond size={13} />;
    }
  };

  const handleNavigateRef = useCallback(
    (targetId: string) => {
      const exists = doc.items.some((i) => i.id === targetId);
      if (exists && onSelectItem) {
        onSelectItem(targetId);
      } else if (onNavigateToRequirement) {
        onClose();
        onNavigateToRequirement(targetId);
      }
    },
    [doc.items, onSelectItem, onNavigateToRequirement, onClose],
  );

  const hasPlanningFields =
    hasWorkPriority(doc, item) ||
    hasScope(doc, item) ||
    canHaveChampions(doc, item) ||
    inheritedChampions !== null;

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      ariaLabel={`Requirement ${item.id}: ${item.title || 'Details'}`}
      className="requirement-detail-modal"
      padding={0}
      closeOnEscape={!isEditing}
      width={window.innerWidth >= 1200 ? 1200 : window.innerWidth * 0.8}
    >
      <div className="requirement-detail-modal__header">
        <div className="requirement-detail-modal__tags">
          <span
            className="requirement-detail-modal__id"
            style={{
              color: type?.color ?? 'var(--chrome-text)',
              borderColor: `${type?.color ?? 'var(--chrome-border)'}88`,
              background: `${type?.color ?? 'var(--chrome-border)'}15`,
            }}
          >
            {item.id}
          </span>
          <WorkspaceBadge item={item} doc={doc} />
          {onUpdateItem ? (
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
          ) : (
            type && <span className="requirement-detail-modal__type-label">{type.label}</span>
          )}
          {onUpdateItem ? (
            <CategoryPicker
              doc={doc}
              categoryId={item.categoryId}
              onAssign={(categoryId) => onUpdateItem(item.id, { categoryId })}
              onCreateAndAssign={(label) => onCreateAndAssignCategory?.(item.id, label)}
              onClear={() => onUpdateItem(item.id, { categoryId: undefined })}
              onDelete={onDeleteCategory}
            />
          ) : (
            category && (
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
            )
          )}
        </div>

        <div className="requirement-detail-modal__actions">
          <CopyItemLink item={item} className="requirement-detail-modal__action-btn" size={14} />
          {onNavigateToRequirement && (
            <button
              type="button"
              className="requirement-detail-modal__action-btn"
              onClick={() => {
                onClose();
                onNavigateToRequirement(item.id);
              }}
              title="Open in Requirements view"
              aria-label="Open in Requirements view"
            >
              <ExternalLink size={14} />
            </button>
          )}
          {workspaceTickets?.editable && canPromote(item, type) && (
            <button
              type="button"
              className="requirement-detail-modal__action-btn"
              onClick={() => {
                promoteAfterAsking(workspaceTickets, doc, [item.id]);
                onClose();
              }}
              title={`Move ${item.id} to ${workspaceTickets.workspaceName}`}
              aria-label={`Move ${item.id} to the workspace`}
            >
              <Building2 size={14} />
            </button>
          )}
          {onDeleteItem && (
            <button
              type="button"
              className="requirement-detail-modal__action-btn requirement-detail-modal__action-btn--delete"
              onClick={() => {
                onDeleteItem(item.id);
                onClose();
              }}
              title={`Delete ${item.id}`}
              aria-label={`Delete ${item.id}`}
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            className="requirement-detail-modal__action-btn"
            onClick={onClose}
            title="Close modal (Esc)"
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {sprintInfo && !onUpdateItem && (
        <div className="requirement-detail-modal__sprint-info">
          <Calendar size={13} />
          <span>
            <strong>{sprintInfo.piName}</strong> › {sprintInfo.sprintName}
            {sprintInfo.startDate && sprintInfo.endDate && (
              <span className="requirement-detail-modal__dates">
                {' '}
                ({sprintInfo.startDate} → {sprintInfo.endDate})
              </span>
            )}
          </span>
        </div>
      )}

      {isEpic && (
        <div
          className="requirement-detail-modal__sprint-info"
          style={{
            backgroundColor: 'rgba(139, 92, 246, 0.1)',
            borderColor: 'rgba(139, 92, 246, 0.3)',
          }}
        >
          <Calendar size={13} style={{ color: '#8b5cf6' }} />
          <span>
            <strong style={{ color: '#8b5cf6' }}>Inferred Schedule:</strong>{' '}
            {epicSchedule.startDate ? (
              <>
                {epicSchedule.startDate} →{' '}
                {epicSchedule.endDate ? (
                  epicSchedule.endDate
                ) : (
                  <span style={{ color: '#f59e0b' }}>
                    Open-ended ({epicSchedule.unscheduledChildrenCount} unscheduled)
                  </span>
                )}
              </>
            ) : (
              <span style={{ color: 'var(--chrome-text-dim)' }}>
                Unscheduled (0 child items scheduled)
              </span>
            )}
            {' • '}
            <strong>
              {epicSchedule.scheduledChildrenCount}/{epicSchedule.totalChildrenCount}
            </strong>{' '}
            scheduled
            {' • '}
            <strong>{epicSchedule.completedChildrenCount}</strong> done
            {' • '}
            <strong>{epicSchedule.totalPoints}</strong> pts
          </span>
        </div>
      )}

      <div className="requirement-detail-modal__body">
        {onUpdateItem ? (
          <input
            id="requirement-detail-title"
            className="requirement-detail-modal__title-input"
            value={item.title}
            placeholder="Requirement Title"
            onChange={(e) => onUpdateItem(item.id, { title: e.target.value })}
          />
        ) : (
          <h2 id="requirement-detail-title" className="requirement-detail-modal__title">
            {item.title || 'Untitled Requirement'}
          </h2>
        )}

        {/* What is set on it, beneath the title as the Requirements view has
            it: the header says only what the item is. */}
        {onUpdateItem && (isItemWorkable(doc, item) || hasPlanningFields) && (
          <div className="requirement-item__pickers requirement-detail-modal__pickers">
            {onUpdateItem && isItemWorkable(doc, item) && (
              <StatusPicker
                status={item.status}
                onChange={(status) => onUpdateItem(item.id, { status })}
              />
            )}
            {onUpdateItem && hasWorkPriority(doc, item) && (
              <WorkPriorityPicker
                team={team}
                priorityId={priorityIdOf(item)}
                onChange={(levelId) => onUpdateItem(item.id, priorityPatch(levelId))}
              />
            )}
            {onUpdateItem && hasScope(doc, item) && (
              <ScopePicker
                doc={doc}
                item={item}
                withNote
                onChange={(patch) => onUpdateItem(item.id, patch)}
              />
            )}
            {onUpdateItem && isItemWorkable(doc, item) && (
              <SprintPicker
                programIncrements={programIncrements}
                sprintId={item.sprintId}
                onAssign={(sprintId) => onUpdateItem(item.id, { sprintId })}
                onClear={() => onUpdateItem(item.id, { sprintId: undefined })}
              />
            )}

            <ItemReleaseFields doc={doc} item={item} onUpdateItem={onUpdateItem} />

            {team && onUpdateItem && isItemWorkable(doc, item) && (
              <MemberPicker
                team={team}
                assigneeId={item.assigneeId}
                onAssign={(assigneeId) => onUpdateItem(item.id, { assigneeId })}
                onClear={() => onUpdateItem(item.id, { assigneeId: undefined })}
              />
            )}

            {onUpdateItem && isItemWorkable(doc, item) && (
              <PointsPicker
                points={item.points}
                onChange={(points) => onUpdateItem(item.id, { points })}
              />
            )}

            {team && onUpdateItem && canHaveChampions(doc, item) && (
              <ChampionPicker
                team={team}
                championIds={item.championIds}
                onChange={(championIds) => onUpdateItem(item.id, { championIds })}
              />
            )}
            {team && inheritedChampions && (
              <InheritedChampions
                team={team}
                championIds={inheritedChampions.championIds}
                fromEpicIds={inheritedChampions.fromEpicIds}
              />
            )}
          </div>
        )}

        {onUpdateItem && isObjectiveItem(doc, item) && (
          <ObjectiveFields
            item={item}
            programIncrements={programIncrements}
            onUpdateItem={onUpdateItem}
          />
        )}

        <div className="requirement-detail-modal__desc-header">
          <span className="requirement-detail-modal__desc-label">Description</span>
          {onUpdateItem && (
            <button
              type="button"
              className="requirement-detail-modal__edit-toggle"
              onClick={() => setIsEditing(!isEditing)}
            >
              {isEditing ? (
                <>
                  <Check size={12} />
                  <span>Done</span>
                </>
              ) : (
                <>
                  <Edit3 size={12} />
                  <span>Edit</span>
                </>
              )}
            </button>
          )}
        </div>

        <div className="requirement-detail-modal__desc-content">
          {isEditing && onUpdateItem ? (
            <RequirementEditor
              value={item.body}
              onChange={(body) => onUpdateItem(item.id, { body })}
              typeId={item.typeId}
              imagePlace={imagePlaceOf(item)}
              onDone={() => setIsEditing(false)}
              doc={doc}
              autoFocus
              placeholder="Write a description... type # to reference another item"
            />
          ) : (
            <div
              className="requirement-detail-modal__body-wrap"
              onDoubleClick={() => onUpdateItem && setIsEditing(true)}
            >
              <RequirementBody
                text={item.body}
                imagePlace={imagePlaceOf(item)}
                doc={doc}
                onNavigateToItem={handleNavigateRef}
              />
            </div>
          )}
        </div>

        {onUpdateItem && onAddRelationship && onDeleteRelationship && (
          <div className="requirement-detail-modal__relationships">
            <span className="requirement-detail-modal__desc-label">Relationships</span>
            <RelationshipManager
              itemId={item.id}
              doc={doc}
              onAddRelationship={onAddRelationship}
              onDeleteRelationship={onDeleteRelationship}
              onNavigateToItem={handleNavigateRef}
            />
          </div>
        )}
        {diagramRoot && (
          <LinkedDiagramsSection
            itemId={item.id}
            itemTitle={item.title}
            linkedNodes={linkedNodes}
            onNavigateToNode={(nodePath, nodeId) => {
              onClose();
              onNavigateToNode?.(nodePath, nodeId);
            }}
            onCreateLinkedNode={(itemId, label) => {
              onClose();
              onCreateLinkedNode?.(itemId, label);
            }}
          />
        )}

        {linkedMilestones.length > 0 && (
          <div className="requirement-detail-modal__section" style={{ marginTop: '16px' }}>
            <span className="requirement-detail-modal__desc-label">Linked Markers</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
              {linkedMilestones.map((m) => {
                const mColor = getMilestoneColor(m);
                const mLabel = getMilestoneTypeLabel(m.type);
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="pi-board-column__milestone-pill"
                    style={{ borderColor: mColor, color: mColor }}
                    onClick={() => {
                      if (onSelectMilestone) {
                        onClose();
                        onSelectMilestone(m.id);
                      }
                    }}
                    title={`${mLabel}: ${m.name} • Scheduled: ${m.scheduledAt}`}
                  >
                    <span className="pi-board-column__milestone-shape">◆</span>
                    <span>{renderMilestoneIcon(m.type)}</span>
                    <span className="pi-board-column__milestone-name">{m.name}</span>
                    <span style={{ opacity: 0.8, fontSize: '11px' }}>({m.scheduledAt})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isItemWorkable(doc, item) && (
          <div className="requirement-detail-modal__section" style={{ marginTop: '16px' }}>
            <span className="requirement-detail-modal__desc-label">Pull requests and links</span>
            <ItemLinksSection
              itemId={item.id}
              links={item.links}
              onChange={onUpdateItem ? (links) => onUpdateItem(item.id, { links }) : undefined}
            />
          </div>
        )}

        {mergeRequests?.connected && requestUrls !== '' && (
          <div className="requirement-detail-modal__section" style={{ marginTop: '16px' }}>
            <span className="requirement-detail-modal__desc-label">Merge requests in GitLab</span>
            {mergeRequests.problem && (
              <p className="scrum-issue scrum-issue--wait">{mergeRequests.problem}</p>
            )}
            <MergeRequestLines
              links={(item.links ?? []).filter((link) => mergeRequests.answers.has(link.url))}
              answers={mergeRequests.answers}
              isLinkedByTitle={(url) => mergeRequests.isLinkedByTitle(item.id, url)}
            />
            {movedByGitlab && (
              <p className="merge-requests__moved">
                {movedByGitlab.by!.name} moved this to{' '}
                {resolveStatus(workflow, movedByGitlab.to as string).label} on{' '}
                {new Date(movedByGitlab.at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}
                .
              </p>
            )}
          </div>
        )}

        {spent.time.length > 0 && (
          <div className="requirement-detail-modal__section" style={{ marginTop: '16px' }}>
            <span className="requirement-detail-modal__desc-label">Time in each status</span>
            <div className="item-history">
              <span>
                {spent.time
                  .map((entry) => `${entry.status.label} ${formatRetroDays(entry.days)}d`)
                  .join(' · ')}
                {spent.returns > 0 &&
                  ` · sent back ${spent.returns === 1 ? 'once' : `${spent.returns} times`}`}
              </span>
              <span>Working days, since changes to this item began being recorded.</span>
            </div>
          </div>
        )}

        {comments && (
          <div className="requirement-detail-modal__section" style={{ marginTop: '16px' }}>
            <span className="requirement-detail-modal__desc-label">Comments</span>
            <ItemCommentsPanel
              itemId={item.id}
              comments={comments}
              imagePlace={imagePlaceOf(item)}
            />
          </div>
        )}
      </div>
    </BaseModal>
  );
}
