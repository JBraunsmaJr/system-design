import { CanEditContext } from '../requirements/canEditContext';
import { type DocumentDemos, DocumentDemosContext } from '../requirements/documentDemosContext';
import { type ItemPlace, ItemPlaceContext } from '../requirements/itemPlaceContext';
import type { Milestone } from '../../domain/timeline/milestones';
import { MarkersContext } from '../requirements/releasesContext';
import type { ReactNode } from 'react';
import type { Workflow } from '../../domain/requirements/workflow';
import { WorkflowContext } from '../requirements/workflowContext';
import { WorkspaceTicketsContext } from '../requirements/workspaceTicketsContext';
import type { WorkspaceMarkingSource } from '../../collab/trusted/useWorkspaceMarking';
import {
  NO_MARKING_SOURCE,
  WorkspaceMarkingContext,
} from '../classification/workspaceMarkingContext';
import type { ItemTemplate } from '../../domain/requirements/itemTemplates';
import { ItemTemplatesContext, NO_TEMPLATES } from '../requirements/itemTemplatesContext';
import type { WorkspaceTickets } from '../../collab/trusted/useWorkspaceWork';
import type { ImageLibrary } from '../../collab/trusted/imageLibrary';
import { ImagesContext } from '../images/imagesContext';
import { SecurityContext, type SecuritySource } from '../security/securityContext';
import { MyTeamMemberContext } from './myTeamMember';
import { MergeRequestsContext } from '../requirements/mergeRequestsContext';
import type { MergeRequests } from '../timeline/scrum/useMergeRequests';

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
  itemPlace = null,
  itemTemplates = NO_TEMPLATES,
  images = null,
  mergeRequests = null,
  canEdit = true,
  marking = NO_MARKING_SOURCE,
  security = null,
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
  /** Where the items live, for links to them. Must be stable. */
  itemPlace?: ItemPlace | null;
  /** The text the team's items start with. */
  itemTemplates?: readonly ItemTemplate[];
  /** Where the images its text shows are found. Must be stable. */
  images?: ImageLibrary | null;
  /** What GitLab says about the tickets' merge requests, in a workspace. */
  mergeRequests?: MergeRequests | null;
  /** Whether the person may change what is shown. */
  canEdit?: boolean;
  /** What the workspace marks its demos with; left out outside one. */
  marking?: WorkspaceMarkingSource;
  /** The workspace's security record; left out outside one. */
  security?: SecuritySource | null;
  children: ReactNode;
}) {
  return (
    <MyTeamMemberContext.Provider value={myMemberId}>
      <WorkflowContext.Provider value={workflow}>
        <WorkspaceTicketsContext.Provider value={workspaceTickets}>
          <MarkersContext.Provider value={markers}>
            <DocumentDemosContext.Provider value={demos}>
              <ItemPlaceContext.Provider value={itemPlace}>
                <ItemTemplatesContext.Provider value={itemTemplates}>
                  <ImagesContext.Provider value={images}>
                    <MergeRequestsContext.Provider value={mergeRequests}>
                      <WorkspaceMarkingContext.Provider value={marking}>
                        <CanEditContext.Provider value={canEdit}>
                          <SecurityContext.Provider value={security}>
                            {children}
                          </SecurityContext.Provider>
                        </CanEditContext.Provider>
                      </WorkspaceMarkingContext.Provider>
                    </MergeRequestsContext.Provider>
                  </ImagesContext.Provider>
                </ItemTemplatesContext.Provider>
              </ItemPlaceContext.Provider>
            </DocumentDemosContext.Provider>
          </MarkersContext.Provider>
        </WorkspaceTicketsContext.Provider>
      </WorkflowContext.Provider>
    </MyTeamMemberContext.Provider>
  );
}
