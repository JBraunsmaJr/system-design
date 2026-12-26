import type { CSSProperties, ReactNode } from 'react';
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
} from '../../../domain/timeline/breakdown';
import { getItemType } from '../../../domain/requirements/requirementsRegistry';
import type { RequirementsDocument } from '../../../domain/requirements/requirementsTypes';
import { resolveStatus } from '../../../domain/requirements/workflow';
import { useWorkflow } from '../../requirements/workflowContext';

/** What the cards and the lists of them share. */
export interface CardContext {
  doc: RequirementsDocument;
  onOpen: (itemId: string) => void;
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

function TicketCard({
  ticket,
  context,
  style,
  action,
}: {
  ticket: BreakdownTicket;
  context: CardContext;
  style?: CSSProperties;
  action?: ReactNode;
}) {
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
        context.chain?.has(item.id) && 'is-lit',
      ]
        .filter(Boolean)
        .join(' ')}
      data-breakdown-item={item.id}
      style={style}
      onMouseEnter={() => context.onHover(item.id)}
      onMouseLeave={() => context.onHover(null)}
    >
      <button
        type="button"
        className="breakdown-card__open"
        onClick={() => context.onOpen(item.id)}
        onFocus={() => context.onHover(item.id)}
        onBlur={() => context.onHover(null)}
        title={about}
      >
        <span className="breakdown-card__top">
          <span
            className="breakdown-card__id"
            style={{ color: getItemType(context.doc, item.typeId)?.color }}
          >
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
      {action && <div className="breakdown-card__action">{action}</div>}
    </div>
  );
}

export function Progress({ of, name }: { of: BreakdownProgress; name: string }) {
  if (of.total === 0) return <span className="breakdown__facts">Nothing planned here</span>;
  return (
    <span className="breakdown__progress">
      <span
        className="breakdown__bar"
        role="progressbar"
        aria-label={`${name} progress`}
        aria-valuemin={0}
        aria-valuemax={of.total}
        aria-valuenow={of.done}
      >
        <span style={{ width: `${(of.done / of.total) * 100}%` }} />
      </span>
      <span className="breakdown__facts">
        {of.done} of {of.total} done
        {of.points > 0 && ` · ${of.donePoints} of ${of.points} pts`}
      </span>
    </span>
  );
}

export function Fold({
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
  /** On each card. */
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
  const card = (ticket: BreakdownTicket, style?: CSSProperties) => (
    <TicketCard
      key={ticket.item.id}
      ticket={ticket}
      context={context}
      style={style}
      action={ticketAction?.(ticket.item.id)}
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
            <span
              className="breakdown-card__id"
              style={{ color: getItemType(context.doc, epic.typeId)?.color }}
            >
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
                  {group.ordered.map((ticket) =>
                    card(ticket, { gridColumn: ticket.column + 1, gridRow: ticket.row + 1 }),
                  )}
                </div>
              )}
              {group.anyOrder.length > 0 && (
                <div className="breakdown-group__any">
                  <span className="breakdown-group__any-label">Any order</span>
                  <div className="breakdown-group__any-cards">
                    {group.anyOrder.map((ticket) => card(ticket))}
                  </div>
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
