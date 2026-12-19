import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import type { FilterMenuOption } from '../../domain/requirements/requirementsFilterOptions';

interface FilterMenuProps {
  label: string;
  options: FilterMenuOption[];
  selected: readonly string[];
  onToggle: (value: string) => void;
  onClear: () => void;
  /** Shown instead of the list when there's nothing to pick from. */
  emptyText?: string;
  /** What the button reads with nothing checked. */
  anyText?: string;
  /** One choice at a time: picking an option closes the menu. The caller
   * still owns what a pick means (`selected` has one value or none). */
  single?: boolean;
  /** The line under the list that unchecks everything. `null` leaves it
   * out, for a choice that cannot be empty. */
  clearText?: string | null;
}

const DROPDOWN_WIDTH = 230;

/**
 * One filter dimension as a button that opens a checklist. The button
 * names what's chosen ("Status: To Do", "Sprint: 3 selected"), so the
 * whole filter can be read off the bar without opening anything. Same
 * portal + flip positioning as the item pickers.
 */
export function FilterMenu({
  label,
  options,
  selected,
  onToggle,
  onClear,
  emptyText = 'Nothing to filter by yet.',
  anyText = 'Any',
  single = false,
  clearText,
}: FilterMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const { position } = usePositionedDropdown({ triggerRef, dropdownRef, isOpen });
  useOutsideClick({
    refs: [triggerRef, dropdownRef],
    isOpen,
    onClose: () => setIsOpen(false),
  });

  const chosen = options.filter((o) => selected.includes(o.value));
  // A value can be selected without being offered any more (a deleted
  // sprint, a tag no item has now) - still counted, so it can be cleared.
  const count = selected.length;
  const summary =
    count === 0
      ? anyText
      : count === 1 && chosen.length === 1
        ? chosen[0].label
        : `${count} selected`;

  return (
    <div className="filter-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`filter-menu__trigger${count > 0 ? ' is-active' : ''}`}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={`Filter by ${label.toLowerCase()}: ${summary}`}
      >
        <span className="filter-menu__label">{label}:</span>
        <span className="filter-menu__summary">{summary}</span>
        <ChevronDown size={11} className="filter-menu__chevron" />
      </button>
      {isOpen &&
        position &&
        createPortal(
          <div
            ref={dropdownRef}
            className="filter-menu__dropdown"
            role="group"
            aria-label={`Filter by ${label.toLowerCase()}`}
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              width: DROPDOWN_WIDTH,
            }}
          >
            {options.length === 0 ? (
              <p className="filter-menu__empty">{emptyText}</p>
            ) : (
              <div className="filter-menu__options">
                {options.map((option) => {
                  const isOn = selected.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role={single ? 'menuitemradio' : 'menuitemcheckbox'}
                      aria-checked={isOn}
                      className={`filter-menu__option${isOn ? ' is-selected' : ''}`}
                      onClick={() => {
                        onToggle(option.value);
                        if (single) setIsOpen(false);
                      }}
                    >
                      <span className="filter-menu__check" aria-hidden>
                        {isOn && <Check size={11} />}
                      </span>
                      {option.color && (
                        <span
                          className="filter-menu__swatch"
                          style={{ background: option.color }}
                          aria-hidden
                        />
                      )}
                      <span className="filter-menu__option-text">
                        <span className="filter-menu__option-label" title={option.label}>
                          {option.label}
                        </span>
                        {option.detail && (
                          <span className="filter-menu__option-detail">{option.detail}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {count > 0 && clearText !== null && (
              <button
                type="button"
                className="filter-menu__clear"
                onClick={() => {
                  onClear();
                  if (single) setIsOpen(false);
                }}
              >
                {clearText ?? `Clear ${label.toLowerCase()} filter`}
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
