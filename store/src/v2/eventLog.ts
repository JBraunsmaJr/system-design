/**
 * A log of events kept beside a document, and read back by folding them.
 *
 * Some of what is said about a document is not part of it: the feedback on
 * its demos (feedbackRoutes.ts) and the comments on its requirements
 * (commentRoutes.ts). Each is kept as a log of its own in the document
 * service - no catalog row, reached only through the document - so that
 * someone who may only read the document can add to it and has still
 * changed nothing else.
 *
 * The log holds small JSON events. Where it stands is those events applied
 * in order. One that has grown long is replaced by a single snapshot event
 * of where it stands.
 */
import { StoreError } from '../documentService.ts';
import type { V2Context } from './context.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const isMissing = (error: unknown) =>
  error instanceof StoreError && error.reason === 'not-found';

export interface EventLogOptions<Event, State> {
  /** The kind its blobs are stored under. */
  kind: string;
  /** Where a log with these events stands. Events are in the order they
   * were written; ones that could not be read are left out. */
  fold(events: Event[]): State;
  /** The one event that stands for a whole state. */
  snapshot(state: State): Event;
  /** Events after which the log is rewritten as one snapshot. */
  compactAfter: number;
}

export interface EventLog<Event, State> {
  /** Where the log stands. One that was never written to is at version 0. */
  read(context: V2Context, logId: string): Promise<{ version: number; state: State }>;
  /** The log's version alone, 0 when it was never written to. */
  version(context: V2Context, logId: string): Promise<number>;
  /** Appends events, making the log if this is the first, and then tidies
   * a log that has grown long. */
  append(context: V2Context, logId: string, ...events: Event[]): Promise<void>;
}

export function createEventLog<Event, State>(
  options: EventLogOptions<Event, State>,
): EventLog<Event, State> {
  const bytesOf = (event: Event) => encoder.encode(JSON.stringify(event));

  async function readAll(context: V2Context, logId: string) {
    try {
      const { record, blobs } = await context.deps.documents.read(logId);
      const events: Event[] = [];
      for (const blob of blobs) {
        try {
          events.push(JSON.parse(decoder.decode(blob.bytes)) as Event);
        } catch {
          // Not an event: skipped, as if it had not been written.
        }
      }
      return { version: record.version, state: options.fold(events), count: blobs.length };
    } catch (error) {
      if (!isMissing(error)) throw error;
      return { version: 0, state: options.fold([]), count: 0 };
    }
  }

  /** Two people writing first at once both succeed: the second finds the
   * first one's log. */
  async function ensure(context: V2Context, logId: string): Promise<void> {
    try {
      await context.deps.documents.head(logId);
      return;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    try {
      await context.deps.documents.create({ docId: logId });
    } catch (error) {
      if (!(error instanceof StoreError && error.reason === 'conflict')) throw error;
    }
  }

  /** Rewrites a long log as one snapshot. Only if nothing was appended
   * since it was read: otherwise the next write tries again. */
  async function tidy(context: V2Context, logId: string): Promise<void> {
    const log = await readAll(context, logId);
    if (log.count <= options.compactAfter) return;
    await context.deps.documents
      .compact(logId, {
        kind: options.kind,
        bytes: bytesOf(options.snapshot(log.state)),
        expectedVersion: log.version,
      })
      .catch(() => {});
  }

  return {
    async read(context, logId) {
      const { version, state } = await readAll(context, logId);
      return { version, state };
    },
    async version(context, logId) {
      try {
        return (await context.deps.documents.head(logId)).version;
      } catch (error) {
        if (!isMissing(error)) throw error;
        return 0;
      }
    },
    async append(context, logId, ...events) {
      if (events.length === 0) return;
      await ensure(context, logId);
      for (const event of events) {
        await context.deps.documents.append({
          docId: logId,
          kind: options.kind,
          bytes: bytesOf(event),
        });
      }
      await tidy(context, logId);
    },
  };
}
