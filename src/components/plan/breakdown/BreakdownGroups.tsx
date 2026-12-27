import { type CSSProperties, memo, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Lock,
  Unlock,
} from 'lucide-react';
import type {
  BreakdownGroup,
  BreakdownProgress,
  BreakdownTicket,
  PlacedTicket,
} from '../../../domain/timeline/breakdown';
import { getItemType } from '../../../domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../../domain/requirements/requirementsTypes';
import { resolveStatus } from '../../../domain/requirements/workflow';
import { useWorkflow } from '../../requirements/workflowContext';
import { ProgressBar } from '../ProgressBar';

/** What the cards and the lists of them share. The functions must be stable:
 * a card is drawn again only when something about it changes, and what is
 * pointed at changes all the time. */
export interface CardContext {
  doc: RequirementsDocument;
  /** Opens an item; from a card, with the group it is in. */
  onOpen: (itemId: string, groupKey?: string) => void;
  onHover: (itemId: string | null) => void;
  /** The items in the chain being looked at. */
  chain: ReadonlySet<string> | null;
}

const ICONS = {
  done: CheckCircle2,
  'in-progress': CircleDot,
  ready: Unlock,
  blocked: Lock,
} as const;

/** As much of a list of ids as a card has room for. */
const briefly = (ids: readonly string[]) =>
  ids.length > 1 ? `${ids[0]} +${ids.length - 1}` : ids.join();

interface TicketCardProps extends Pick<CardContext, 'onOpen' | 'onHover'> {
  ticket: BreakdownTicket | PlacedTicket;
  groupKey: string;
  /** Its type's color. */
  color?: string;
  isLit: boolean;
  /** What else it offers. Must be stable. */
  action?: (itemId: string) => ReactNode;
}

