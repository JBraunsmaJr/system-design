/**
 * A workspace's GitLab token as it is kept, and when its owners are to be
 * warned that it runs out. What it is used for is in gitlabRoutes.ts.
 */
import { workspaceGitlabLogId } from '../documentCatalog.ts';
import type { V2Context } from './context.ts';
import { createEventLog } from './eventLog.ts';

export interface SavedToken {
  /** Differs for every token saved, so nothing one was told is given to
   * another. */
  id: string;
  sealed: string;
  setAt: string;
  setBy: { userId: string; name: string | null };
  /** The day it stops working, YYYY-MM-DD, at its start in UTC. Null when
   * GitLab does not say. */
  expiresAt: string | null;
  canWrite: boolean;
}

interface State {
  token: SavedToken | null;
}
type Event = { t: 'token'; token: SavedToken | null };

const gitlabLog = createEventLog<Event, State>({
  kind: 'gitlab',
  fold: (events) => ({ token: events[events.length - 1]?.token ?? null }),
  snapshot: ({ token }) => ({ t: 'token', token }),
  // One entry only: a token that was replaced or removed is not kept.
  compactAfter: 1,
});

export const readToken = async (
  context: V2Context,
  workspaceId: string,
): Promise<SavedToken | null> =>
  (await gitlabLog.read(context, workspaceGitlabLogId(workspaceId))).state.token;

export const saveToken = (
  context: V2Context,
  workspaceId: string,
  token: SavedToken | null,
): Promise<void> =>
  gitlabLog.append(context, workspaceGitlabLogId(workspaceId), { t: 'token', token });

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days before the end that owners are told, and told again. The first
 * leaves time to ask someone for a new token. */
export const WARN_DAYS = [14, 3, 0] as const;

/** Which of the warnings is due, by its number of days; null for none. */
export function warningDue(expiresAt: string | null, now = Date.now()): number | null {
  const left = expiresAt === null ? NaN : (Date.parse(expiresAt) - now) / DAY_MS;
  // The last one that applies: told of the end, not that it is near.
  return WARN_DAYS.filter((days) => left <= days).at(-1) ?? null;
}
