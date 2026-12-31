/**
 * What the workspace marks its demos with, for the open document or the
 * workspace's own view.
 *
 * Kept in this browser once known, so that a demo is still marked when the
 * store cannot be reached. Asked again when someone comes back to the tab,
 * when a workspace changes, and before an export (`refresh`).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  NO_WORKSPACE_MARKING,
  normalizeMarking,
  type WorkspaceMarking,
} from '../../domain/classification/marking.ts';
import type { TrustedStoreClient } from './trustedStoreClient.ts';
import { WORKSPACE_CHANGED_EVENT } from './workspaceSyncState.ts';

export interface WorkspaceMarkingSource {
  marking: WorkspaceMarking;
  /** Asks the store again; what it said, or the last that is known. */
  refresh: () => Promise<WorkspaceMarking>;
}

const UNKNOWN: WorkspaceMarking = { status: 'unknown' };
const rememberKey = (workspaceId: string) => `system-design:workspace-marking:${workspaceId}`;

function remembered(workspaceId: string): WorkspaceMarking {
  try {
    const marking = localStorage.getItem(rememberKey(workspaceId));
    return marking === null ? UNKNOWN : { status: 'known', marking, isStale: true };
  } catch {
    return UNKNOWN;
  }
}

export function useWorkspaceMarking(
  client: Pick<TrustedStoreClient, 'getWorkspace'> | null,
  workspaceId: string | null,
): WorkspaceMarkingSource {
  const [answer, setAnswer] = useState<{ workspaceId: string; marking: WorkspaceMarking } | null>(
    null,
  );

  const refresh = useCallback(async (): Promise<WorkspaceMarking> => {
    if (!client || !workspaceId) return NO_WORKSPACE_MARKING;
    let marking: WorkspaceMarking;
    try {
      const { classification } = await client.getWorkspace(workspaceId);
      // An older store does not say: that is not the same as none.
      marking =
        classification === undefined
          ? remembered(workspaceId)
          : { status: 'known', marking: normalizeMarking(classification ?? '') };
    } catch {
      marking = remembered(workspaceId);
    }
    if (marking.status === 'known' && !marking.isStale) {
      try {
        localStorage.setItem(rememberKey(workspaceId), marking.marking);
      } catch {
        // Only what an offline demo would be marked with.
      }
    }
    // The same answer is the same object: coming back to the tab does not
    // render the app again.
    setAnswer((last) =>
      last?.workspaceId === workspaceId && JSON.stringify(last.marking) === JSON.stringify(marking)
        ? last
        : { workspaceId, marking },
    );
    return marking;
  }, [client, workspaceId]);

  useEffect(() => {
    if (!client || !workspaceId) return;
    const ask = () => void refresh();
    void Promise.resolve().then(ask);
    globalThis.addEventListener?.('focus', ask);
    globalThis.addEventListener?.(WORKSPACE_CHANGED_EVENT, ask);
    return () => {
      globalThis.removeEventListener?.('focus', ask);
      globalThis.removeEventListener?.(WORKSPACE_CHANGED_EVENT, ask);
    };
  }, [client, workspaceId, refresh]);

  return useMemo(() => {
    const marking =
      !client || !workspaceId
        ? NO_WORKSPACE_MARKING
        : answer?.workspaceId === workspaceId
          ? answer.marking
          : remembered(workspaceId);
    return { marking, refresh };
  }, [client, workspaceId, answer, refresh]);
}
