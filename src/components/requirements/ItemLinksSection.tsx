import { useState } from 'react';
import { ExternalLink, GitPullRequest, X } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import {
  cleanLinkUrl,
  describeLink,
  type ItemLink,
  MAX_ITEM_LINKS,
  withLinkAdded,
  withLinkRemoved,
} from '../../domain/requirements/itemLinks';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { resolveStatus } from '../../domain/requirements/workflow';
import { GitlabStatus } from '../timeline/scrum/GitlabStatus';
import { MergeRequestState } from '../timeline/scrum/MergeRequestLines';
import { useCanEdit } from './canEditContext';
import { useItemMergeRequests } from './useItemMergeRequests';
import { useWorkflow } from './workflowContext';

/** Said when the last to move a ticket was GitLab, so nobody wonders who
 * did. */
function MovedByGitlab({ item }: { item: RequirementItem }) {
  const workflow = useWorkflow();
  const last = item.history?.findLast((entry) => entry.field === 'status');
  if (last?.by?.id !== 'gitlab' || typeof last.to !== 'string') return null;
  return (
    <p className="merge-requests__moved">
      {last.by.name} moved this to {resolveStatus(workflow, last.to).label} on{' '}
      {new Date(last.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.
    </p>
  );
}

/**
 * A work item's links: its merge requests, and anything else worth a click
 * (itemLinks.ts). Pasting an address and pressing Enter adds one. On a
 * workspace's ticket, each merge request says what it is waiting for.
 */
export function ItemLinksSection({
  item,
  onChange,
  asks = true,
}: {
  item: RequirementItem;
  /** Left out where the item cannot be changed. */
  onChange?: (links: ItemLink[]) => void;
  /** Whether showing it has GitLab asked, and says how long ago that was.
   * Not for one of a list of cards, which are asked about together
   * (AskAboutCards). */
  asks?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState(false);
  const canEdit = useCanEdit();
  const change = canEdit ? onChange : undefined;
  const mergeRequests = useItemMergeRequests(item, asks);
  const list = item.links ?? [];
  const full = list.length >= MAX_ITEM_LINKS;

  const add = () => {
    if (!change || draft.trim() === '') return;
    const url = cleanLinkUrl(draft);
    if (!url || full) {
      setRefused(true);
      return;
    }
    // One already there is not added again, and is not an error either.
    change(withLinkAdded(list, draft));
    setDraft('');
    setRefused(false);
  };

  if (list.length === 0 && !change) return <p className="item-links__none">None yet.</p>;
  return (
    <div className="item-links">
      {list.length > 0 && (
        <ul className="item-links__list">
          {list.map((link) => {
            const { kind, label } = describeLink(link);
            const answer = mergeRequests?.answers.get(link.url);
            return (
              <li key={link.id}>
                <div className="item-links__link">
                  {kind === 'pull-request' ? (
                    <GitPullRequest size={13} aria-hidden="true" />
                  ) : (
                    <ExternalLink size={13} aria-hidden="true" />
                  )}
                  <a href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
                    {label}
                  </a>
                  {change && (
                    <button
                      type="button"
                      className="item-links__remove"
                      aria-label={`Remove the link ${label}`}
                      title="Remove this link"
                      onClick={() => change(withLinkRemoved(list, link.id))}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                {answer && (
                  <div className="item-links__state">
                    <MergeRequestState answer={answer} />
                    {mergeRequests!.isLinkedByTitle(item.id, link.url) && (
                      <span className="merge-requests__state">Linked by its title</span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {mergeRequests && <MovedByGitlab item={item} />}
      {mergeRequests && asks && <GitlabStatus mergeRequests={mergeRequests} items={[item]} />}
      {change && (
        <div className="item-links__add">
          <input
            className="item-links__input"
            type="url"
            inputMode="url"
            value={draft}
            placeholder="Paste a merge request or any other link"
            aria-label={`Add a link to ${item.id}`}
            aria-invalid={refused}
            onChange={(event) => {
              setDraft(event.target.value);
              setRefused(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button variant="secondary" size="sm" onClick={add} disabled={draft.trim() === ''}>
            Add link
          </Button>
        </div>
      )}
      {refused && (
        <p className="item-links__error" role="alert">
          {full
            ? `An item holds up to ${MAX_ITEM_LINKS} links.`
            : 'That is not a web address. A link starts with https://.'}
        </p>
      )}
    </div>
  );
}
