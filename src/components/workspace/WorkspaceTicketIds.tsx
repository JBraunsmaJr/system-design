import { useEffect, useState } from 'react';
import { Button } from '../../common/components/button/Button';
import type { TrustedStoreClient, WorkIds } from '../../collab/trusted/trustedStoreClient';
import { SettingsCard } from './SettingsCard';
import { useAttempt } from './useAttempt';
import { isTicketPrefix, TICKET_PREFIX_HINT } from '../../domain/requirements/ticketPrefix';

/**
 * What the ids of the workspace's own tickets start with (PLAT-12). The
 * store hands the numbers out; the prefix is the workspace's to choose, by
 * an owner. Changing it renames nothing that already has an id.
 */
export function WorkspaceTicketIds({
  client,
  workspaceId,
  canChange,
}: {
  client: TrustedStoreClient;
  workspaceId: string;
  /** An owner of a workspace that is not archived. */
  canChange: boolean;
}) {
  const [ids, setIds] = useState<WorkIds | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, error, attempt } = useAttempt();

  useEffect(() => {
    let canceled = false;
    client.workIds(workspaceId).then(
      (found) => {
        if (!canceled) setIds(found);
      },
      // A store without workspace tickets: nothing to show.
      () => {},
    );
    return () => {
      canceled = true;
    };
  }, [client, workspaceId]);

  if (!ids) return null;
  const wanted = (draft ?? ids.prefix).trim().toUpperCase();
  const save = async () => {
    const saved = await attempt(
      () => client.setWorkIdPrefix(workspaceId, wanted),
      'The prefix was not changed. Check your connection and try again.',
    );
    if (!saved) return;
    setIds(saved);
    setDraft(null);
  };

  return (
    <SettingsCard
      title="Ticket ids"
      hint={
        <>
          The next ticket made here is{' '}
          <strong>
            {ids.prefix}-{ids.next}
          </strong>
          .
          {canChange
            ? ' A new prefix applies to new tickets. The ones there keep their ids.'
            : ' An owner can change the prefix.'}
        </>
      }
    >
      {ids.shared && (
        <p className="workspace-settings__warning">
          Another workspace uses {ids.prefix} too, so {ids.prefix}-1 can mean two tickets. Give this
          one a prefix of its own.
        </p>
      )}
      {canChange && (
        <form
          className="workspace-settings__field"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <input
            id="workspace-ticket-prefix"
            aria-label="Ticket prefix"
            className="trusted-workspace__input workspace-settings__short"
            value={draft ?? ids.prefix}
            maxLength={10}
            onChange={(event) => setDraft(event.target.value.toUpperCase())}
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={busy || wanted === ids.prefix || !isTicketPrefix(wanted)}
          >
            Save
          </Button>
          {!isTicketPrefix(wanted) && (
            <span className="trusted-workspace__status">{TICKET_PREFIX_HINT}</span>
          )}
        </form>
      )}
      {error && (
        <p className="trusted-workspace__error" role="alert">
          {error}
        </p>
      )}
    </SettingsCard>
  );
}
