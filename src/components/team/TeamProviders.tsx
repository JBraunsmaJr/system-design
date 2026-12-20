import { type DocumentDemos, DocumentDemosContext } from '../requirements/documentDemosContext';
import type { Milestone } from '../../domain/timeline/milestones';
import { MarkersContext } from '../requirements/releasesContext';
import type { ReactNode } from 'react';
import type { Workflow } from '../../domain/requirements/workflow';
import { WorkflowContext } from '../requirements/workflowContext';
import { WorkspaceTicketsContext } from '../requirements/workspaceTicketsContext';
import type { WorkspaceTickets } from '../../collab/trusted/useWorkspaceWork';
import { MyTeamMemberContext } from './myTeamMember';

const NO_MARKERS: readonly Milestone[] = [];

/**
 * What the whole app reads from the open document's team without having it
 * passed down: who the person using this browser is on it, and the statuses
 * it works by.
 */
export function TeamProviders({
  myMemberId,
  workflow,
  workspaceTickets = null,
  markers = NO_MARKERS,
  demos = null,
  children,
}: {
  myMemberId: string | null;
  workflow: Workflow;
  /** What the document can do with its workspace's tickets, if it is in one. */
  workspaceTickets?: WorkspaceTickets | null;
  /** The markers of the plan it works by, for its releases. */
  markers?: readonly Milestone[];
  /** The document's demos, for a release's demo outline to link to. */
  demos?: DocumentDemos | null;
  children: ReactNode;
}) {
  return (
    <MyTeamMemberContext.Provider value={myMemberId}>
      <WorkflowContext.Provider value={workflow}>
        <WorkspaceTicketsContext.Provider value={workspaceTickets}>
          <MarkersContext.Provider value={markers}>
            <DocumentDemosContext.Provider value={demos}>{children}</DocumentDemosContext.Provider>
          </MarkersContext.Provider>
        </WorkspaceTicketsContext.Provider>
      </WorkflowContext.Provider>
    </MyTeamMemberContext.Provider>
  );
}
