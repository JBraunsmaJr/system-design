import { useCallback, useEffect, useState } from 'react';
import type { ToastType } from '../../common/components/toast/Toast';
import {
  findAddressedItem,
  type ItemTarget,
  readItemAddress,
  withoutItemAddress,
} from '../../domain/requirements/itemAddress';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes';

/** The item this page was opened on (itemAddress.ts), read once. */
export const BOOT_ITEM_ADDRESS = readItemAddress(globalThis.location?.href ?? '');

/**
 * Takes the item out of the address bar. Only once it has been shown, or
 * cannot be: signing in returns to the address as it stands, so someone who
 * follows a link signed out still arrives at the item.
 */
export function clearItemAddress(): void {
  const href = withoutItemAddress(window.location.href);
  if (href !== window.location.href) {
    window.history.replaceState(window.history.state, '', href);
  }
}

/** How long after everything has arrived an item is given to appear. */
const SETTLE_MS = 1500;

export interface UseItemTargetOptions {
  /** The open document's items. */
  items: readonly RequirementItem[];
  /** Resolves once what this browser holds of the document is in. */
  documentReady: Promise<void>;
  /** There is a store to hear from before the document is all here. */
  hasStore: boolean;
  /** The store has said whether it has the document, and sent it if so. */
  storeSettled: boolean;
  /** Nobody is signed in to the store, and they could be. */
  signedOut: boolean;
  /** Must be stable. */
  onNavigateToRequirement: (itemId: string) => void;
  /** Must be stable. */
  onShowComment: (commentId: string) => void;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
}

/**
 * Going to an item of the open document, from a link or a notification.
 * The document may still be arriving from the store: it goes once the item
 * is there, and says so if it turns out not to be.
 *
 * Performance contract (see src/app/README.md): this hook runs inside App's
 * render, so it adds no component. It holds one piece of state, which only
 * changes when something is to be gone to, and looks through the items only
 * while there is.
 */
export function useItemTarget({
  items,
  documentReady,
  hasStore,
  storeSettled,
  signedOut,
  onNavigateToRequirement,
  onShowComment,
  showToast,
}: UseItemTargetOptions): (target: ItemTarget) => void {
  const [target, setTarget] = useState<ItemTarget | null>(
    BOOT_ITEM_ADDRESS && !BOOT_ITEM_ADDRESS.workspaceId ? BOOT_ITEM_ADDRESS : null,
  );
  const foundId = target ? (findAddressedItem(items, target.itemId)?.id ?? null) : null;

  useEffect(() => {
    if (!target || !foundId) return;
    const frame = requestAnimationFrame(() => {
      onNavigateToRequirement(foundId);
      if (target.commentId) onShowComment(target.commentId);
      setTarget(null);
      clearItemAddress();
    });
    return () => cancelAnimationFrame(frame);
  }, [target, foundId, onNavigateToRequirement, onShowComment]);

  const missing = target !== null && foundId === null;
  const wantedId = target?.itemId ?? null;
  useEffect(() => {
    if (!missing || (hasStore && !storeSettled && !signedOut)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let canceled = false;
    void documentReady.then(() => {
      if (canceled) return;
      timer = setTimeout(() => {
        if (signedOut) {
          // The address keeps it, so signing in comes back to it.
          showToast(
            `Sign in to open ${wantedId}`,
            'info',
            'This browser does not have it. If it is in a workspace of yours, signing in opens it.',
          );
          return;
        }
        setTarget(null);
        clearItemAddress();
        showToast(
          `${wantedId} is not here`,
          'info',
          'It may have been deleted or given another id. Or its document is only in the browser of whoever sent the link, or in a workspace you are not in.',
        );
      }, SETTLE_MS);
    });
    return () => {
      canceled = true;
      if (timer) clearTimeout(timer);
    };
  }, [missing, wantedId, hasStore, storeSettled, signedOut, documentReady, showToast]);

  return useCallback((next: ItemTarget) => setTarget(next), []);
}
