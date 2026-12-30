import {
  isTicketPrefix,
  newWorkspacePrefix,
  TICKET_PREFIX_HINT,
} from '../../domain/requirements/ticketPrefix';

/** What a new workspace's ticket ids will start with, suggested from its
 * name until someone types another. */
export function NewWorkspacePrefix({
  name,
  typed,
  onChange,
  className,
}: {
  name: string;
  typed: string | null;
  onChange: (typed: string) => void;
  className: string;
}) {
  const prefix = newWorkspacePrefix(typed, name);
  return (
    <label className="new-workspace-prefix" title={TICKET_PREFIX_HINT}>
      Ticket prefix
      <input
        className={className}
        value={prefix}
        maxLength={10}
        placeholder="PLAT"
        aria-invalid={prefix !== '' && !isTicketPrefix(prefix)}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
      />
      {isTicketPrefix(prefix) && <span>First ticket: {prefix}-1</span>}
    </label>
  );
}
