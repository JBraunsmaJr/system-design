import { useState } from 'react';
import { Button } from '../../common/components/button/Button';
import type { TrustedStoreClient, TrustedWorkspace } from '../../collab/trusted/trustedStoreClient';
import { announceWorkspaceChange } from '../../collab/trusted/workspaceSyncState';
import { markingColors } from '../../domain/classification/marking';
import { MarkingSelect } from '../classification/MarkingSelect';
import { SettingsCard } from './SettingsCard';
import { useAttempt } from './useAttempt';

/** What the workspace's demos, and those of its documents, are marked with
 * unless one says otherwise. */
export function WorkspaceClassification({
  client,
  workspace,
  canChange,
  onChanged,
}: {
  client: TrustedStoreClient;
  workspace: TrustedWorkspace;
  /** An owner of a workspace that is not archived. */
  canChange: boolean;
  /** Loads the workspace again. */
  onChanged: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, error, attempt } = useAttempt();
  // An older store has nowhere to keep one.
  if (workspace.classification === undefined) return null;
  const current = workspace.classification ?? '';
  const shown = draft ?? current;
  const save = () =>
    attempt(async () => {
      await client.setWorkspaceClassification(workspace.workspaceId, shown || null);
      announceWorkspaceChange();
      await onChanged();
      setDraft(null);
    }, 'The classification was not changed. Check your connection and try again.');

  return (
    <SettingsCard
      title="Classification"
      hint={
        canChange
          ? 'Shown at the top and bottom of every slide in demos here, unless a demo has its own. It is also used for an SRD without a banner. It is a label and does not limit who can see anything.'
          : 'Shown at the top and bottom of every slide in demos here, unless a demo has its own. An owner can change it.'
      }
    >
      {canChange && (
        <form
          className="workspace-settings__field"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <MarkingSelect
            className="trusted-workspace__input"
            value={shown}
            disabled={busy}
            onChange={(marking) => setDraft(marking ?? '')}
          />
          <Button type="submit" variant="primary" size="sm" disabled={busy || shown === current}>
            Save
          </Button>
        </form>
      )}
      {shown ? (
        <p className="classification-sample" style={markingColors(shown)}>
          {shown}
        </p>
      ) : (
        !canChange && <p className="trusted-workspace__status">No marking.</p>
      )}
      {error && (
        <p className="trusted-workspace__error" role="alert">
          {error}
        </p>
      )}
    </SettingsCard>
  );
}
