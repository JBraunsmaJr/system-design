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
 * Has GitLab asked about the open tickets of a list whose merge requests nothing is
 * known of, all in one go. What is known is shown as it is: there can be
 * hundreds, and each costs GitLab a few questions. Draws nothing, and is a
 * component so that an answer does not draw the whole list again.
 */
export function AskAboutTickets({ items }: { items: readonly RequirementItem[] }) {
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
              isOpen(workflow, item) &&
              item.links?.some(
                (link) => describeLink(link).kind === 'pull-request' && !answers.has(link.url),
              ),
          )
        : NOBODY,
    [answers, items, place, workflow],
  );
  useAskAbout(mergeRequests ?? undefined, unknown);
  return null;
}
