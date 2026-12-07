/**
 * Reads that are held open until something changes.
 *
 * A browser following a team, or a presenter's position, could ask every
 * few seconds; instead it asks once and the store answers when there is
 * something new, the wait runs out, or the caller goes away. A change made
 * through this process wakes the readers at once. One made through another
 * instance of the store cannot, so each held read also looks for itself.
 */
import type { IncomingMessage } from 'http';

/** The longest a read is held open. Under the timeouts proxies commonly
 * apply to an idle request. */
export const MAX_WAIT_SECONDS = 25;
/** How often a held read looks for itself. */
const RECHECK_MS = 1000;

export interface ChangeWaiters {
  /** Wakes every read held on `key`. */
  changed(key: string): void;
  /** Resolves once `hasChanged` says so, after `seconds`, or when the
   * request is closed - whichever is first. */
  wait(
    request: IncomingMessage,
    key: string,
    hasChanged: () => Promise<boolean>,
    seconds: number,
  ): Promise<void>;
}

export function createChangeWaiters(): ChangeWaiters {
  /** Requests waiting in this process, by what they wait on. */
  const waiting = new Map<string, Set<() => void>>();
  return {
    changed(key) {
      for (const wake of waiting.get(key) ?? []) wake();
    },
    async wait(request, key, hasChanged, seconds) {
      if (await hasChanged()) return;
      await new Promise<void>((resolve) => {
        let wakers = waiting.get(key);
        if (!wakers) waiting.set(key, (wakers = new Set()));
        const done = () => {
          clearTimeout(deadline);
          clearInterval(recheck);
          request.off('close', done);
          wakers.delete(done);
          if (wakers.size === 0 && waiting.get(key) === wakers) waiting.delete(key);
          resolve();
        };
        const deadline = setTimeout(done, seconds * 1000);
        const recheck = setInterval(() => {
          void hasChanged().then(
            (yes) => yes && done(),
            () => done(),
          );
        }, RECHECK_MS);
        wakers.add(done);
        request.on('close', done);
      });
    },
  };
}
