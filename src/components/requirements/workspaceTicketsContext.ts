import { createContext, useContext } from 'react';
import type { WorkspaceTickets } from '../../collab/trusted/useWorkspaceWork';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import { getItemType } from '../../domain/requirements/requirementsRegistry';
import { canPromote, promotableDescendants } from '../../domain/requirements/workspaceItems';

/**
 * What the open document can do with its workspace's tickets, epics
 * and objectives (useWorkspaceWork): move its own there, take a copy of the workspace's,
 * make new ones. A context for the reason the workflow is one: it is
 * wanted on a card, in a dialog and in the bulk edit bar, none of which has
 * another reason to know about the workspace.
 *
 * Null outside a workspace: nothing about workspace tickets is offered.
 */
export const WorkspaceTicketsContext = createContext<WorkspaceTickets | null>(null);

export const useWorkspaceTickets = (): WorkspaceTickets | null =>
  useContext(WorkspaceTicketsContext);

/** What is asked before items are moved to the workspace: it is one way. */
export function promoteQuestion(count: number, workspaceName: string): string {
  const what = count === 1 ? 'this item' : `these ${count} items`;
  return `Move ${what} to ${workspaceName}?\n\n${count === 1 ? 'It gets a new id' : 'They get new ids'} from the workspace, and any document there can then plan ${count === 1 ? 'it' : 'them'}. The old ${count === 1 ? 'id still finds it' : 'ids still find them'}. This cannot be undone.`;
}

/**
 * Moves items to the workspace after asking: that it is meant, and, where
 * an epic or objective among them has items left under it, whether those go too.
 */
export function promoteAfterAsking(
  tickets: WorkspaceTickets,
  doc: RequirementsDocument,
  ids: string[],
): void {
  if (ids.length === 0) return;
  if (!window.confirm(promoteQuestion(ids.length, tickets.workspaceName))) return;
  const under = promotableDescendants(doc, ids);
  const along =
    under.length > 0 &&
    window.confirm(
      `Also move the ${under.length} ${under.length === 1 ? 'item' : 'items'} under ${ids.length === 1 ? ids[0] : 'them'}?

OK moves ${under.length === 1 ? 'it' : 'them'} too. Cancel leaves ${under.length === 1 ? 'it' : 'them'} in this document, still under ${ids.length === 1 ? ids[0] : 'the same items'}.`,
    );
  void tickets.promote(along ? [...ids, ...under] : ids);
}

/** The document's own tickets, epics and objectives: everything that can be moved. */
export function allPromotable(doc: RequirementsDocument): string[] {
  return doc.items
    .filter((item) => canPromote(item, getItemType(doc, item.typeId)))
    .map((item) => item.id);
}

/**
 * Moves every ticket, epic and objective the document has to the workspace, after
 * asking once. Whether it went ahead.
 */
export function promoteAllAfterAsking(
  tickets: WorkspaceTickets,
  doc: RequirementsDocument,
): boolean {
  const ids = allPromotable(doc);
  if (ids.length === 0) return false;
  const all =
    ids.length === 1
      ? "this document's one ticket, epic or objective"
      : `all ${ids.length} of this document's tickets, epics and objectives`;
  if (
    !window.confirm(
      `Move ${all} to ${tickets.workspaceName}?

They get new ids from the workspace, and any document there can then plan them. The old ids still find them. Requirements, decisions and everything else stay in this document. This cannot be undone.`,
    )
  ) {
    return false;
  }
  void tickets.promote(ids);
  return true;
}
