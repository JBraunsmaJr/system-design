/**
 * A workspace's security record, opened while it is wanted
 * (workspaceSecurity.ts): all along in the workspace's own view, and in one
 * of its documents only while something there shows it.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { SecurityStore } from '../stores/yjsSecurityStore.ts';
import {
  readOnlyStore,
  type UndoController,
  undoableStore,
  undoControllerFor,
} from '../stores/undoManager.ts';
import type { TrustedStoreClient } from './trustedStoreClient.ts';
import { openWorkspaceSecurity, type WorkspaceSecurity } from './workspaceSecurity.ts';

const neverChanges = () => () => {};
const no = () => false;

export interface OpenedSecurity {
  /** Null until the store has answered, and where it keeps none. */
  store: SecurityStore | null;
  /** The store is older than this, and keeps none. */
  isUnavailable: boolean;
  undo: UndoController | null;
}

export function useWorkspaceSecurity({
  client,
  workspaceId,
  readOnly,
  onRefused,
}: {
  client: TrustedStoreClient | null;
  /** Null while it is not wanted. */
  workspaceId: string | null;
  readOnly: boolean;
  /** Must be stable. */
  onRefused: () => void;
}): OpenedSecurity {
  const [opened, setOpened] = useState<WorkspaceSecurity | null>(null);
  useEffect(() => {
    if (!client || !workspaceId) return;
    const security = openWorkspaceSecurity({
      workspaceId,
      log: client.workspaceSecurityLog(workspaceId),
      findings: client.workspaceScanFindings(workspaceId),
      readOnly,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened(security);
    });
    const leaving = () => security.flushOnExit();
    globalThis.addEventListener?.('pagehide', leaving);
    return () => {
      canceled = true;
      globalThis.removeEventListener?.('pagehide', leaving);
      setOpened(null);
      security.close();
    };
  }, [client, workspaceId, readOnly]);

  const synced = useSyncExternalStore(
    opened ? opened.subscribe : neverChanges,
    opened ? opened.isSynced : no,
  );
  const isUnavailable = useSyncExternalStore(
    opened ? opened.subscribe : neverChanges,
    opened ? opened.isUnavailable : no,
  );
  const undo = useMemo(
    () => (opened && synced && !readOnly ? undoControllerFor(opened.doc) : null),
    [opened, synced, readOnly],
  );
  const store = useMemo(() => {
    if (!opened || !synced) return null;
    return undo ? undoableStore(opened.store, undo) : readOnlyStore(opened.store, onRefused);
  }, [opened, synced, undo, onRefused]);
  return { store, isUnavailable, undo };
}
