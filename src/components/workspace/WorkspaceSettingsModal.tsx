/**
 * One workspace of a trusted store: who is in it, what is in it, and the
 * things only its owners and the store's administrators can do to it.
 *
 * Opened from the toolbar's document switcher. Opening a document, choosing
 * a workspace and creating one are the switcher's job; this is where a
 * workspace is looked after:
 *
 *   - see who is in it, and as an owner change that (WorkspaceAccess),
 *   - delete a document from it (editors),
 *   - see what has been deleted and restore it (editors; DeletedDocuments),
 *   - rename it (owners),
 *   - as a store administrator, archive it and bring it back.
 */
import { WorkspaceTicketIds } from './WorkspaceTicketIds';
import { WorkspaceGitlab } from './WorkspaceGitlab';
import { WorkspaceAutomation } from './WorkspaceAutomation';
import { useWorkflow } from '../requirements/workflowContext';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  FolderOpen,
  History,
  Loader2,
  Pencil,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { Button } from '../../common/components/button/Button';
import { announceWorkspaceChange } from '../../collab/trusted/workspaceSyncState';
import { describeRole } from '../../collab/trusted/roleWords';
import { DeletedDocuments } from './DeletedDocuments';
import { WorkspaceAccess } from './WorkspaceAccess';
import {
  createTrustedStoreClient,
  type TrustedDocument,
  type TrustedStoreClient,
} from '../../collab/trusted/trustedStoreClient';
import {
  canEditWorkspace,
  formatWhen,
  messageOf,
  useTrustedWorkspaces,
} from './useTrustedWorkspaces';

interface WorkspaceSettingsModalProps {
  storeUrl: string;
  workspaceId: string;
  currentDocId: string;
  onOpenDocument: (docId: string) => void;
  onClose: () => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}

