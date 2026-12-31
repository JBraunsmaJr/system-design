import { useState } from 'react';
import { Archive, ArchiveRestore } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type { TrustedStoreClient, TrustedWorkspace } from '../../collab/trusted/trustedStoreClient';
import { SettingsCard } from './SettingsCard';
import { WorkspaceClassification } from './WorkspaceClassification';
import { WorkspaceTicketIds } from './WorkspaceTicketIds';

/** What a workspace is called, what its tickets are numbered with, what its
 * demos are marked with, where it is kept, and for the store's administrators, archiving it. */
export function WorkspaceGeneral({
  client,
  workspace,
  isAdmin,
  busy,
  onRename,
  onArchive,
  onChanged,
}: {
  client: TrustedStoreClient;
  workspace: TrustedWorkspace;
  isAdmin: boolean;
  busy: boolean;
  /** Whether it was. */
  onRename: (name: string) => Promise<boolean>;
  onArchive: (archived: boolean) => void;
  /** Loads the workspace again. */
  onChanged: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const canChange = workspace.role === 'owner' && !workspace.archivedAt;
  const name = draft ?? workspace.name;

  return (
    <>
      {canChange && (
        <SettingsCard title="Name" hint="Everyone in the workspace sees this name.">
          <form
            className="workspace-settings__field"
            onSubmit={(event) => {
              event.preventDefault();
              void onRename(name.trim()).then((renamed) => {
                if (renamed) setDraft(null);
              });
            }}
          >
            <input
              id="trusted-workspace-rename"
              aria-label="Workspace name"
              className="trusted-workspace__input"
              value={name}
              maxLength={120}
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              className="trusted-workspace__rename"
              disabled={busy || name.trim() === '' || name.trim() === workspace.name}
            >
              Save
            </Button>
          </form>
        </SettingsCard>
      )}

      <WorkspaceTicketIds
        client={client}
        workspaceId={workspace.workspaceId}
        canChange={canChange}
      />

      <WorkspaceClassification
        client={client}
        workspace={workspace}
        canChange={canChange}
        onChanged={onChanged}
      />

      {/* Not dismissible, and stated plainly: this is what "trusted" means. */}
      <SettingsCard
        title="Where it is kept"
        hint={
          <span className="trusted-workspace__notice">
            Documents in a workspace are stored on your organization's server, and its
            administrators can read them.
          </span>
        }
      />

      {isAdmin && workspace.archivedAt && (
        <SettingsCard
          title="Restore this workspace"
          hint="Its members see it and its documents again."
          action={
            <Button
              variant="secondary"
              size="sm"
              icon={<ArchiveRestore size={12} />}
              className="trusted-workspace__restore"
              disabled={busy}
              onClick={() => onArchive(false)}
            >
              Restore
            </Button>
          }
        />
      )}
      {isAdmin && !workspace.archivedAt && (
        <SettingsCard
          title="Archive this workspace"
          hint="Its members no longer see it or its documents. Nothing is deleted, and you can restore it."
          isDangerous
          action={
            isConfirming ? (
              <div className="workspace-settings__field">
                <Button
                  variant="danger"
                  size="sm"
                  className="trusted-workspace__archive-yes"
                  disabled={busy}
                  onClick={() => {
                    setIsConfirming(false);
                    onArchive(true);
                  }}
                >
                  Archive {workspace.name}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setIsConfirming(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="danger-outline"
                size="sm"
                icon={<Archive size={12} />}
                className="trusted-workspace__archive"
                onClick={() => setIsConfirming(true)}
              >
                Archive
              </Button>
            )
          }
        />
      )}
    </>
  );
}
