import { createContext, useContext } from 'react';
import type { MergeRequests } from '../timeline/scrum/useMergeRequests';

/**
 * What GitLab says about the merge requests on the workspace's tickets
 * (useMergeRequests). A context for the reason the workflow is one: it is
 * wanted wherever a ticket is shown.
 *
 * Null outside a workspace: a ticket's links are only links.
 */
export const MergeRequestsContext = createContext<MergeRequests | null>(null);

export const useWorkspaceMergeRequests = (): MergeRequests | null =>
  useContext(MergeRequestsContext);
