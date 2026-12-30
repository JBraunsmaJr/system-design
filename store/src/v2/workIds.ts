/**
 * The ids a workspace's items are given: the numbers, handed out one writer
 * at a time, and the prefix before them, which is one workspace's and no
 * other's. The routes are in workRoutes.ts, which says why the store does
 * this and not the editor.
 */
import { StoreError } from '../documentService.ts';
import { workspaceWorkIdsLogId } from '../documentCatalog.ts';
import { fail, type V2Context } from './context.ts';
import { itemsOf, readWork } from './workItems.ts';

/** What ids start with until a workspace chooses. */
export const DEFAULT_ID_PREFIX = 'WORK';
/** A letter, then letters and digits: 2 to 10 in all, upper case. */
export const PREFIX_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;
const KIND = 'work-ids';
/** Entries after which the log is rewritten as one. */
const COMPACT_AFTER = 200;
const ATTEMPTS = 12;
/** The longest wait before trying again. */
const MAX_BACKOFF_MS = 400;

export interface IdState {
  prefix: string;
  /** The next number to give out. */
  next: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const isReason = (error: unknown, reason: string) =>
  error instanceof StoreError && error.reason === reason;

/** Where the numbering stands: each entry is the whole state after it, so
 * the last readable one is the answer. `prefixes` are those the entries
 * still there name. */
export async function readIds(
  context: V2Context,
  logId: string,
): Promise<{ version: number; count: number; state: IdState; prefixes: string[] }> {
  let state: IdState = { prefix: DEFAULT_ID_PREFIX, next: 1 };
  const prefixes = new Set<string>();
  try {
    const { record, blobs } = await context.deps.documents.read(logId);
    for (const blob of blobs) {
      try {
        const value = JSON.parse(decoder.decode(blob.bytes)) as Partial<IdState>;
        if (
          typeof value.prefix === 'string' &&
          PREFIX_PATTERN.test(value.prefix) &&
          Number.isInteger(value.next) &&
          // Never backward, whatever an entry says.
          (value.next as number) >= state.next
        ) {
          state = { prefix: value.prefix, next: value.next as number };
          prefixes.add(value.prefix);
        }
      } catch {
        // Not an entry: skipped.
      }
    }
    return { version: record.version, count: blobs.length, state, prefixes: [...prefixes] };
  } catch (error) {
    if (!isReason(error, 'not-found')) throw error;
    return { version: 0, count: 0, state, prefixes: [] };
  }
}

async function ensureLog(context: V2Context, logId: string): Promise<void> {
  try {
    await context.deps.documents.head(logId);
    return;
  } catch (error) {
    if (!isReason(error, 'not-found')) throw error;
  }
  try {
    await context.deps.documents.create({ docId: logId });
  } catch (error) {
    if (!isReason(error, 'conflict')) throw error;
  }
}

/**
 * Reads where the numbering stands, decides what it becomes, and writes
 * that only if nobody else wrote in between - trying again when somebody
 * did. This is what makes two requests at once take different numbers.
 */
export async function changeIds<T>(
  context: V2Context,
  logId: string,
  change: (state: IdState) => { state: IdState; result: T },
): Promise<T> {
  await ensureLog(context, logId);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = await readIds(context, logId);
    const { state, result } = change(current.state);
    const bytes = encoder.encode(JSON.stringify(state));
    try {
      if (current.count >= COMPACT_AFTER) {
        await context.deps.documents.compact(logId, {
          kind: KIND,
          bytes,
          expectedVersion: current.version,
        });
      } else {
        await context.deps.documents.append({
          docId: logId,
          kind: KIND,
          bytes,
          expectedVersion: current.version,
        });
      }
      return result;
    } catch (error) {
      if (!isReason(error, 'conflict')) throw error;
      // A different wait for each, or everyone who collided does so again.
      const longest = Math.min(MAX_BACKOFF_MS, 10 * 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * longest));
    }
  }
  return fail(409, 'conflict', 'Too many people are taking ids at once. Try again.');
}

// --- Whose prefix is whose ---------------------------------------------------

/**
 * Every prefix, and the workspaces that use it or ever did. Tickets keep
 * their ids when a prefix changes, so a prefix once used is never another
 * workspace's. More than one workspace has the same only where they did
 * before the store kept this.
 */
type Claims = Record<string, string[]>;

/** Under the same name as the numbers: no workspace has this id. */
const CLAIMS_LOG_ID = workspaceWorkIdsLogId('prefixes');
const CLAIMS_KIND = 'id-prefixes';

async function readClaims(context: V2Context): Promise<{ version: number; claims: Claims } | null> {
  try {
    const { record, blobs } = await context.deps.documents.read(CLAIMS_LOG_ID);
    const last = blobs[blobs.length - 1];
    if (!last) return null;
    return { version: record.version, claims: JSON.parse(decoder.decode(last.bytes)) as Claims };
  } catch (error) {
    if (!isReason(error, 'not-found')) throw error;
    return null;
  }
}

