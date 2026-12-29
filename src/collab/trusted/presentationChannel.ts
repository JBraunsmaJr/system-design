/**
 * Following and giving a live presentation of a document's demo
 * (liveChannel.ts).
 */
import {
  type LivePosition,
  parseLivePosition,
  samePosition,
} from '../../domain/demos/livePresentation';
import { createLiveChannel, type LiveChannel, type LiveTimers } from './liveChannel';
import type { TrustedStoreClient } from './trustedStoreClient';

export { HEARTBEAT_MS } from './liveChannel';

export type PresentationChannel = LiveChannel<LivePosition>;

export function createPresentationChannel({
  client,
  docId,
  ...timers
}: {
  client: Pick<TrustedStoreClient, 'presentation' | 'present' | 'endPresentation'>;
  docId: string;
} & LiveTimers): PresentationChannel {
  return createLiveChannel<LivePosition>({
    read: (options) => client.presentation(docId, options),
    write: (position) => client.present(docId, position),
    end: (options) => client.endPresentation(docId, options),
    parse: parseLivePosition,
    same: samePosition,
    ...timers,
  });
}
