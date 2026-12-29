import { getItemType } from '../../../domain/requirements/requirementsRegistry';
import type { MergeRequestAnswers } from '../../../domain/requirements/mergeRequests';
import type { RequirementsDocument } from '../../../domain/requirements/requirementsTypes';
import { type ScrumTicket, timeInStatus } from '../../../domain/timeline/scrum';
import { MergeRequestLines } from './MergeRequestLines';

/**
 * A ticket in scrum mode: the board's card, with what changed since the
 * last scrum and what it is waiting for. `large` is the Stuck mode's, which
 * lists every reason and says how long it has been where it is.
 */
export function ScrumTicketCard({
  ticket,
  requirements,
  answers,
  large = false,
  onOpen,
}: {
  ticket: ScrumTicket;
  requirements: RequirementsDocument;
  answers: MergeRequestAnswers;
  large?: boolean;
  onOpen: (itemId: string) => void;
}) {
  const { item, issues, changes } = ticket;
  const type = getItemType(requirements, item.typeId);
  const color = type?.color ?? 'var(--chrome-text-dim)';
  // On the small card a merge request's issues are listed beneath it.
  const listed = large
    ? issues
    : issues.filter((issue) => ['blocked', 'left-over', 'merged'].includes(issue.kind));
  const isStopped = issues.some((issue) => issue.tone === 'stop');
  return (
    <button
      type="button"
      className={`pi-board-item scrum-card${large ? ' scrum-card--large' : ''}${isStopped ? ' is-stopped' : ''}`}
      data-ticket={item.id}
      onClick={() => onOpen(item.id)}
    >
      <span className="pi-board-item__header">
        <span
          className="pi-board-item__id"
          style={{ color, borderColor: `color-mix(in srgb, ${color} 40%, transparent)` }}
        >
          {item.id}
        </span>
        <span className="scrum-card__aside" title={large ? 'In working days' : undefined}>
          {large
            ? timeInStatus(ticket)
            : item.points !== undefined && `${item.points} ${item.points === 1 ? 'pt' : 'pts'}`}
        </span>
      </span>
      {(changes.length > 0 || ticket.deprioritized) && (
        <span className="scrum-card__tags">
          {changes.map((change) => (
            <span key={change} className="scrum-card__change" title="Changed since the last scrum">
              {change}
            </span>
          ))}
          {ticket.deprioritized && (
            <span className="pi-board-item__set-aside-badge">Deprioritized</span>
          )}
        </span>
      )}
      <span className="pi-board-item__title">{item.title || 'Untitled'}</span>
      {!large &&
        listed.map((issue) => (
          <span key={issue.label} className={`scrum-issue scrum-issue--${issue.tone}`}>
            {issue.label}
          </span>
        ))}
      <MergeRequestLines links={item.links} answers={answers} withIssues={!large} />
      {large && (
        <span className="scrum-card__issues">
          {listed.map((issue, index) => (
            <span
              key={`${index}:${issue.label}`}
              className={`scrum-issue scrum-issue--${issue.tone}`}
            >
              {issue.label}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}
