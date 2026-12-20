import { useMemo } from 'react';
import { Building2 } from 'lucide-react';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import {
  countNotPromotedUnder,
  isStaleWorkspaceItem,
} from '../../domain/requirements/workspaceItems';
import { useWorkspaceTickets } from './workspaceTicketsContext';

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Says that an item belongs to the workspace, not to this document
 * (workspaceItems.ts), and when what is showing is only the document's copy
 * of it: the workspace could not be reached, so it may be out of date and
 * cannot be changed.
 */
export function WorkspaceBadge({
  item,
  doc,
}: {
  item: Pick<RequirementItem, 'id' | 'workspace' | 'formerIds'>;
  /** Given, an epic also says how many of its work items were not moved. */
  doc?: RequirementsDocument;
}) {
  const tickets = useWorkspaceTickets();
  const isWorkspace = item.workspace !== undefined;
  const notMoved = useMemo(
    () => (isWorkspace && doc ? countNotPromotedUnder(doc, item.id) : 0),
    [isWorkspace, doc, item.id],
  );
  if (!item.workspace) return null;
  const removed = item.workspace.removed === true;
  const stale = isStaleWorkspaceItem(item);
  const where = tickets?.workspaceName ?? 'the workspace';
  const formerly =
    item.formerIds && item.formerIds.length > 0 ? ` Formerly ${item.formerIds.join(', ')}.` : '';
  const title = removed
    ? `${where} no longer has this: it was deleted there. Shown as this document last knew it; delete it here too, or keep it for reference.${formerly}`
    : stale
      ? `Belongs to ${where}, which cannot be reached. Shown as this document knew it on ${day(item.workspace.takenAt)}; it can be changed once the workspace can be reached.${formerly}`
      : `Belongs to ${where}. A change here shows in every document that uses it.${formerly}`;
  const left =
    notMoved > 0
      ? ` ${notMoved} work ${notMoved === 1 ? 'item' : 'items'} under it ${notMoved === 1 ? 'is' : 'are'} still this document's own, and ${notMoved === 1 ? 'counts' : 'count'} toward it all the same.`
      : '';
  return (
    <span
      className={`workspace-badge${stale ? ' workspace-badge--stale' : ''}`}
      title={title + left}
      data-workspace-item={removed ? 'removed' : stale ? 'copy' : 'live'}
    >
      <Building2 size={10} aria-hidden />
      {removed ? 'Removed from workspace' : stale ? 'Workspace, not current' : 'Workspace'}
      {notMoved > 0 && <span className="workspace-badge__left">{notMoved} not moved</span>}
    </span>
  );
}