const TicketCard = memo(function TicketCard({
  ticket,
  groupKey,
  color,
  isLit,
  onOpen,
  onHover,
  action,
}: TicketCardProps) {
  const workflow = useWorkflow();
  const { item, state, problem, openBlockerIds } = ticket;
  const Icon = problem ? AlertTriangle : ICONS[state];
  const status = problem
    ? problem.kind === 'started-early'
      ? 'Started while blocked'
      : `Planned before ${briefly(problem.blockerIds)}`
    : state === 'blocked'
      ? `Blocked by ${briefly(openBlockerIds)}`
      : state === 'ready'
        ? 'Ready'
        : resolveStatus(workflow, item.status).label;
  const title = item.title || 'Untitled';
  const about = [
    `${item.id}: ${title}`,
    problem?.text ?? status,
    openBlockerIds.length > 1 && `Waits on ${openBlockerIds.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <div
      className={[
        'breakdown-card',
        `is-${state}`,
        problem && 'is-problem',
        !ticket.here && 'is-elsewhere',
        isLit && 'is-lit',
      ]
        .filter(Boolean)
        .join(' ')}
      data-breakdown-item={item.id}
      style={
        'column' in ticket ? { gridColumn: ticket.column + 1, gridRow: ticket.row + 1 } : undefined
      }
      onMouseEnter={() => onHover(item.id)}
      onMouseLeave={() => onHover(null)}
    >
      <button
        type="button"
        className="breakdown-card__open"
        onClick={() => onOpen(item.id, groupKey)}
        onFocus={() => onHover(item.id)}
        onBlur={() => onHover(null)}
        title={about}
      >
        <span className="breakdown-card__top">
          <span className="breakdown-card__id" style={{ color }}>
            {item.id}
          </span>
          <span className="breakdown-card__state">
            <Icon size={12} aria-hidden="true" />
            <span>{status}</span>
          </span>
        </span>
        <span className="breakdown-card__title">{title}</span>
        <span className="breakdown-card__facts">
          <span>{ticket.when ?? 'Not in a sprint'}</span>
          {item.points !== undefined && <span>{item.points} pts</span>}
        </span>
      </button>
      {action && <div className="breakdown-card__action">{action(item.id)}</div>}
    </div>
  );
});

export function Progress({ of, name }: { of: BreakdownProgress; name: string }) {
  if (of.total === 0) return <span className="breakdown__facts">Nothing planned here</span>;
  return (
    <span className="breakdown__progress">
      <ProgressBar done={of.done} total={of.total} name={name} />
      <span className="breakdown__facts">
        {of.done} of {of.total} done
        {of.points > 0 && ` · ${of.donePoints} of ${of.points} pts`}
      </span>
    </span>
  );
}

function Fold({
  isOpen,
  onToggle,
  label,
}: {
  isOpen: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="breakdown__fold"
      aria-expanded={isOpen}
      aria-label={label}
      title={isOpen ? 'Fold' : 'Unfold'}
      onClick={onToggle}
    >
      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
    </button>
  );
}

/** An objective, or what is tied to none: a heading that folds what is
 * under it. */
export function BreakdownSection({
  id,
  name,
  heading,
  isUntied = false,
  isOpen,
  onToggle,
  children,
}: {
  id: string;
  /** What folding it is called to a screen reader. */
  name: string;
  heading: ReactNode;
  isUntied?: boolean;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section
      className={`breakdown-section${isUntied ? ' is-untied' : ''}`}
      data-breakdown-objective={id}
    >
      <header className="breakdown-section__head">
        <Fold isOpen={isOpen} onToggle={onToggle} label={name} />
        {heading}
      </header>
      {isOpen && <div className="breakdown-section__body">{children}</div>}
    </section>
  );
}

export interface GroupRowProps {
  group: BreakdownGroup;
  /** What a group with no epic is called. */
  name: string;
  context: CardContext;
  isOpen: boolean;
  onToggle: () => void;
  /** At the end of the heading. */
  action?: ReactNode;
  /** After the epic's title. */
  note?: ReactNode;
  /** On each card. Must be stable. */
  ticketAction?: (itemId: string) => ReactNode;
}

/** An epic and the work in it: what has an order, in that order, and beside
 * it what has none. */
export function GroupRow({
  group,
  name,
  context,
  isOpen,
  onToggle,
  action,
  note,
  ticketAction,
}: GroupRowProps) {
  const { epic } = group;
  const isEmpty = group.ordered.length + group.anyOrder.length === 0;
  const colorOf = (item: RequirementItem) => getItemType(context.doc, item.typeId)?.color;
  const card = (ticket: BreakdownTicket | PlacedTicket) => (
    <TicketCard
      key={ticket.item.id}
      ticket={ticket}
      groupKey={group.key}
      color={colorOf(ticket.item)}
      isLit={context.chain?.has(ticket.item.id) ?? false}
      onOpen={context.onOpen}
      onHover={context.onHover}
      action={ticketAction}
    />
  );
  return (
    <div className="breakdown-group" data-breakdown-group={group.key}>
      <div className="breakdown-group__head" style={{ paddingLeft: group.depth * 22 }}>
        <Fold isOpen={isOpen} onToggle={onToggle} label={epic?.id ?? name} />
        {epic ? (
          <button
            type="button"
            className="breakdown-group__title"
            onClick={() => context.onOpen(epic.id)}
            title={`Open ${epic.id}`}
          >
            <span className="breakdown-card__id" style={{ color: colorOf(epic) }}>
              {epic.id}
            </span>
            {epic.title || 'Untitled'}
          </button>
        ) : (
          <span className="breakdown-group__title is-plain">{name}</span>
        )}
        {note}
        <span className="breakdown__space" />
        {group.problems > 0 && (
          <span className="breakdown__count is-problem">
            <AlertTriangle size={12} aria-hidden="true" />
            {group.problems} {group.problems === 1 ? 'problem' : 'problems'}
          </span>
        )}
        {group.blocked > 0 && <span className="breakdown__count">{group.blocked} blocked</span>}
        <Progress of={group.progress} name={epic?.id ?? name} />
        {action}
      </div>
      {isOpen && (
        <>
          {!isEmpty && (
            <div
              className="breakdown-group__body"
              style={{ '--columns': group.columns } as CSSProperties}
            >
              {group.ordered.length > 0 && (
                <div
                  className="breakdown-group__ordered"
                  style={{
                    gridTemplateColumns: `repeat(${group.columns}, var(--breakdown-card))`,
                  }}
                >
                  {group.ordered.map(card)}
                </div>
              )}
              {group.anyOrder.length > 0 && (
                <div className="breakdown-group__any">
                  <span className="breakdown-group__any-label">Any order</span>
                  <div className="breakdown-group__any-cards">{group.anyOrder.map(card)}</div>
                </div>
              )}
            </div>
          )}
          {isEmpty && <p className="breakdown__hint">No work to show in it.</p>}
          {group.elsewhere.length > 0 && (
            <p className="breakdown__hint">
              Also part of it:{' '}
              {group.elsewhere
                .map(({ item, underId }) => `${item.id} (shown under ${underId})`)
                .join(', ')}
            </p>
          )}
        </>
      )}
    </div>
  );
}
