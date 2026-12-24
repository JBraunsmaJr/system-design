import { useEffect, useRef, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { copyText } from '../../common/utils/clipboard';
import { getBaseAppUrl } from '../../domain/network/sessionLink';
import { documentItemHref, workspaceItemHref } from '../../domain/requirements/itemAddress';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { type ItemPlace, useItemPlace } from './itemPlaceContext';

const SHOWN_MS = 2000;

/**
 * The link to `item`. A workspace's item is linked to in the workspace,
 * which everyone in it can open, not in whichever document it was copied
 * from; one the workspace no longer has is only in the document.
 */
function hrefOf(item: Pick<RequirementItem, 'id' | 'workspace'>, place: ItemPlace): string | null {
  const isTheWorkspaces =
    place.docId === null || (item.workspace !== undefined && item.workspace.removed !== true);
  if (isTheWorkspaces && place.workspaceId) {
    return workspaceItemHref(getBaseAppUrl(), place.workspaceId, item.id);
  }
  return place.docId
    ? documentItemHref(getBaseAppUrl(), place.docId, { itemId: item.id, commentId: null })
    : null;
}

/** Copies a link that opens the notebook on this item. */
export function CopyItemLink({
  item,
  className,
  size = 13,
}: {
  item: Pick<RequirementItem, 'id' | 'workspace'>;
  className: string;
  size?: number;
}) {
  const place = useItemPlace();
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  if (!place) return null;

  // Said before it is copied: a link others cannot open is worse than none.
  const reach = place.workspaceId
    ? 'It opens for anyone in the workspace.'
    : 'It opens only in this browser, where this document is kept.';
  const title =
    result === 'copied'
      ? 'Link copied'
      : result === 'failed'
        ? 'The browser did not allow copying'
        : `Copy a link to ${item.id}. ${reach}`;

  const copy = async () => {
    const href = hrefOf(item, place);
    setResult(href !== null && (await copyText(href)) ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setResult(null), SHOWN_MS);
  };

  return (
    <button
      type="button"
      className={className}
      onClick={() => void copy()}
      title={title}
      aria-label={result ? title : `Copy a link to ${item.id}`}
      data-copied={result ?? undefined}
    >
      {result === 'copied' ? <Check size={size} /> : <Link2 size={size} />}
    </button>
  );
}