export function WorkspaceSettingsModal(props: WorkspaceSettingsModalProps) {
  const { storeUrl, workspaceId, currentDocId, onOpenDocument, onClose } = props;
  const client = useMemo(
    () => props.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
    [props.client, storeUrl],
  );
  const { phase, me, workspaces, currentIn, error, setError, load } = useTrustedWorkspaces(
    client,
    currentDocId,
  );
  const selected = workspaces.find((w) => w.workspaceId === workspaceId) ?? null;
  const workflow = useWorkflow();

  const [documents, setDocuments] = useState<TrustedDocument[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  /** The new name being typed, or null. */
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  /** Bumped when a document is deleted, so an open deleted list reloads. */
  const [deletions, setDeletions] = useState(0);

  const loadDocuments = useCallback(async () => {
    try {
      setDocuments(await client.listDocuments(workspaceId));
    } catch (cause) {
      setDocuments([]);
      setError(messageOf(cause));
    }
  }, [client, workspaceId, setError]);

  useEffect(() => {
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) return loadDocuments();
    });
    return () => {
      canceled = true;
    };
  }, [loadDocuments]);

  /** Runs one change, and shows what went wrong if it fails. */
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = (docId: string) =>
    act(async () => {
      await client.deleteDocument(docId);
      setConfirmingDelete(null);
      setDeletions((count) => count + 1);
      if (docId === currentDocId) announceWorkspaceChange();
      await load();
      await loadDocuments();
    });

  const rename = () =>
    act(async () => {
      if (renaming === null) return;
      await client.renameWorkspace(workspaceId, renaming);
      setRenaming(null);
      announceWorkspaceChange();
      await load();
    });

  const setArchived = (archived: boolean) =>
    act(async () => {
      await client.setWorkspaceArchived(workspaceId, archived);
      setConfirmingArchive(false);
      // The open document may have just become read-only, or stopped being.
      if (currentIn?.workspaceId === workspaceId) announceWorkspaceChange();
      await load();
    });

  /** The signed-in person changed their own role: what they see may differ. */
  const reloadAfterOwnAccessChange = useCallback(() => {
    announceWorkspaceChange();
    void load();
  }, [load]);

  return (
    <BaseModal
      isOpen
      onClose={onClose}
      className="document-manager workspace-settings"
      ariaLabel="Workspace settings"
      width={760}
      maxWidth="95vw"
      padding={0}
      style={{
        maxHeight: '85vh',
        background: 'var(--chrome-bg-raised)',
        color: 'var(--chrome-text)',
        border: '1px solid var(--chrome-border)',
      }}
    >
      <div className="document-manager__header">
        <div className="document-manager__title-wrap">
          <Users size={18} style={{ color: 'var(--accent)' }} />
          <strong className="workspace-settings__name">{selected?.name ?? 'Workspace'}</strong>
          {(phase === 'loading' || busy) && <Loader2 size={12} className="workspace-panel__busy" />}
        </div>
        <div className="document-manager__header-actions">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label="Close"
            onClick={onClose}
            icon={<X size={16} />}
          />
        </div>
      </div>

      <div
        className="workspace-panel trusted-workspace workspace-settings__body"
        data-phase={phase}
      >
        {/* Not dismissible, and stated plainly: this is what "trusted" means. */}
        <p className="trusted-workspace__notice" role="note">
          <ShieldAlert size={14} aria-hidden="true" />
          <span>
            Documents in a workspace are stored on your organization&apos;s server, and its
            administrators can read them.
          </span>
        </p>

        {phase === 'offline' && (
          <p className="trusted-workspace__status">
            The store is unreachable. Your work is saved in this browser.{' '}
            <Button
              variant="secondary"
              size="sm"
              className="trusted-workspace__retry"
              onClick={() => void load()}
            >
              Try again
            </Button>
          </p>
        )}

        {phase === 'signed-out' && (
          <p className="trusted-workspace__status">Sign in to see this workspace.</p>
        )}

        {error && (
          <p className="trusted-workspace__error" role="alert">
            {error}
          </p>
        )}

        {phase === 'ready' && me && !selected && (
          <p className="trusted-workspace__status">
            This workspace is no longer available to you. It may have been archived, or your access
            to it removed.
          </p>
        )}

        {phase === 'ready' && me && selected && (
          <>
            {selected.archivedAt && (
              <p className="trusted-workspace__status trusted-workspace__archived">
                <strong>{selected.name}</strong> is archived. Its members cannot see it, and nothing
                in it can be changed until it is restored.
              </p>
            )}

            <div className="trusted-workspace__row trusted-workspace__manage">
              <span className="trusted-workspace__role">{describeRole(selected)}</span>
              {selected.role === 'owner' && !selected.archivedAt && renaming === null && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Pencil size={12} />}
                  className="trusted-workspace__rename"
                  onClick={() => setRenaming(selected.name)}
                >
                  Rename
                </Button>
              )}
              {me.isAdmin &&
                (selected.archivedAt ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<ArchiveRestore size={12} />}
                    className="trusted-workspace__restore"
                    disabled={busy}
                    onClick={() => void setArchived(false)}
                  >
                    Restore
                  </Button>
                ) : confirmingArchive ? (
                  <>
                    <span className="trusted-workspace__document-meta">
                      Archive {selected.name}? Its members will no longer see it or its documents.
                      Nothing is deleted, and you can restore it.
                    </span>
                    <Button
                      variant="danger-outline"
                      size="sm"
                      className="trusted-workspace__archive-yes"
                      disabled={busy}
                      onClick={() => void setArchived(true)}
                    >
                      Archive
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmingArchive(false)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Archive size={12} />}
                    className="trusted-workspace__archive"
                    onClick={() => setConfirmingArchive(true)}
                  >
                    Archive
                  </Button>
                ))}
            </div>

            {renaming !== null && (
              <form
                className="trusted-workspace__row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void rename();
                }}
              >
                <label htmlFor="trusted-workspace-rename">New name</label>
                <input
                  id="trusted-workspace-rename"
                  className="trusted-workspace__input"
                  value={renaming}
                  maxLength={120}
                  autoFocus
                  onChange={(e) => setRenaming(e.target.value)}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy || renaming.trim() === '' || renaming.trim() === selected.name}
                >
                  Rename
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(null)}>
                  Cancel
                </Button>
              </form>
            )}

            <WorkspaceTicketIds
              client={client}
              workspaceId={selected.workspaceId}
              canChange={selected.role === 'owner' && !selected.archivedAt}
            />

            {selected.role === 'owner' && (
              <WorkspaceAutomation
                client={client}
                workspaceId={selected.workspaceId}
                canChange={!selected.archivedAt}
                workflow={currentIn?.workspaceId === workspaceId ? workflow : null}
              />
            )}

            {selected.role === 'owner' && (
              <WorkspaceGitlab
                key={selected.workspaceId}
                client={client}
                workspaceId={selected.workspaceId}
                canChange={!selected.archivedAt}
              />
            )}

            <h3 className="workspace-settings__heading">Members</h3>
            {/* Keyed by role: losing the owner role starts it afresh. */}
            <WorkspaceAccess
              key={`${selected.workspaceId}:${selected.role}:${selected.archivedAt ?? ''}`}
              client={client}
              workspace={selected}
              me={me}
              onOwnAccessChanged={reloadAfterOwnAccessChange}
            />

            <h3 className="workspace-settings__heading">Documents</h3>
            <div className="trusted-workspace__documents">
              {documents === null ? (
                <p className="trusted-workspace__status">Loading documents...</p>
              ) : documents.length === 0 ? (
                <p className="trusted-workspace__status">{selected.name} has no documents yet.</p>
              ) : (
                documents.map((document) => {
                  const isCurrent = document.docId === currentDocId;
                  return (
                    <div
                      key={document.docId}
                      className={`trusted-workspace__document${isCurrent ? ' is-current' : ''}`}
                    >
                      <div className="trusted-workspace__document-main">
                        <span className="trusted-workspace__document-title">{document.title}</span>
                        <span className="trusted-workspace__document-meta">
                          {isCurrent ? 'Open now · ' : ''}
                          Edited {formatWhen(document.updatedAt)}
                        </span>
                      </div>
                      {confirmingDelete === document.docId ? (
                        <>
                          <span className="trusted-workspace__document-meta">
                            Delete for everyone in {selected.name}?
                          </span>
                          <Button
                            variant="danger-outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void remove(document.docId)}
                          >
                            Delete
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setConfirmingDelete(null)}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <>
                          {!isCurrent && (
                            <Button
                              variant="secondary"
                              size="sm"
                              icon={<FolderOpen size={12} />}
                              className="trusted-workspace__open"
                              onClick={() => onOpenDocument(document.docId)}
                            >
                              Open
                            </Button>
                          )}
                          {canEditWorkspace(selected) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              iconOnly
                              icon={<Trash2 size={12} />}
                              aria-label={`Delete ${document.title}`}
                              title={`Delete ${document.title}`}
                              onClick={() => setConfirmingDelete(document.docId)}
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {selected.role !== 'viewer' && (
              <>
                <div className="trusted-workspace__row">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<History size={12} />}
                    className="trusted-workspace__deleted-toggle"
                    aria-expanded={showDeleted}
                    onClick={() => setShowDeleted((shown) => !shown)}
                  >
                    {showDeleted ? 'Hide deleted documents' : 'Deleted documents'}
                  </Button>
                </div>
                {showDeleted && (
                  <DeletedDocuments
                    key={`${selected.workspaceId}:${deletions}:${selected.archivedAt ?? ''}`}
                    client={client}
                    workspace={selected}
                    isAdmin={me.isAdmin}
                    onRestored={(docId) => {
                      if (docId === currentDocId) announceWorkspaceChange();
                      void load();
                      void loadDocuments();
                    }}
                  />
                )}
              </>
            )}
          </>
        )}
      </div>
    </BaseModal>
  );
}