const addClaim = (claims: Claims, prefix: string, workspaceId: string): Claims =>
  claims[prefix]?.includes(workspaceId)
    ? claims
    : { ...claims, [prefix]: [...(claims[prefix] ?? []), workspaceId] };

/** What every workspace there is already uses: its prefixes so far, and
 * whatever its items' ids start with. Read once, the first time it matters. */
async function claimsSoFar(context: V2Context): Promise<Claims> {
  let claims: Claims = {};
  const workspaces = await context.deps.workspaces.listWorkspaces({ includeArchived: true });
  for (const { workspaceId } of workspaces) {
    const { state, prefixes } = await readIds(context, workspaceWorkIdsLogId(workspaceId));
    const used = new Set([state.prefix, ...prefixes]);
    for (const item of itemsOf(await readWork(context, workspaceId))) {
      const prefix = prefixOf(item.get('id'));
      if (prefix) used.add(prefix);
    }
    for (const prefix of used) claims = addClaim(claims, prefix, workspaceId);
  }
  return claims;
}

/** Changes the claims, one writer at a time. `change` may refuse by
 * throwing, and is given them as they are at that moment. */
async function changeClaims(
  context: V2Context,
  change: (claims: Claims) => Claims,
): Promise<Claims> {
  await ensureLog(context, CLAIMS_LOG_ID);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const found = await readClaims(context);
    const current = found?.claims ?? (await claimsSoFar(context));
    const next = change(current);
    if (found && next === current) return current;
    try {
      const { version } = found ?? (await context.deps.documents.head(CLAIMS_LOG_ID));
      await context.deps.documents.compact(CLAIMS_LOG_ID, {
        kind: CLAIMS_KIND,
        bytes: encoder.encode(JSON.stringify(next)),
        expectedVersion: version,
      });
      return next;
    } catch (error) {
      if (!isReason(error, 'conflict')) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 10 * 2 ** attempt));
    }
  }
  return fail(409, 'conflict', 'Too many workspaces are choosing a prefix at once. Try again.');
}

/** What an id starts with: PLAT of PLAT-12. */
export const prefixOf = (id: unknown): string | null =>
  (typeof id === 'string' && /^([A-Z][A-Z0-9]{1,9})-\d+$/.exec(id)?.[1]) || null;

/** A prefix as it is kept, or a refusal that says what one looks like. */
export function requirePrefix(raw: unknown): string {
  const prefix = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (PREFIX_PATTERN.test(prefix)) return prefix;
  return fail(
    400,
    'invalid',
    'A prefix is 2 to 10 letters and digits, starting with a letter: PLAT, OPS2.',
  );
}

const isTaken = (claims: Claims, prefix: string, workspaceId: string | null) =>
  (claims[prefix] ?? []).some((id) => id !== workspaceId);

function requireFree(claims: Claims, prefix: string, workspaceId: string | null): void {
  if (!isTaken(claims, prefix, workspaceId)) return;
  // Not whose: they may not be in it.
  fail(409, 'conflict', `Another workspace uses or has used ${prefix}. Choose a different prefix.`);
}

/**
 * The prefix a workspace about to be made will have. One that was asked for
 * has to be free. With none asked for it is WORK, or WORK2 and so on.
 */
export async function prefixForNew(context: V2Context, wanted: string | null): Promise<string> {
  const claims = await changeClaims(context, (current) => current);
  if (wanted !== null) {
    requireFree(claims, wanted, null);
    return wanted;
  }
  let prefix = DEFAULT_ID_PREFIX;
  for (let n = 2; isTaken(claims, prefix, null); n++) prefix = `${DEFAULT_ID_PREFIX}${n}`;
  return prefix;
}

/** Gives a workspace a prefix no other has, for the ids it hands out next. */
export async function setPrefix(
  context: V2Context,
  workspaceId: string,
  prefix: string,
): Promise<IdState> {
  await changeClaims(context, (claims) => {
    requireFree(claims, prefix, workspaceId);
    return addClaim(claims, prefix, workspaceId);
  });
  return changeIds(context, workspaceWorkIdsLogId(workspaceId), (current) => {
    const next = { ...current, prefix };
    return { state: next, result: next };
  });
}

/** What the workspace's next id starts with. */
export const readPrefix = async (context: V2Context, workspaceId: string): Promise<string> =>
  (await readIds(context, workspaceWorkIdsLogId(workspaceId))).state.prefix;

/** A workspace's prefixes, now and before, that no other workspace shares:
 * an id with one of them can only be a ticket of this workspace. */
export async function ownPrefixes(context: V2Context, workspaceId: string): Promise<Set<string>> {
  const { state } = await readIds(context, workspaceWorkIdsLogId(workspaceId));
  const claims = await changeClaims(context, (current) =>
    addClaim(current, state.prefix, workspaceId),
  );
  return new Set(
    Object.keys(claims).filter(
      (prefix) => claims[prefix].includes(workspaceId) && !isTaken(claims, prefix, workspaceId),
    ),
  );
}
