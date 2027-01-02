import { type ReactNode, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/**
 * A part of a dialog in a box of its own, opened and closed by its header.
 * The header says what is in it, so that it need not be opened to know. What
 * must not be missed goes outside it.
 */
export function CollapsibleSection({
  title,
  summary,
  isWarning,
  actions,
  startsOpen = false,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary?: ReactNode;
  /** There is something in it to deal with. */
  isWarning?: boolean;
  /** Buttons at the end of the header, there whether it is open or not. */
  actions?: ReactNode;
  startsOpen?: boolean;
  /** With `onToggle`, for when something else opens it too. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(startsOpen);
  const bodyId = useId();
  const isOpen = open ?? ownOpen;
  return (
    <section className="collapsible-section" data-section={title}>
      <div className="collapsible-section__header">
        <h4 className="collapsible-section__heading">
          <button
            type="button"
            className="collapsible-section__toggle"
            aria-expanded={isOpen}
            aria-controls={isOpen ? bodyId : undefined}
            onClick={() => (onToggle ?? setOwnOpen)(!isOpen)}
          >
            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span className="collapsible-section__title">{title}</span>
            {summary && (
              <span
                className={`collapsible-section__summary${
                  isWarning ? ' collapsible-section__summary--warning' : ''
                }`}
              >
                {summary}
              </span>
            )}
          </button>
        </h4>
        {actions}
      </div>
      {isOpen && (
        <div id={bodyId} className="collapsible-section__body">
          {children}
        </div>
      )}
    </section>
  );
}
