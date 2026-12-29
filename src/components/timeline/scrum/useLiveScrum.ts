import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createScrumChannel } from '../../../collab/trusted/scrumChannel';
import type { TrustedStoreClient } from '../../../collab/trusted/trustedStoreClient';
import { useLiveChannel } from '../../../collab/trusted/useLiveChannel';
import type { LiveState } from '../../../domain/demos/livePresentation';
import type { ScrumPosition } from '../../../domain/timeline/scrumLive';

/** A workspace's scrum as someone presents it to the others' screens. */
export interface LiveScrum {
  /** Who is presenting and where they are, this browser included. */
  state: LiveState<ScrumPosition> | null;
  /** Whether this person may present here. */
  canPresent: boolean;
  /** Starts presenting, or moves. Stable, as is `stop`. */
  present(position: ScrumPosition): void;
  stop(): void;
}

/** Follows it for as long as the workspace's view is open. */
export function useLiveScrum(
  client: TrustedStoreClient,
  workspaceId: string,
  canEdit: boolean,
): LiveScrum {
  const channel = useMemo(() => createScrumChannel(client, workspaceId), [client, workspaceId]);
  const state = useLiveChannel(channel);
  // A store that predates it cannot carry it, so it is not offered.
  const isRefused = useSyncExternalStore(channel.subscribe, channel.isRefused);
  const present = useCallback((position: ScrumPosition) => channel.present(position), [channel]);
  const stop = useCallback(() => channel.stop(), [channel]);
  return useMemo(
    () => ({ state, canPresent: canEdit && !isRefused, present, stop }),
    [state, canEdit, isRefused, present, stop],
  );
}
