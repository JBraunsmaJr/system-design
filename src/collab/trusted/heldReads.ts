/**
 * How many reads this page lets the store hold open at once.
 *
 * Everything that follows the store (a workspace's team and work, comments,
 * a presentation, planning poker) asks it to hold a read until something
 * changes. Over HTTP/1.1 a browser opens six connections to one address, and
 * a workspace document follows six things: with all of them held, whatever
 * is asked next, a save included, waits up to 20 seconds for one to end.
 *
 * So only some are held. A read that finds no place free waits a moment for
 * one, then asks without being held, which the store answers at once: what
 * it follows arrives within that moment instead of immediately. Places are
 * given in the order they were asked for, so everyone gets one in turn.
 */

/** Half of a browser's six: room for two of its windows, or for saves. */
export const MAX_HELD_READS = 3;
/** How long to wait for a place, and so how often one without asks. */
export const HELD_READ_TURN_MS = 2000;

export interface HeldReads {
  /**
   * Runs a read, saying whether the store may hold it. `signal` ends the
   * wait for a place; the read then runs, and ends itself on the same signal.
   */
  run<T>(read: (held: boolean) => Promise<T>, signal?: AbortSignal): Promise<T>;
}

export function createHeldReads(
  limit: number = MAX_HELD_READS,
  turnMs: number = HELD_READ_TURN_MS,
): HeldReads {
  let held = 0;
  const waiting: ((given: boolean) => void)[] = [];

  function place(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (held < limit) {
      held += 1;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const settle = (given: boolean) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', giveUp);
        const index = waiting.indexOf(settle);
        if (index !== -1) waiting.splice(index, 1);
        resolve(given);
      };
      const giveUp = () => settle(false);
      const timer = setTimeout(giveUp, turnMs);
      signal?.addEventListener('abort', giveUp);
      waiting.push(settle);
    });
  }

  return {
    async run(read, signal) {
      if (!(await place(signal))) return read(false);
      try {
        return await read(true);
      } finally {
        // Handed on, not given up and taken again.
        const next = waiting.shift();
        if (next) next(true);
        else held -= 1;
      }
    },
  };
}

const byStore = new Map<string, HeldReads>();

/** The one count for a store, however many clients this page has for it. */
export function heldReadsOf(baseUrl: string): HeldReads {
  let reads = byStore.get(baseUrl);
  if (!reads) byStore.set(baseUrl, (reads = createHeldReads()));
  return reads;
}
