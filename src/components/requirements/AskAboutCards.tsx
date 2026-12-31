import { useMemo } from 'react';
import { describeLink } from '../../domain/requirements/itemLinks';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { isOpen } from '../../domain/requirements/workflow';
import { useAskAbout } from '../timeline/scrum/useMergeRequests';
import { isTheWorkspaces, useItemPlace } from './itemPlaceContext';
import { useWorkspaceMergeRequests } from './mergeRequestsContext';
import { useWorkflow } from './workflowContext';

const NOBODY: RequirementItem[] = [];

/**
 * Has GitLab asked about the tickets of a list whose merge requests nothing is
 * known of, all in one go. What is known is shown as it is: there can be
 * hundreds, and each costs GitLab a few questions. Draws nothing, and is a
 * component so that an answer does not draw the whole list again.
 */
export function AskAboutCards({
  items,
  openOnly = false,
}: {
  items: readonly RequirementItem[];
  /** For a list that says nothing about the merge requests of closed ones. */
  openOnly?: boolean;
}) {
  const workflow = useWorkflow();
  const place = useItemPlace();
  const mergeRequests = useWorkspaceMergeRequests();
  const answers = mergeRequests?.isLoaded ? mergeRequests.answers : null;
  const unknown = useMemo(
    () =>
      answers
        ? items.filter(
            (item) =>
              isTheWorkspaces(item, place) &&
              (!openOnly || isOpen(workflow, item)) &&
              item.links?.some(
                (link) => describeLink(link).kind === 'pull-request' && !answers.has(link.url),
              ),
          )
        : NOBODY,
    [answers, items, place, openOnly, workflow],
  );
  useAskAbout(mergeRequests ?? undefined, unknown);
  return null;
}
