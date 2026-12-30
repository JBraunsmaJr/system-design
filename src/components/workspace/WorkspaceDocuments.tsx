import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Trash2 } from 'lucide-react';
import { Button } from '../../common/components/button/Button';
import type {
  TrustedDocument,
  TrustedStoreClient,
  TrustedWorkspace,
} from '../../collab/trusted/trustedStoreClient';
import { DeletedDocuments } from './DeletedDocuments';
import { SettingsCard } from './SettingsCard';
import { useAttempt } from './useAttempt';
import { canEditWorkspace, formatWhen, messageOf } from './useTrustedWorkspaces';

/** The documents in a workspace, to open or delete, and for editors the
 * deleted ones that can still come back. */
export function WorkspaceDocuments({
  client,
  workspace,
  currentDocId,
  isAdmin,
  onOpenDocument,
  onChanged,
}: {
  client: TrustedStoreClient;
  workspace: TrustedWorkspace;
  currentDocId: string;
  isAdmin: boolean;
  onOpenDocument: (docId: string) => void;
  /** This document was deleted, or came back. */
  onChanged: (docId: string) => void;
}) {
  const { workspaceId } = workspace;
  const [documents, setDocuments] = useState<TrustedDocument[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  /** Bumped when a document is deleted, so an open deleted list reloads. */
  const [deletions, setDeletions] = useState(0);
  const { busy, error, attempt } = useAttempt();

  const load = useCallback(async () => {
    try {
      setDocuments(await client.listDocuments(workspaceId));
      setProblem(null);
    } catch (cause) {
      setDocuments([]);
      setProblem(messageOf(cause));
    }
  }, [client, workspaceId]);

  useEffect(() => {
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) return load();
    });
    return () => {
      canceled = true;
    };
  }, [load]);

  const remove = (docId: string) =>
    attempt(async () => {
      await client.deleteDocument(docId);
      setConfirming(null);
      setDeletions((count) => count + 1);
      onChanged(docId);
      await load();
    }, 'The document was not deleted. Check your connection and try again.');

  return (
    <>
      <SettingsCard title="Documents">
        {(error ?? problem) && (
          <p className="trusted-workspace__error" role="alert">
            {error ?? problem}
          </p>
        )}
        <div className="trusted-workspace__documents">
          {documents === null ? (
            <p className="trusted-workspace__status">Loading documents...</p>
          ) : documents.length === 0 ? (
            <p className="trusted-workspace__status">{workspace.name} has no documents yet.</p>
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
                  {confirming === document.docId ? (
                    <>
                      <span className="trusted-workspace__document-meta">Delete for everyone?</span>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={busy}
                        onClick={() => void remove(document.docId)}
                      >
                        Delete
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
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
                      {canEditWorkspace(workspace) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          icon={<Trash2 size={12} />}
                          aria-label={`Delete ${document.title}`}
                          title={`Delete ${document.title}`}
                          onClick={() => setConfirming(document.docId)}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </SettingsCard>

      {workspace.role !== 'viewer' && (
        <SettingsCard
          title="Deleted documents"
          hint="Kept for a while after they are deleted, so they can be restored."
          action={
            <Button
              variant="secondary"
              size="sm"
              className="trusted-workspace__deleted-toggle"
              aria-expanded={showDeleted}
              onClick={() => setShowDeleted((shown) => !shown)}
            >
              {showDeleted ? 'Hide' : 'Show'}
            </Button>
          }
        >
          {showDeleted && (
            <DeletedDocuments
              key={`${workspaceId}:${deletions}:${workspace.archivedAt ?? ''}`}
              client={client}
              workspace={workspace}
              isAdmin={isAdmin}
              onRestored={(docId) => {
                onChanged(docId);
                void load();
              }}
            />
          )}
        </SettingsCard>
      )}
    </>
  );
}
