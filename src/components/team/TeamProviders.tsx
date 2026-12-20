import type { ReactNode } from 'react';
import type { Workflow } from '../../domain/requirements/workflow';
import { WorkflowContext } from '../requirements/workflowContext';
import { MyTeamMemberContext } from './myTeamMember';

/**
 * What the whole app reads from the open document's team without having it
 * passed down: who the person using this browser is on it, and the statuses
 * it works by.
 */
export function TeamProviders({
  myMemberId,
  workflow,
  children,
}: {
  myMemberId: string | null;
  workflow: Workflow;
  children: ReactNode;
}) {
  return (
    <MyTeamMemberContext.Provider value={myMemberId}>
      <WorkflowContext.Provider value={workflow}>{children}</WorkflowContext.Provider>
    </MyTeamMemberContext.Provider>
  );
}
