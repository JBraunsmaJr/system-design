import { formatPlanDateInFull, formatPlanDateRange } from '../../domain/timeline/planDates';
import { useCanEdit } from '../requirements/canEditContext';
import { useId } from 'react';
import { Palmtree, Plus, Trash2 } from 'lucide-react';
import type { TeamAccount, TeamAccounts } from '../../collab/trusted/useTeamAccounts';
import { initials } from '../../common/utils/string';
import type { TeamMember } from '../../domain/timeline/teamTypes';
import { calculateTotalPtoDays } from '../../domain/timeline/teamCapacity';

interface TeamMemberCardProps {
  member: TeamMember;
  /** The team-wide rate, shown as the placeholder when the member has no
   * rate of their own. */
  defaultPointsPerDay: number;
  onUpdate: (patch: Partial<TeamMember>) => void;
  onDelete: () => void;
  /** Opens the time-off dialog for this member. */
  onAddPto: () => void;
  onDeletePto: (ptoSpanId: string) => void;
  /** Who signs in as whom. Null for a team that is not a workspace's. */
  accounts: TeamAccounts | null;
  memberNames: ReadonlyMap<string, string>;
}

/** Which sign-in is this member: what tells the app whose tickets are
 * "mine", and whom to notify. An owner of the workspace sets it. */
function MemberAccount({
  member,
  accounts,
  memberNames,
}: Pick<TeamMemberCardProps, 'member' | 'memberNames'> & { accounts: TeamAccounts }) {
  const selectId = useId();
  const current = accounts.list.find((account) => account.memberId === member.id) ?? null;
  const labelOf = (account: TeamAccount) => {
    const name = account.me ? `${account.name} (you)` : account.name;
    const other = account.memberId === member.id ? null : account.memberId;
    return other === null ? name : `${name}, now ${memberNames.get(other)}`;
  };
  const choose = (userId: string) => {
    if (userId === '') {
      if (current) accounts.link(current.userId, null);
      return;
    }
    const duplicate = accounts.duplicateOf(userId, member.id);
    if (
      duplicate !== null &&
      !window.confirm(
        `${duplicate} was added to the team when this account first opened the workspace. ` +
          `Merge that member into ${member.name}? Their tickets and time off move over. ` +
          'This cannot be undone.',
      )
    ) {
      return;
    }
    accounts.link(userId, member.id);
  };
  return (
    <div className="team-member-card__rate-row">
      <label className="team-member-card__rate-label" htmlFor={selectId}>
        Signs in as
      </label>
      {accounts.canLink ? (
        <select
          id={selectId}
          className="team-member-card__account"
          value={current?.userId ?? ''}
          onChange={(event) => choose(event.target.value)}
        >
          <option value="">Nobody</option>
          {accounts.list.map((account) => (
            <option key={account.userId} value={account.userId}>
              {labelOf(account)}
            </option>
          ))}
        </select>
      ) : (
        <output id={selectId} className="team-member-card__account-name">
          {current ? labelOf(current) : 'Nobody'}
        </output>
      )}
    </div>
  );
}

/**
 * One team member: name, role, capacity rate and time off.
 *
 * Moved unchanged out of TeamView.tsx, which had grown past a thousand
 * lines; the only edits are the callbacks, which no longer need the
 * member's id passed back to them.
 */
export function TeamMemberCard({
  member,
  defaultPointsPerDay,
  onUpdate,
  onDelete,
  onAddPto,
  onDeletePto,
  accounts,
  memberNames,
}: TeamMemberCardProps) {
  const canEdit = useCanEdit();
  const totalPto = calculateTotalPtoDays(member);

  return (
    <div className="team-member-card">
      <div className="team-member-card__header">
        <div className="team-member-card__identity">
          <span
            className="team-member-card__avatar"
            style={{ backgroundColor: member.avatarColor ?? '#5b7cfa' }}
          >
            {initials(member.name)}
          </span>
          <div>
            <input
              className="team-member-card__name-input"
              value={member.name}
              readOnly={!canEdit}
              onChange={(e) => onUpdate({ name: e.target.value })}
            />
            <input
              className="team-member-card__role-input"
              placeholder={canEdit ? 'Add role...' : ''}
              readOnly={!canEdit}
              value={member.role ?? ''}
              onChange={(e) => onUpdate({ role: e.target.value || undefined })}
            />
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            className="team-member-card__delete-btn"
            onClick={() => onDelete()}
            title={`Remove ${member.name}`}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      {accounts && <MemberAccount member={member} accounts={accounts} memberNames={memberNames} />}

      {/* Points / Rate Settings */}
      <div className="team-member-card__rate-row">
        <span className="team-member-card__rate-label">Capacity Rate:</span>
        <div className="team-member-card__rate-control">
          <input
            type="number"
            step="0.1"
            min="0"
            max="50"
            className="team-member-card__rate-input"
            value={member.defaultPointsPerDay ?? ''}
            readOnly={!canEdit}
            placeholder={`${defaultPointsPerDay}`}
            onChange={(e) => {
              const val = e.target.value.trim();
              onUpdate({
                defaultPointsPerDay: val !== '' ? parseFloat(val) : undefined,
              });
            }}
          />
          <span className="team-member-card__rate-unit">pts/day</span>
        </div>
        <span className="team-member-card__pto-total-badge" title="Total PTO days across all spans">
          <Palmtree size={12} /> {totalPto}
        </span>
      </div>

      {/* PTO Spans List */}
      <div className="team-member-card__pto-section">
        <div className="team-member-card__pto-header">
          <span className="team-member-card__pto-title">
            <Palmtree size={13} />
            <span>PTO Spans ({member.ptoSpans.length})</span>
          </span>
          {canEdit && (
            <button
              type="button"
              className="team-member-card__add-pto-btn"
              onClick={() => onAddPto()}
            >
              <Plus size={12} /> Add PTO
            </button>
          )}
        </div>

        {member.ptoSpans.length === 0 ? (
          <div className="team-member-card__pto-empty">No PTO scheduled</div>
        ) : (
          <div className="team-member-card__pto-list">
            {member.ptoSpans.map((span) => {
              const isSingle = span.startDate === span.endDate;
              const isHalf =
                isSingle && (span.startHalfDay === 'morning' || span.startHalfDay === 'afternoon');

              return (
                <div key={span.id} className="pto-span-chip">
                  <div className="pto-span-chip__info">
                    <div className="pto-span-chip__dates">
                      {isSingle ? (
                        <span>{formatPlanDateInFull(span.startDate)}</span>
                      ) : (
                        <span>{formatPlanDateRange(span.startDate, span.endDate)}</span>
                      )}
                      <span
                        className={`pto-span-chip__badge${
                          isHalf || span.startHalfDay !== 'full' || span.endHalfDay !== 'full'
                            ? ' is-half'
                            : ''
                        }`}
                      >
                        {isSingle
                          ? span.startHalfDay === 'morning'
                            ? 'AM (0.5d)'
                            : span.startHalfDay === 'afternoon'
                              ? 'PM (0.5d)'
                              : 'Full Day (1d)'
                          : `${
                              span.startHalfDay === 'afternoon' ? 'Start PM • ' : ''
                            }${span.endHalfDay === 'morning' ? 'End AM' : 'Full'}`}
                      </span>
                    </div>
                    {span.note && (
                      <div className="pto-span-chip__note" title={span.note}>
                        {span.note}
                      </div>
                    )}
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      className="pto-span-chip__remove"
                      onClick={() => onDeletePto(span.id)}
                      title="Delete PTO span"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
