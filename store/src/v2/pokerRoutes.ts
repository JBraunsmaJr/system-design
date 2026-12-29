/**
 * /v2 planning poker: a team estimating a document's work items together.
 *
 *   GET    /v2/documents/:docId/poker?since=   the session, as the caller may see it
 *   PUT    /v2/documents/:docId/poker          join, choose an item, vote, reveal...
 *   DELETE /v2/documents/:docId/poker          end the session
 *
 * and the same for a workspace, to estimate the work that belongs to it
 * from its board, with no document:
 *
 *   GET    /v2/workspaces/:id/poker?since=     the session, as the caller may see it
 *   PUT    /v2/workspaces/:id/poker            join, choose an item, vote, reveal...
 *   DELETE /v2/workspaces/:id/poker            end the session
 *
 * A workspace's session and those of its documents are separate ones.
 *
 * The point of planning poker is that nobody sees anyone else's estimate
 * until everyone has given theirs. If the votes travelled between browsers,
 * "hidden" would be a promise each browser made about what it chose to
 * draw. Here it is the store's to keep: until a round is revealed, a reply
 * says WHO has voted and gives a value only for the caller's own vote.
 *
 * The session names the item being estimated by id and carries none of the
 * document's content; everyone shows the item from their own copy. The
 * agreed number is recorded here so that everyone sees it, and written to
 * the item by the browser of whoever chose it, as an ordinary change to
 * the document. Names are the callers', from their sign-in, never taken
 * from a request.
 *
 * Anyone who may read the document may watch; taking part needs the right
 * to change it, because the outcome is a change to it. Whoever starts the
 * session hosts it: only the host may reveal the votes or call for another
 * round, so that nobody turns the cards over while others are still
 * choosing. Any participant may put an item on the table or record the
 * number agreed. A host who leaves, or is not heard from, hands the session
 * to whoever has been in it longest - a session must not be left with
 * nobody able to reveal.
 *
 * It is kept the way a live presentation is: a log in the document service
 * with no catalog row, holding one small snapshot that each write replaces.
 * It is not part of the document and does not change its version.
 *
 * A participant whose browser closes says nothing, so a participant is
 * only counted for a while after they were last heard from, and a session
 * with nobody in it is over; each browser says it is still there every few
 * seconds.
 */
import { StoreError } from '../documentService.ts';
import { positiveInt } from '../httpService.ts';
import { pokerLogId, workspacePokerLogId } from '../documentCatalog.ts';
import type { WorkspaceAction } from '../permissions.ts';
import { documentFor, fail, methodNotAllowed, type V2Context, workspaceFor } from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';

/** How long after they were last heard from someone still counts as in the
 * session. The editor says so again well inside this. */
export const POKER_PRESENT_SECONDS = 45;
const MAX_ID_LENGTH = 200;
const MAX_POINTS = 1000;
const MAX_PARTICIPANTS = 100;
/** Two people writing at once: the second reads again and retries. */
const WRITE_ATTEMPTS = 6;

/** A number of points, or "?" for "I can't say". */
type Vote = number | '?';

interface Session {
  /** The item being estimated, or null between items. */
  itemId: string | null;
  /** Goes up with every item and every re-vote: a vote names the round it
   * was cast in, so one sent as the round changed is not counted in the next. */
  round: number;
  revealed: boolean;
  /** The number the team settled on for this item. */
  decided: number | null;
  votes: Record<string, Vote>;
  people: Record<string, { name: string | null; seenAt: string; joinedAt?: string }>;
  /** Who hosts: see hostOf. */
  hostId?: string;
  /**
   * Which of the document's work the team is going through - a program
   * increment, say - as the editor names it. Opaque here: it is how every
   * browser arrives at the same queue from its own copy of the document.
   */
  scopeId?: string | null;
}

interface Stored {
  session: Session | null;
  at: string;
}

const waiters = createChangeWaiters();
const isMissing = (error: unknown) => error instanceof StoreError && error.reason === 'not-found';
const isConflict = (error: unknown) => error instanceof StoreError && error.reason === 'conflict';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const isVote = (value: unknown): value is Vote =>
  value === '?' ||
  (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_POINTS);

