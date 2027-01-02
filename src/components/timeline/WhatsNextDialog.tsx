import { useCanEdit } from '../requirements/canEditContext';
import { useMemo, useState } from 'react';
import { ArrowRight, Bug, Play, Shield, User } from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import {
  getItemType,
  isBugType,
  isSecurityType,
} from '../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import { computeNextWork, type NextItem } from '../../domain/timeline/nextWork';
import { type ProgramIncrement, todayISO } from '../../domain/timeline/programIncrements';
import type { CandidateReason } from '../../domain/timeline/sprintCandidates';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from '../../domain/timeline/teamTypes';
import { MenuPicker } from '../requirements/MenuPicker';
import { useWorkflow } from '../requirements/workflowContext';
import { useMyTeamMemberId } from '../team/myTeamMember';

interface WhatsNextDialogProps {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  team?: TeamDocument;
  onUpdateItem: (itemId: string, patch: Partial<RequirementItem>) => void;
  /** Puts an item into a sprint; answers with why it could not, if so. */
  onAssignItem: (itemId: string, sprintId: string) => string | null;
  /** Opens an item's own dialog over this one. */
  onOpenItem: (itemId: string) => void;
  onClose: () => void;
}

/** How much backlog work is offered before the rest is only counted.
 * Critical security work is always shown. */
const MAX_PULL_IN = 5;
const ANYONE = 'anyone';
const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;

/**
 * What to work on next (nextWork.ts): for someone who has finished
 * something mid-sprint. The sprint's own unstarted work first, then what
 * the backlog offers that there is still room for, then what is waiting.
 */
