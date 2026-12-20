import { useEffect, useMemo } from 'react';
import type { ToastType } from '../../common/components/toast/Toast';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
} from '../../collab/trusted/trustedStoreClient';
import { useTrustedWorkspaces } from './useTrustedWorkspaces';
import { WorkspacePage } from './WorkspacePage';

/**
 * A workspace's own view, opened from the toolbar's document switcher or
 * when the notebook starts (landing.ts). Finds the workspace and the
 * signed-in person's role in it, which the view needs, and shows it once
 * they are known. A workspace this person is not in, or is signed out of,
 * is not shown: the document beneath is.
 */
export function WorkspacePageHost(props: {
  storeUrl: string;
  workspaceId: string;
  currentDocId: string;
  opensHere: boolean;
  onOpensHereChange: (opensHere: boolean, name: string) => void;
  onOpenDocument: (docId: string) => void;
  onClose: () => void;
  showToast: (message: string, type?: ToastType, description?: string) => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}) {
  const { storeUrl, workspaceId, currentDocId, onClose, onOpensHereChange } = props;
  const client = useMemo(
    () => props.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
    [props.client, storeUrl],
  );
  const { phase, workspaces } = useTrustedWorkspaces(client, currentDocId);
  const workspace = workspaces.find((w) => w.workspaceId === workspaceId) ?? null;
  const missing = (phase === 'ready' && !workspace) || phase === 'signed-out';
  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);

  if (!workspace) return null;
  return (
    <WorkspacePage
      storeUrl={storeUrl}
      workspace={workspace}
      currentDocId={currentDocId}
      opensHere={props.opensHere}
      onOpensHereChange={(opensHere) => onOpensHereChange(opensHere, workspace.name)}
      onOpenDocument={props.onOpenDocument}
      onClose={onClose}
      showToast={props.showToast}
    />
  );
}
