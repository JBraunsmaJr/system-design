import { useEffect, useState } from 'react';
import { Button } from '../../common/components/button/Button';
import type { TrustedStoreClient, WorkIds } from '../../collab/trusted/trustedStoreClient';

/** A letter, then letters and digits: 2 to 10 in all. As the store has it. */
const PREFIX = /^[A-Z][A-Z0-9]{1,9}$/;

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setBusy(true);
    setError(null);
    try {
      setIds(await client.setWorkIdPrefix(workspaceId, wanted));
      setDraft(null);
    } catch {
      setError('The prefix was not changed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h3 className="workspace-settings__heading">Ticket ids</h3>
      <p className="trusted-workspace__status">
        The next ticket made in this workspace is {ids.prefix}-{ids.next}.
        {canChange
          ? ' Changing the prefix applies to new tickets; the ones there keep their ids.'
          : ' An owner can change the prefix.'}
      </p>
      {canChange && (
        <form
          className="trusted-workspace__row"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label htmlFor="workspace-ticket-prefix">Prefix</label>
          <input
            id="workspace-ticket-prefix"
            className="trusted-workspace__input"
            value={draft ?? ids.prefix}
            maxLength={10}
            onChange={(event) => setDraft(event.target.value.toUpperCase())}
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={busy || wanted === ids.prefix || !PREFIX.test(wanted)}
            title={
              PREFIX.test(wanted)
                ? undefined
                : '2 to 10 letters and digits, starting with a letter: PLAT, OPS2'
            }
          >
            Save
          </Button>
        </form>
      )}
      {error && (
        <p className="trusted-workspace__status" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