/** What is stored, or nothing: a snapshot this code did not write is
 * treated as no session rather than trusted. */
function parseStored(bytes: Uint8Array | undefined): Stored | null {
  if (!bytes) return null;
  try {
    const value = JSON.parse(decoder.decode(bytes)) as Partial<Stored>;
    if (!value || typeof value.at !== 'string') return null;
    const session = value.session;
    if (!session) return { session: null, at: value.at };
    if (
      typeof session.round !== 'number' ||
      !session.people ||
      typeof session.people !== 'object' ||
      !session.votes ||
      typeof session.votes !== 'object'
    ) {
      return null;
    }
    return { session, at: value.at };
  } catch {
    return null;
  }
}

async function readStored(
  context: V2Context,
  logId: string,
): Promise<{ version: number; stored: Stored | null }> {
  try {
    const { record, blobs } = await context.deps.documents.read(logId);
    return { version: record.version, stored: parseStored(blobs[blobs.length - 1]?.bytes) };
  } catch (error) {
    if (!isMissing(error)) throw error;
    return { version: 0, stored: null };
  }
}

const isPresent = (seenAt: string, now: number) =>
  now - Date.parse(seenAt) < POKER_PRESENT_SECONDS * 1000;

/** The session with the people not heard from lately left out, or null
 * when that leaves nobody: a session is the people in it. */
function liveSession(stored: Stored | null, now = Date.now()): Session | null {
  const session = stored?.session;
  if (!session) return null;
  const people = Object.fromEntries(
    Object.entries(session.people).filter(([, person]) => isPresent(person.seenAt, now)),
  );
  if (Object.keys(people).length === 0) return null;
  return { ...session, people };
}

/**
 * Who hosts: whoever started the session while they are in it, else
 * whoever has been in it longest.
 */
function hostOf(session: Session): string | null {
  if (session.hostId && session.hostId in session.people) return session.hostId;
  const [first] = Object.entries(session.people).sort(
    ([a, personA], [b, personB]) =>
      (personA.joinedAt ?? personA.seenAt).localeCompare(personB.joinedAt ?? personB.seenAt) ||
      (a < b ? -1 : 1),
  );
  return first?.[0] ?? null;
}

/** Whose session it is, and how the store knows who may do what in it. */
interface Place {
  logId: string;
  /** Named in every reply. */
  names: { docId: string } | { workspaceId: string };
  allow(action: WorkspaceAction): Promise<unknown>;
}

function pokerJson(
  context: V2Context,
  place: Place,
  { version, stored }: { version: number; stored: Stored | null },
) {
  const me = context.caller.principal.userId;
  const session = liveSession(stored);
  const hostId = session ? hostOf(session) : null;
  return {
    ...place.names,
    version,
    live: session !== null,
    itemId: session?.itemId ?? null,
    round: session?.round ?? 0,
    revealed: session?.revealed ?? false,
    decided: session?.decided ?? null,
    people: session
      ? Object.entries(session.people)
          .map(([userId, person]) => {
            const vote = session.votes[userId];
            return {
              userId,
              name: person.name,
              me: userId === me,
              host: userId === hostId,
              voted: vote !== undefined,
              // The whole point: nobody else's number before the reveal.
              value: vote !== undefined && (session.revealed || userId === me) ? vote : null,
            };
          })
          .sort(
            (a, b) => (a.name ?? '').localeCompare(b.name ?? '') || (a.userId < b.userId ? -1 : 1),
          )
      : [],
    /** Whether the caller is in the session. */
    joined: session !== null && me in session.people,
    /** Whether the caller hosts it: may reveal, and call another round. */
    hosting: hostId !== null && hostId === me,
    scopeId: session?.scopeId ?? null,
    updatedAt: stored?.at ?? null,
  };
}

