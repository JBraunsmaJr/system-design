import { useEffect } from 'react';
import { describeLink } from '../../domain/requirements/itemLinks';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { hasMergeRequest } from '../../domain/timeline/boardMergeRequests';
import type { MergeRequests } from '../timeline/scrum/useMergeRequests';
import { isTheWorkspaces, useItemPlace } from './itemPlaceContext';
import { useWorkspaceMergeRequests } from './mergeRequestsContext';

/**
 * GitLab, for a ticket that has a merge request. Null for one that is not
 * the workspace's, or where there is no GitLab to ask. With `asks`, showing
 * the ticket has GitLab asked about it, and again when it gains a link.
 */
export function useItemMergeRequests(item: RequirementItem, asks = false): MergeRequests | null {
  const place = useItemPlace();
  const mergeRequests = useWorkspaceMergeRequests();
  const isShown = isTheWorkspaces(item, place) && hasMergeRequest(item);
  const requestUrls = (item.links ?? [])
    .filter((link) => describeLink(link).kind === 'pull-request')
    .map((link) => link.url)
    .join(' ');
  const check = mergeRequests?.check;
  useEffect(() => {
    if (asks && isShown && requestUrls !== '') check?.([item.id]);
  }, [asks, isShown, check, requestUrls, item.id]);
  return mergeRequests?.connected && isShown ? mergeRequests : null;
}
