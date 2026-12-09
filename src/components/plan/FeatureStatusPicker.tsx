import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  TriangleAlert,
} from 'lucide-react';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';
import { todayISO } from '../../domain/timeline/programIncrements';
import {
  FEATURE_STATUS_LABELS,
  type FeatureHealth,
  type FeatureStatus,
} from '../../domain/timeline/featureHealth';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';

const FEATURE_STATUS_ICONS: Record<FeatureStatus, typeof CircleAlert> = {
  'off-track': CircleAlert,
  'at-risk': TriangleAlert,
  'on-track': CircleCheck,
  done: CircleCheck,
  'no-work': CircleDashed,
};

/** The statuses a champion can state, best first. */
const STATABLE = ['on-track', 'at-risk', 'off-track'] as const;
const MENU_WIDTH = 260;
const NOTE_MAX_LENGTH = 200;

/** A feature's status, as a pill. */
export function FeatureStatusPill({ status }: { status: FeatureStatus }) {
  const Icon = FEATURE_STATUS_ICONS[status];
  return (
    <span className={`feature-status feature-status--${status}`}>
      <Icon size={13} aria-hidden="true" />
      {FEATURE_STATUS_LABELS[status]}
    </span>
  );
}

/**
 * A feature's status, and the way to state a different one.
 *
 * The status is worked out from the plan (see featureHealth.ts). A champion
 * who knows something the plan does not - the blocker is being lifted today,
 * the estimate is wrong - can state the status instead, with a note saying
 * why. Choosing "Calculated" goes back to what the plan works out to.
 */
export function FeatureStatusPicker({
  feature,
  onUpdateItem,
}: {
  feature: FeatureHealth;
  onUpdateItem: (id: string, patch: Partial<RequirementItem>) => void;
}) {
  const { epic, status, calculated, stated } = feature;
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { position: menuPos } = usePositionedDropdown({
    triggerRef,
    dropdownRef: menuRef,
    isOpen,
  });
  useOutsideClick({ refs: [triggerRef, menuRef], isOpen, onClose: () => setIsOpen(false) });
  const Icon = FEATURE_STATUS_ICONS[status];
  const label = stated
    ? `${FEATURE_STATUS_LABELS[status]}, set by hand. Change status`
    : `${FEATURE_STATUS_LABELS[status]}, calculated from the plan. Change status`;

  const state = (next: (typeof STATABLE)[number] | null) => {
    onUpdateItem(
      epic.id,
      next === null
        ? { featureStatus: undefined, featureStatusNote: undefined, featureStatusSetAt: undefined }
        : { featureStatus: next, featureStatusSetAt: todayISO() },
    );
    if (next === null) setIsOpen(false);
  };
  const saveNote = (value: string) => {
    const note = value.trim().slice(0, NOTE_MAX_LENGTH);
    if (note === (stated?.note ?? '')) return;
    onUpdateItem(epic.id, { featureStatusNote: note || undefined, featureStatusSetAt: todayISO() });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`feature-status feature-status--${status} feature-status--button`}
        onClick={() => setIsOpen((prev) => !prev)}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <Icon size={13} aria-hidden="true" />
        {FEATURE_STATUS_LABELS[status]}
        <ChevronDown size={11} aria-hidden="true" />
      </button>
      {isOpen &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className="member-picker__menu feature-status-menu"
            role="menu"
            style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: MENU_WIDTH }}
          >
            <div className="member-picker__menu-header">Status of {epic.id}</div>
            <div className="member-picker__list">
              <button
                type="button"
                className={`member-picker__option${stated ? '' : ' is-selected'}`}
                onClick={() => state(null)}
                role="menuitemradio"
                aria-checked={!stated}
              >
                <div className="member-picker__option-info">
                  <span className="member-picker__option-name">Calculated</span>
                  <span className="member-picker__option-role">
                    From the plan: {FEATURE_STATUS_LABELS[calculated].toLowerCase()}
                  </span>
                </div>
                {!stated && <Check size={13} className="member-picker__check" />}
              </button>
              {STATABLE.map((option) => {
                const OptionIcon = FEATURE_STATUS_ICONS[option];
                const isSelected = stated?.status === option;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`member-picker__option${isSelected ? ' is-selected' : ''}`}
                    onClick={() => state(option)}
                    role="menuitemradio"
                    aria-checked={isSelected}
                  >
                    <span className={`feature-status-menu__icon feature-status--${option}`}>
                      <OptionIcon size={14} aria-hidden="true" />
                    </span>
                    <div className="member-picker__option-info">
                      <span className="member-picker__option-name">
                        {FEATURE_STATUS_LABELS[option]}
                      </span>
                    </div>
                    {isSelected && <Check size={13} className="member-picker__check" />}
                  </button>
                );
              })}
            </div>
            {stated && (
              <label className="feature-status-menu__note">
                <span>Why</span>
                {/* Keyed by what is stored, so a collaborator's edit shows. */}
                <textarea
                  key={stated.note}
                  defaultValue={stated.note}
                  maxLength={NOTE_MAX_LENGTH}
                  rows={2}
                  placeholder="One line a stakeholder can read"
                  onBlur={(e) => saveNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      saveNote(e.currentTarget.value);
                      setIsOpen(false);
                    }
                  }}
                />
              </label>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
