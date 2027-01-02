import type { ReactNode } from 'react';
import { useBatches } from '../../common/hooks/useBatches';

/** How many to begin with: enough to go by, and not so many that what comes
 * after is out of sight. */
const SHOWN = 10;

/** Work listed in a marker's dialog, some of it at a time. The rest is asked
 * for, rather than added on scrolling: the dialog goes on below the list. */
export function WorkList<T>({
  label,
  items,
  children,
}: {
  label: string;
  items: readonly T[];
  /** Draws one. */
  children: (item: T) => ReactNode;
}) {
  const { limit, showMore } = useBatches(label, SHOWN);
  return (
    <>
      <ul className="milestone-detail-modal__work-list" aria-label={label}>
        {items.slice(0, limit).map(children)}
      </ul>
      {items.length > limit && (
        <button
          type="button"
          className="show-more milestone-detail-modal__more"
          aria-label={`Show more: ${label}`}
          onClick={showMore}
        >
          Show more ({(items.length - limit).toLocaleString('en-US')} left)
        </button>
      )}
    </>
  );
}
