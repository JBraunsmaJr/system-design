import { createContext, useContext } from 'react';
import type { WorkspaceMarkingSource } from '../../collab/trusted/useWorkspaceMarking';
import { NO_WORKSPACE_MARKING } from '../../domain/classification/marking';

/** Outside a workspace. */
export const NO_MARKING_SOURCE: WorkspaceMarkingSource = {
  marking: NO_WORKSPACE_MARKING,
  refresh: () => Promise.resolve(NO_WORKSPACE_MARKING),
};

/** What the workspace around this marks its demos with
 * (useWorkspaceMarking.ts). */
export const WorkspaceMarkingContext = createContext<WorkspaceMarkingSource>(NO_MARKING_SOURCE);

export const useWorkspaceMarkingSource = (): WorkspaceMarkingSource =>
  useContext(WorkspaceMarkingContext);
