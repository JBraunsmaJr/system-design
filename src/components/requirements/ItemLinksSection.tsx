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

/**
 * A work item's links: its pull requests, and anything else worth a click
 * (itemLinks.ts). Pasting an address and pressing Enter adds one.
 */
export function ItemLinksSection({
  itemId,
  links,
  onChange,
}: {
  itemId: string;
  links: readonly ItemLink[] | undefined;
  /** Absent for someone who may not change the item. */
  onChange?: (links: ItemLink[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState(false);
  const list = links ?? [];
  const full = list.length >= MAX_ITEM_LINKS;

  const add = () => {
    if (!onChange || draft.trim() === '') return;
    const url = cleanLinkUrl(draft);
    if (!url || full) {
      setRefused(true);
      return;
    }
    // One already there is not added again, and is not an error either.
    onChange(withLinkAdded(list, draft));
    setDraft('');
    setRefused(false);
  };

  if (list.length === 0 && !onChange) return null;
  return (
    <div className="item-links">
      {list.length > 0 && (
        <ul className="item-links__list">
          {list.map((link) => {
            const { kind, label } = describeLink(link);
            return (
              <li key={link.id} className="item-links__link">
                {kind === 'pull-request' ? (
                  <GitPullRequest size={13} aria-hidden="true" />
                ) : (
                  <ExternalLink size={13} aria-hidden="true" />
                )}
                <a href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
                  {label}
                </a>
                {onChange && (
                  <button
                    type="button"
                    className="item-links__remove"
                    aria-label={`Remove the link ${label}`}
                    title="Remove this link"
                    onClick={() => onChange(withLinkRemoved(list, link.id))}
                  >
                    <X size={12} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {onChange && (
        <div className="item-links__add">
          <input
            className="item-links__input"
            type="url"
            inputMode="url"
            value={draft}
            placeholder="Paste a pull request or any other link"
            aria-label={`Add a link to ${itemId}`}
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
