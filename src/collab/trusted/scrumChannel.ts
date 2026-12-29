/** Following and presenting a workspace's scrum (liveChannel.ts). */
import {
  parseScrumPosition,
  sameScrumPosition,
  type ScrumPosition,
} from '../../domain/timeline/scrumLive';
import { createLiveChannel, type LiveChannel } from './liveChannel';
import type { TrustedStoreClient } from './trustedStoreClient';

export function createScrumChannel(
  client: Pick<TrustedStoreClient, 'scrum' | 'presentScrum' | 'endScrum'>,
  workspaceId: string,
): LiveChannel<ScrumPosition> {
  return createLiveChannel({
    read: (options) => client.scrum(workspaceId, options),
    write: (position) => client.presentScrum(workspaceId, position),
    end: (options) => client.endScrum(workspaceId, options),
    parse: parseScrumPosition,
    same: sameScrumPosition,
  });
}
