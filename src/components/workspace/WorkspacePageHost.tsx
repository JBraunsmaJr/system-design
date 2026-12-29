import { useEffect, useMemo, useRef } from 'react';
import type { LinkableDocumentList } from '../../collab/sync/linkableDocuments';
import type { Notification } from '../../domain/requirements/notifications';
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
 * is not shown: the document beneath is, and when they followed a link to
 * one of its items they are told why.
 */
export function WorkspacePageHost(props: {
  storeUrl: string;
  workspaceId: string;
  currentDocId: string;
  opensHere: boolean;
  onOpensHereChange: (opensHere: boolean, name: string) => void;
  onOpenDocument: (docId: string) => void;
  onClose: () => void;
  /** An item to open the view on. */
  focusItemId?: string | null;
  /** A comment on it to bring into view, and that it has been. */
  focusCommentId?: string | null;
  onCommentFocusHandled?: () => void;
  /** It has been shown, or cannot be. Must be stable. */
  onFocusHandled?: () => void;
  /** The documents that can be jumped to. Must be stable. */
  listDocuments: () => Promise<LinkableDocumentList>;
  /** Goes to what a notification is about. */
  onOpenNotification: (notification: Notification) => void;
  showToast: (message: string, type?: ToastType, description?: string) => void;
  /** Injected for tests. */
  client?: TrustedStoreClient;
}) {
  const { storeUrl, workspaceId, currentDocId, onClose, onOpensHereChange } = props;
  const { focusItemId = null, onFocusHandled, showToast } = props;
  const client = useMemo(
    () => props.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
    [props.client, storeUrl],
  );
  const { phase, workspaces } = useTrustedWorkspaces(client, currentDocId);
  const workspace = workspaces.find((w) => w.workspaceId === workspaceId) ?? null;
  const missing = (phase === 'ready' && !workspace) || phase === 'signed-out';
  const signedOut = phase === 'signed-out';
  useEffect(() => {
    if (!missing) return;
    if (focusItemId && signedOut) {
      // Not handled: the address keeps the item, and signing in returns there.
      showToast(`Sign in to open ${focusItemId}`, 'info', 'It is in a workspace.');
    } else if (focusItemId) {
      showToast(
        `${focusItemId} cannot be opened`,
        'info',
        'It is in a workspace you are not in, or that is gone. An owner of the workspace can add you.',
      );
      onFocusHandled?.();
    }
    onClose();
  }, [missing, signedOut, focusItemId, onFocusHandled, showToast, onClose]);
  const offline = phase === 'offline' && !workspace;
  const saidOffline = useRef(false);
  useEffect(() => {
    if (!offline || !focusItemId || saidOffline.current) return;
    saidOffline.current = true;
    showToast(
      `${focusItemId} cannot be opened right now`,
      'info',
      "The workspace's store cannot be reached. Reload the page to try again.",
    );
  }, [offline, focusItemId, showToast]);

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
      focusItemId={focusItemId}
      onFocusHandled={onFocusHandled}
      listDocuments={props.listDocuments}
      onOpenNotification={props.onOpenNotification}
      showToast={showToast}
    />
  );
}
