import { useCanEdit } from '../requirements/canEditContext';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Flag } from 'lucide-react';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import {
  canAddChampion,
  maxChampionsOf,
  withChampionAdded,
  withChampionRemoved,
} from '../../domain/requirements/champions';
import { useOutsideClick } from '../../common/hooks/useOutsideClick';
import { usePositionedDropdown } from '../../common/hooks/usePositionedDropdown';
import { initials } from '../../common/utils/string';
import { useMyTeamMemberId } from './myTeamMember';

interface ChampionPickerProps {
  team: TeamDocument;
  /** The champions set on this item, the primary first. */
  championIds?: readonly string[];
  /** Called with the new list, or undefined when nobody is left. */
  onChange: (championIds: string[] | undefined) => void;
  compact?: boolean;
}

const MENU_WIDTH = 230;
const DEFAULT_AVATAR_COLOR = '#5b7cfa';

/** Who the ids are, in order, leaving out anyone no longer on the team. */
function membersOf(team: TeamDocument, ids: readonly string[] | undefined) {
  return (ids ?? [])
    .map((id) => team.members.find((m) => m.id === id))
    .filter((m): m is TeamDocument['members'][number] => m !== undefined);
}

/** The champions as overlapping avatars, the primary first. */
export function ChampionAvatars({
  team,
  championIds,
}: {
  team: TeamDocument;
  championIds: readonly string[] | undefined;
}) {
  return (
    <span className="champion-avatars">
      {membersOf(team, championIds).map((member) => (
        <span
          key={member.id}
          className="member-picker__avatar champion-avatars__avatar"
          style={{ backgroundColor: member.avatarColor ?? DEFAULT_AVATAR_COLOR }}
          title={member.name}
        >
          {initials(member.name)}
        </span>
      ))}
    </span>
  );
}

/**
 * The champions of a feature, shown where the item itself cannot have any:
 * a ticket or a sub-epic covered by an epic above it. Nothing to change
 * here - they are changed on that epic.
 */
export function InheritedChampions({
  team,
  championIds,
  fromEpicIds,
}: {
  team: TeamDocument;
  championIds: readonly string[];
  fromEpicIds: readonly string[];
}) {
  const members = membersOf(team, championIds);
  if (members.length === 0) return null;
  const names = members.map((m) => m.name).join(', ');
  const label = `Championed by ${names}, through ${fromEpicIds.join(' and ')}`;
  return (
    <span className="champion-inherited" title={label} aria-label={label}>
      <Flag size={12} className="member-picker__icon" aria-hidden="true" />
      <ChampionAvatars team={team} championIds={championIds} />
    </span>
  );
}

/**
 * Chooses a feature's champions: the team's go-to people for it, up to the
 * team's limit (Team > Settings). Looks and behaves as MemberPicker does,
 * with more than one choice. Portals its dropdown to document.body.
 */
export function ChampionPicker({
  team,
  championIds,
  onChange,
  compact = false,
}: ChampionPickerProps) {
  const canEdit = useCanEdit();
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { position: menuPos } = usePositionedDropdown({
    triggerRef,
    dropdownRef: menuRef,
    isOpen,
  });
  useOutsideClick({ refs: [triggerRef, menuRef], isOpen, onClose: () => setIsOpen(false) });

  const max = maxChampionsOf(team.settings);
  const champions = membersOf(team, championIds);
  const full = !canAddChampion(championIds, max);
  const myMemberId = useMyTeamMemberId();
  const orderedMembers = myMemberId
    ? [...team.members].sort((a, b) => Number(b.id === myMemberId) - Number(a.id === myMemberId))
    : team.members;
  const label =
    champions.length > 0
      ? `Championed by ${champions.map((m) => m.name).join(', ')}`
      : 'Choose champions';

  if (!canEdit && champions.length === 0) return null;
  return (
    <div className="member-picker champion-picker" onClick={(e) => e.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        className={`member-picker__trigger${compact ? ' member-picker__trigger--compact' : ''}${
          champions.length > 0 ? ' is-assigned' : ''
        }`}
        disabled={!canEdit}
        onClick={() => setIsOpen((prev) => !prev)}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <Flag size={13} className="member-picker__icon" aria-hidden="true" />
        {champions.length > 0 ? (
          <>
            <ChampionAvatars team={team} championIds={championIds} />
            {!compact && champions.length === 1 && (
              <span className="member-picker__name">{champions[0].name}</span>
            )}
          </>
        ) : (
          !compact && <span className="member-picker__placeholder">No champion</span>
        )}
        {canEdit && <ChevronDown size={11} className="member-picker__chevron" />}
      </button>

      {isOpen &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className="member-picker__menu"
            role="menu"
            style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, width: MENU_WIDTH }}
          >
            <div className="member-picker__menu-header">
              Champions
              <span className="champion-picker__count">
                {champions.length} of {max}
              </span>
            </div>
            {team.members.length === 0 ? (
              <div className="member-picker__empty">
                No team members added yet. Go to the Team tab to add members.
              </div>
            ) : (
              <div className="member-picker__list">
                {orderedMembers.map((member) => {
                  const isSelected = (championIds ?? []).includes(member.id);
                  const disabled = !isSelected && full;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      className={`member-picker__option${isSelected ? ' is-selected' : ''}`}
                      disabled={disabled}
                      title={disabled ? `A feature has at most ${max} champions` : undefined}
                      onClick={() =>
                        onChange(
                          isSelected
                            ? withChampionRemoved(championIds, member.id)
                            : withChampionAdded(championIds, member.id, max),
                        )
                      }
                      role="menuitemcheckbox"
                      aria-checked={isSelected}
                    >
                      <span
                        className="member-picker__avatar"
                        style={{ backgroundColor: member.avatarColor ?? DEFAULT_AVATAR_COLOR }}
                      >
                        {initials(member.name)}
                      </span>
                      <div className="member-picker__option-info">
                        <span className="member-picker__option-name">
                          {member.name}
                          {member.id === myMemberId && (
                            <span className="member-picker__you"> (you)</span>
                          )}
                        </span>
                        {member.role && (
                          <span className="member-picker__option-role">{member.role}</span>
                        )}
                      </div>
                      {isSelected && <Check size={13} className="member-picker__check" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