async function ensureLog(context: V2Context, logId: string): Promise<void> {
  try {
    await context.deps.documents.head(logId);
    return;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  try {
    await context.deps.documents.create({ docId: logId });
  } catch (error) {
    if (!isConflict(error)) throw error;
  }
}

/**
 * Reads the session, lets `change` alter it, and writes it back - again
 * from the start if someone else wrote in between. Every participant
 * writes to the one snapshot, often at the same moment (the votes of a
 * round arrive together), and a write made from a stale read would drop
 * someone's vote.
 */
async function update(
  context: V2Context,
  logId: string,
  change: (session: Session | null, now: string) => Session | null,
): Promise<{ version: number; stored: Stored; before: Session | null }> {
  await ensureLog(context, logId);
  for (let attempt = 1; ; attempt++) {
    const current = await readStored(context, logId);
    const before = liveSession(current.stored);
    const at = new Date().toISOString();
    const changed = change(before, at);
    // Written down, so that the host does not change hands again when
    // someone else's heartbeat happens to be the older one.
    const stored: Stored = {
      session: changed && { ...changed, hostId: hostOf(changed) ?? undefined },
      at,
    };
    try {
      const written = await context.deps.documents.compact(logId, {
        kind: 'poker',
        bytes: encoder.encode(JSON.stringify(stored)),
        expectedVersion: current.version,
      });
      waiters.changed(logId);
      return { version: written.version, stored, before };
    } catch (error) {
      if (!isConflict(error) || attempt >= WRITE_ATTEMPTS) throw error;
    }
  }
}

const ACTIONS = ['join', 'leave', 'estimate', 'vote', 'reveal', 'revote', 'decide'] as const;
type Action = (typeof ACTIONS)[number];

/** Everything under /v2/documents/:docId/poker. */
export function documentPoker(context: V2Context, docId: string): Promise<void> {
  return poker(context, {
    logId: pokerLogId(docId),
    names: { docId },
    allow: (action) => documentFor(context, docId, action),
  });
}

/** Everything under /v2/workspaces/:id/poker. */
export function workspacePoker(context: V2Context, workspaceId: string): Promise<void> {
  return poker(context, {
    logId: workspacePokerLogId(workspaceId),
    names: { workspaceId },
    allow: (action) => workspaceFor(context, workspaceId, action),
  });
}

async function poker(context: V2Context, place: Place): Promise<void> {
  const { caller, method } = context;
  const { logId, names } = place;
  const docId = 'docId' in names ? names.docId : null;
  const me = caller.principal.userId;
  const audit = (operation: string) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId,
      ...('workspaceId' in names ? { detail: names } : {}),
    });

  if (method === 'GET') {
    context.describeForAudit('poker.read', docId ?? undefined);
    // Allowed to read before being allowed to wait.
    await place.allow('document.read');
    const since = positiveInt(context.url.searchParams.get('since'), 'since') ?? 0;
    const wait = Math.min(
      positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
      MAX_WAIT_SECONDS,
    );
    if (wait > 0) {
      await waiters.wait(
        context.request,
        logId,
        async () => (await readStored(context, logId)).version > since,
        wait,
      );
    }
    const current = await readStored(context, logId);
    return context.send(200, { poker: pokerJson(context, place, current) });
  }

  if (method === 'PUT') {
    context.describeForAudit('poker.take-part', docId ?? undefined);
    await place.allow('document.write');
    const body = await context.readJson();
    const action = body.action as Action;
    if (!ACTIONS.includes(action)) {
      fail(400, 'bad-request', `action is one of: ${ACTIONS.join(', ')}.`);
    }
    if (action === 'estimate') {
      const { itemId } = body;
      if (typeof itemId !== 'string' || itemId.length === 0 || itemId.length > MAX_ID_LENGTH) {
        fail(400, 'bad-request', `itemId is 1 to ${MAX_ID_LENGTH} characters.`);
      }
    }
    if (
      action === 'estimate' &&
      body.scopeId !== undefined &&
      body.scopeId !== null &&
      (typeof body.scopeId !== 'string' || body.scopeId.length > MAX_ID_LENGTH)
    ) {
      fail(400, 'bad-request', `scopeId is at most ${MAX_ID_LENGTH} characters.`);
    }
    if (action === 'vote' && body.value !== null && !isVote(body.value)) {
      fail(400, 'bad-request', `value is a number from 0 to ${MAX_POINTS}, "?", or null.`);
    }
    if (action === 'decide' && (!isVote(body.value) || body.value === '?')) {
      fail(400, 'bad-request', `value is a number from 0 to ${MAX_POINTS}.`);
    }
    if (
      action === 'vote' &&
      body.round !== undefined &&
      (typeof body.round !== 'number' || !Number.isInteger(body.round))
    ) {
      fail(400, 'bad-request', 'round is a whole number.');
    }

    const result = await update(context, logId, (session, now) => {
      if (action === 'leave') {
        if (!session || !(me in session.people)) return session;
        const { [me]: _gone, ...people } = session.people;
        // Their vote stays in a round already revealed: it was part of
        // what everyone saw. Before that it leaves with them.
        const { [me]: _vote, ...votes } = session.votes;
        if (Object.keys(people).length === 0) return null;
        return { ...session, people, votes: session.revealed ? session.votes : votes };
      }

      // Everything else is done by someone in the session, which doing it
      // makes them: there is no separate step to forget.
      const base: Session = session ?? {
        itemId: null,
        round: 0,
        revealed: false,
        decided: null,
        votes: {},
        people: {},
      };
      if (!(me in base.people) && Object.keys(base.people).length >= MAX_PARTICIPANTS) {
        fail(409, 'conflict', `A session has at most ${MAX_PARTICIPANTS} people.`);
      }
      const joined: Session = {
        ...base,
        people: {
          ...base.people,
          [me]: {
            name: caller.displayName,
            seenAt: now,
            joinedAt: base.people[me]?.joinedAt ?? now,
          },
        },
      };
      const hostOnly = (what: string) => {
        if (hostOf(joined) !== me) {
          fail(403, 'forbidden', `Only the person hosting the session can ${what}.`);
        }
      };

      switch (action) {
        case 'join':
          return joined;
        case 'estimate':
          return {
            ...joined,
            itemId: body.itemId as string,
            // Kept when the request does not say: moving to the next item
            // stays in the same queue.
            scopeId:
              body.scopeId === undefined
                ? (joined.scopeId ?? null)
                : (body.scopeId as string | null),
            round: joined.round + 1,
            revealed: false,
            decided: null,
            votes: {},
          };
        case 'vote': {
          if (joined.itemId === null) fail(409, 'conflict', 'No item is being estimated.');
          if (joined.revealed) fail(409, 'conflict', 'This round has been revealed.');
          if (body.round !== undefined && body.round !== joined.round) {
            fail(409, 'conflict', 'That round is over.');
          }
          const { [me]: _mine, ...others } = joined.votes;
          return {
            ...joined,
            votes: body.value === null ? others : { ...others, [me]: body.value as Vote },
          };
        }
        case 'reveal':
          hostOnly('reveal the votes');
          if (joined.itemId === null) fail(409, 'conflict', 'No item is being estimated.');
          return { ...joined, revealed: true };
        case 'revote':
          hostOnly('call for another round');
          if (joined.itemId === null) fail(409, 'conflict', 'No item is being estimated.');
          return { ...joined, round: joined.round + 1, revealed: false, decided: null, votes: {} };
        case 'decide':
          if (joined.itemId === null) fail(409, 'conflict', 'No item is being estimated.');
          if (!joined.revealed) fail(409, 'conflict', 'The votes have not been revealed.');
          return { ...joined, decided: body.value as number };
      }
    });
    // Starting and ending are recorded; each vote and heartbeat is not.
    const after = liveSession(result.stored);
    if (!result.before && after) await audit('poker.start');
    if (result.before && !after) await audit('poker.end');
    return context.send(200, { poker: pokerJson(context, place, result) });
  }

  if (method === 'DELETE') {
    context.describeForAudit('poker.end', docId ?? undefined);
    await place.allow('document.write');
    const current = await readStored(context, logId);
    if (!liveSession(current.stored)) {
      return context.send(200, { poker: pokerJson(context, place, current) });
    }
    const result = await update(context, logId, () => null);
    if (result.before) await audit('poker.end');
    return context.send(200, { poker: pokerJson(context, place, result) });
  }

  methodNotAllowed(context);
}