export function WhatsNextDialog({
  requirements,
  programIncrements,
  team = EMPTY_TEAM_DOCUMENT,
  onUpdateItem,
  onAssignItem,
  onOpenItem,
  onClose,
}: WhatsNextDialogProps) {
  const workflow = useWorkflow();
  const canEdit = useCanEdit();
  const myMemberId = useMyTeamMemberId();
  const [today] = useState(todayISO);
  const [forId, setForId] = useState<string>(myMemberId ?? ANYONE);
  const [error, setError] = useState<string | null>(null);
  const memberId = team.members.some((member) => member.id === forId) ? forId : null;
  const next = useMemo(
    () => computeNextWork({ requirements, programIncrements, team, today, memberId }),
    [requirements, programIncrements, team, today, memberId],
  );
  const startStatus = workflow.find((status) => status.category === 'in-progress');

  const reasonChip = (reason: CandidateReason) => (
    <span
      key={reason.kind}
      className={`backlog-panel__reason backlog-panel__reason--${reason.kind}`}
      style={
        reason.color
          ? {
              color: reason.color,
              borderColor: `${reason.color}44`,
              background: `${reason.color}18`,
            }
          : undefined
      }
      title={reason.detail}
    >
      {reason.label}
    </span>
  );

  const row = (entry: NextItem, extra: { chips?: React.ReactNode; action?: React.ReactNode }) => {
    const { item } = entry;
    const type = getItemType(requirements, item.typeId);
    const assignee = item.assigneeId
      ? team.members.find((member) => member.id === item.assigneeId)
      : undefined;
    return (
      <li key={item.id} className="next-work__row" data-item-id={item.id}>
        <button
          type="button"
          className="next-work__open"
          onClick={() => onOpenItem(item.id)}
          title={`Open ${item.id}`}
        >
          <span
            className="pi-board-item__id"
            style={{
              color: type?.color ?? 'var(--chrome-text-dim)',
              borderColor: `${type?.color ?? 'var(--chrome-border)'}66`,
            }}
          >
            {isBugType(type) && <Bug size={10} aria-label="Bug" />}
            {isSecurityType(type) && <Shield size={10} aria-label="Security" />}
            {item.id}
          </span>
          <span className="next-work__title">{item.title || 'Untitled'}</span>
        </button>
        <span className="backlog-panel__reasons">
          {entry.reasons.map(reasonChip)}
          {extra.chips}
        </span>
        <span className="next-work__meta">
          {entry.mine ? 'Yours' : assignee ? assignee.name : 'Unassigned'}
          {typeof item.points === 'number' ? ` · ${pts(item.points)}` : ' · No estimate'}
        </span>
        {extra.action}
      </li>
    );
  };

  const section = (
    key: string,
    title: string,
    hint: string,
    rows: React.ReactNode[],
    empty: string | null,
    more?: string,
  ) =>
    rows.length === 0 && empty === null ? null : (
      <section className="next-work__section" data-section={key}>
        <h3 className="backlog-panel__group-title" title={hint}>
          {title} <span>{rows.length}</span>
        </h3>
        {rows.length === 0 ? (
          <p className="next-work__empty">{empty}</p>
        ) : (
          <ul className="next-work__list">{rows}</ul>
        )}
        {more && <p className="next-work__empty">{more}</p>}
      </section>
    );

  let body: React.ReactNode;
  if (!next) {
    body = (
      <p className="next-work__empty">
        No sprint is in progress or still to come.
        {canEdit && ' Add a program increment on the board to plan one.'}
      </p>
    );
  } else {
    const { sprint, member } = next;
    const who = member ? member.name : 'the team';
    const start = (item: RequirementItem) => {
      if (!member || !startStatus) return;
      onUpdateItem(item.id, { assigneeId: member.id, status: startStatus.id });
    };
    const room =
      next.room === null
        ? `${sprint.name} has no capacity worked out, so nothing is held back for room.`
        : next.room > 0
          ? `${sprint.name} has room for ${pts(next.room)} more.`
          : `${sprint.name} is full.`;
    const memberRoom = !member
      ? ''
      : next.room === null
        ? ''
        : member.room > 0
          ? ` ${member.name} has room for ${pts(member.room)}.`
          : ` ${member.name} has no room left.`;
    const underWay =
      next.underWay.length === 0
        ? ''
        : ` ${next.underWay.length} ${next.underWay.length === 1 ? 'item is' : 'items are'} already under way${member ? ` for ${member.name}` : ''}.`;
    const shownPullIn = next.pullIn.filter(
      (entry, index) => index < MAX_PULL_IN || entry.isCriticalSecurity,
    );
    body = (
      <>
        <p className="next-work__summary">
          {next.inProgress ? '' : `No sprint is in progress; this looks ahead to ${sprint.name}. `}
          {room}
          {memberRoom}
          {underWay}
        </p>
        {error && (
          <p className="backlog-panel__error" role="alert">
            {error}
          </p>
        )}
        {section(
          'ready',
          `Ready in ${sprint.name}`,
          `In ${sprint.name}, not started, and nothing in its way. ${member ? `Critical security work first, then ${member.name}'s own, then work nobody has taken.` : 'Best first.'}`,
          next.ready.map((entry) =>
            row(entry, {
              action: canEdit && member && startStatus && (
                <button
                  type="button"
                  className="backlog-panel__add"
                  onClick={() => start(entry.item)}
                  title={`Assign to ${member.name} and move to ${startStatus.label}`}
                  aria-label={`Start ${entry.item.id}`}
                >
                  <Play size={10} aria-hidden /> Start
                </button>
              ),
            }),
          ),
          `Nothing in ${sprint.name} is waiting to be started${member ? ` by ${who}` : ''}.`,
        )}
        {section(
          'pull-in',
          'From the backlog',
          `Could start now, and fits the room ${sprint.name}${member ? ` and ${member.name}` : ''} still ${member ? 'have' : 'has'}. Best first. Critical security work is offered even without room.`,
          shownPullIn.map((entry) =>
            row(entry, {
              chips: entry.pastRoom && (
                <span
                  className="backlog-panel__reason backlog-panel__reason--waiting"
                  title="Critical security work is offered anyway. Consider moving something else out to make room."
                >
                  No room left
                </span>
              ),
              action: canEdit && (
                <button
                  type="button"
                  className="backlog-panel__add"
                  onClick={() => setError(onAssignItem(entry.item.id, sprint.id))}
                  title={`Add to ${sprint.name}`}
                  aria-label={`Add ${entry.item.id} to ${sprint.name}`}
                >
                  Add <ArrowRight size={10} aria-hidden />
                </button>
              ),
            }),
          ),
          next.room !== null && next.room <= 0
            ? `${sprint.name} is full, so nothing more is offered from the backlog.`
            : member && next.room !== null && member.room <= 0
              ? `${member.name} has no room left in ${sprint.name}, so nothing more is offered.`
              : 'Nothing in the backlog could start now and fits the room left.',
          next.pullIn.length > shownPullIn.length
            ? `${next.pullIn.length - shownPullIn.length} more could be pulled in. Next up in the backlog lists them all.`
            : undefined,
        )}
        {section(
          'blocked',
          'Waiting on other work',
          `In ${sprint.name} and not started, because something else has to be finished first. Helping finish that may be the best next thing.`,
          next.blocked.map((entry) =>
            row(entry, {
              chips: (
                <span
                  className="backlog-panel__reason backlog-panel__reason--waiting"
                  title={`Not finished: ${entry.openBlockers
                    .map((blocker) => `${blocker.id} ${blocker.title || 'Untitled'}`)
                    .join(', ')}`}
                >
                  Waits on {entry.openBlockers[0].id}
                  {entry.openBlockers.length > 1 ? ` +${entry.openBlockers.length - 1}` : ''}
                </span>
              ),
            }),
          ),
          null,
        )}
      </>
    );
  }

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title="What to work on next"
      ariaLabel="What to work on next"
      className="next-work"
      width={760}
      maxWidth="96vw"
    >
      {team.members.length > 0 && (
        <div className="next-work__for">
          <MenuPicker
            label="For"
            value={memberId ?? ANYONE}
            options={[
              { id: ANYONE, label: 'Anyone', description: 'All unstarted work in the sprint' },
              ...team.members.map((member) => ({
                id: member.id,
                label: member.id === myMemberId ? `${member.name} (you)` : member.name,
              })),
            ]}
            placeholder="Anyone"
            icon={<User size={10} aria-hidden />}
            width={220}
            onChange={(id) => {
              setForId(id);
              setError(null);
            }}
          />
        </div>
      )}
      {body}
    </BaseModal>
  );
}
