import { useCallback, useEffect, useRef, useState } from 'react';
import { StoreClientError } from '../../collab/access/storeErrors';
import { announceWorkspaceChange } from '../../collab/trusted/workspaceSyncState';
import { newDocumentId } from '../../domain/storage/documentStore';
import type {
  TrustedDocument,
  TrustedMe,
  TrustedStoreClient,
  TrustedWorkspace,
} from '../../collab/trusted/trustedStoreClient';

export type WorkspacesPhase = 'loading' | 'offline' | 'signed-out' | 'ready';

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const canEditWorkspace = (workspace: TrustedWorkspace | null) =>
  workspace !== null && workspace.role !== 'viewer' && workspace.archivedAt === null;

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

/**
 * Who is signed in to the store, the workspaces they can see, and which of
 * them (if any) the open document is in.
 *
 * Shared by the toolbar's document switcher and the workspace settings
 * window, each of which exists only while it is open: nothing here is loaded
 * until one of them is. With no store (`client` null) it reports ready,
 * with no workspaces.
 */
export function useTrustedWorkspaces(client: TrustedStoreClient | null, currentDocId: string) {
  const [phase, setPhase] = useState<WorkspacesPhase>('loading');
  const [me, setMe] = useState<TrustedMe | null>(null);
  const [workspaces, setWorkspaces] = useState<TrustedWorkspace[]>([]);
  /** Where the open document is, if it is in a workspace this person sees. */
  const [currentIn, setCurrentIn] = useState<TrustedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Whether the open document was in a workspace when last looked at. */
  const wasInWorkspace = useRef<boolean | null>(null);

  const load = useCallback(async () => {
    // No store: nothing to load, and nothing wrong.
    if (!client) {
      setPhase('ready');
      return;
    }
    try {
      const [who, list, current] = await Promise.all([
        client.me(),
        // Archived ones too: the store only includes them for an
        // administrator, the one person who can bring them back.
        client.listWorkspaces({ includeArchived: true }),
        // A document deleted from its workspace is, here, not in one.
        client.findDocument(currentDocId).catch((cause) => {
          if (cause instanceof StoreClientError && cause.reason === 'deleted') return null;
          throw cause;
        }),
      ]);
      setMe(who);
      setWorkspaces(list);
      setCurrentIn(current);
      // The open document has entered or left a workspace since this last
      // looked - restored by someone else, say. Syncing should follow; it
      // does nothing if it already agrees.
      if (wasInWorkspace.current !== (current !== null)) {
        wasInWorkspace.current = current !== null;
        announceWorkspaceChange();
      }
      setPhase('ready');
    } catch (cause) {
      if (cause instanceof StoreClientError && cause.reason === 'unauthenticated') {
        setPhase('signed-out');
      } else if (cause instanceof StoreClientError && cause.reason === 'offline') {
        setPhase('offline');
      } else {
        setPhase('ready');
        setError(messageOf(cause));
      }
    }
  }, [client, currentDocId]);

  useEffect(() => {
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) return load();
    });
    return () => {
      canceled = true;
    };
  }, [load]);

  return { phase, me, workspaces, currentIn, error, setError, load };
}

/**
 * Puts a copy of the open document in a workspace, under a new id, and
 * returns that id.
 *
 * A copy, not the document itself, because a browser's first document has
 * the same id in every browser ("local"). Sharing that id would make every
 * teammate's own first document the same document as this one the moment
 * they signed in, merging their private work into the workspace. A fresh id
 * belongs to this document alone.
 */
export async function addDocumentCopy(
  client: TrustedStoreClient,
  workspaceId: string,
  title: string,
  state: Uint8Array,
): Promise<string> {
  const docId = newDocumentId();
  const created = await client.createDocument(workspaceId, { docId, title });
  await client.documentLog(docId).append(state, created.version);
  return docId;
}
