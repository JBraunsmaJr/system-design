/**
 * Keeping a workspace's tickets in step with GitLab.
 *
 * GitLab is asked about merge requests, what it says is saved for everyone
 * (gitlabState.ts), and where the owners turned it on:
 *
 *   - a merge request is linked to the tickets its title begins with;
 *   - a ticket is moved to the status its merge requests put it in.
 *
 * Whoever has a ticket is told when its merge requests come to need them.
 *
 * It is never asked on a timer. What starts it is GitLab itself saying that
 * a merge request changed (gitlabWebhook.ts), someone choosing Refresh, a
 * scrum starting, or a link nothing is known about yet.
 *
 * What people do wins. A link someone took away is not added again. A ticket
 * someone moved stays where it is until its merge requests are at another
 * stage than before, and one that is done or dropped is never moved: a typo
 * in a title must not reopen finished work.
 *
 * One sync of a workspace runs at a time in this process, so people asking
 * together are one question to GitLab.
 */
import * as Y from 'yjs';
import {
  CertificateRefused,
  type GitlabClient,
  TokenRefused,
  Unreachable,
  type AskedMergeRequest,
} from '../gitlab.ts';
import type { SecretBox } from '../secrets.ts';
import type { V2Context } from './context.ts';
import {
  idsInTitle,
  type Need,
  needChanges,
  type Stage,
  stageOf,
  statusFor,
} from './gitlabRules.ts';
import {
  changeState,
  type GitlabEvent,
  type GitlabSettings,
  type GitlabState,
  type Pair,
  readSettings,
  readState,
  type SavedAnswer,
} from './gitlabState.ts';
import { readToken } from './gitlabToken.ts';
import { notifyWork, withdrawWork } from './notificationRoutes.ts';
import { inTurn } from './workHistory.ts';
import { ownPrefixes, prefixOf } from './workIds.ts';
import { changeItem, itemsOf, linksOf, MAX_LINKS, readWork } from './workItems.ts';
import { accountsByMember, closedBy, memberNow, readTeam, statusesOf } from './workNotices.ts';

export interface GitlabAccess {
  client: GitlabClient;
  secrets: SecretBox;
  /** How long after GitLab calls the store asks, so that several calls about
   * one push are one question. For tests. */
  settleMs?: number;
}

/** Merge requests asked about at once. More than any sprint's. */
const MAX_REQUESTS = 300;
/** Merged this long before the last search is searched for again: a clock
 * that is off, or a search that took a while. */
const SEARCH_OVERLAP_MS = 60 * 60_000;

export const NOT_CONNECTED = "This workspace isn't connected to GitLab.";
const REFUSED =
  "GitLab refused the workspace's token. It may have expired. An owner can replace it in the workspace's settings.";
export const UNREADABLE =
  "The workspace's GitLab token can no longer be read, because the server's key changed. An owner can paste it again in the workspace's settings.";
const NO_ANSWER = "GitLab didn't answer.";

/** For whoever is reading, who may not be who can fix it: what is wrong, and
 * whose it is to put right. The code is what to search the guide for. */
export function describeCertificate({ fault, code }: CertificateRefused): string {
  switch (fault) {
    case 'untrusted':
      return `The store doesn't trust GitLab's certificate (${code}). Whoever runs the store can add your certificate authority with NODE_EXTRA_CA_CERTS.`;
    case 'expired':
      return `GitLab's certificate has expired or isn't valid yet (${code}). Whoever runs GitLab has to renew it.`;
    case 'other-name':
      return `GitLab's certificate is for a different address (${code}). Whoever runs the store has to set GITLAB_URL to a name that is on the certificate.`;
  }
}

/** Why GitLab could not be asked. Rethrows what is not that. */
function describeFailure(error: unknown): string {
  if (error instanceof TokenRefused) return REFUSED;
  if (error instanceof CertificateRefused) return describeCertificate(error);
  if (error instanceof Unreachable) return NO_ANSWER;
  throw error;
}

// --- The tickets ---------------------------------------------------------------

interface Ticket {
  id: string;
  title: string;
  assigneeId: string | undefined;
  status: string | undefined;
  isWorkable: boolean;
  /** Its links to merge requests in this GitLab. */
  requests: { linkId: string; url: string; key: string }[];
  links: number;
}

/** The types that are work whether or not the work says so: the editor
 * brings them (requirementsRegistry.ts). */
const WORKABLE = new Set(['ticket', 'bug', 'security']);

function ticketsOf(work: Y.Doc, client: GitlabClient): Map<string, Ticket> {
  const types = work.getMap<unknown>('itemTypes');
  const isWorkable = (typeId: unknown) => {
    const type = typeof typeId === 'string' ? types.get(typeId) : undefined;
    const said = type instanceof Y.Map ? type.get('isWorkable') : undefined;
    return typeof said === 'boolean' ? said : WORKABLE.has(typeId as string);
  };
  const tickets = new Map<string, Ticket>();
  for (const item of itemsOf(work)) {
    const id = item.get('id');
    if (typeof id !== 'string') continue;
    const status = item.get('status');
    const title = item.get('title');
    const assigneeId = item.get('assigneeId');
    const links = linksOf(item.get('links'));
    tickets.set(id, {
      id,
      title: typeof title === 'string' ? title : '',
      assigneeId: typeof assigneeId === 'string' ? assigneeId : undefined,
      status: typeof status === 'string' ? status : undefined,
      isWorkable: isWorkable(item.get('typeId')),
      requests: links.flatMap((link) => {
        const key = client.keyOf(link.url);
        return key ? [{ linkId: link.id, url: link.url, key }] : [];
      }),
      links: links.length,
    });
  }
  return tickets;
}

/** The store acting for GitLab: who changes are recorded as. */
export function asGitlab(context: V2Context, workspaceId: string, because?: string): V2Context {
  return {
    ...context,
    caller: {
      principal: { userId: 'gitlab', groups: [], isAdmin: false },
      displayName: because ? `GitLab (${because})` : 'GitLab',
      subject: `gitlab:${workspaceId}`,
    },
  };
}

// --- Moving tickets --------------------------------------------------------------

export interface Move {
  itemId: string;
  from: string | undefined;
  to: string;
  /** The merge request that decides it. */
  url: string;
}

/** What following their merge requests does to these tickets: the stages
 * that are new, and the moves they make. */
function planMoves(
  tickets: Iterable<Ticket>,
  answers: ReadonlyMap<string, SavedAnswer>,
  stages: ReadonlyMap<string, Stage | null>,
  settings: GitlabSettings,
  team: Y.Doc,
): { stages: [string, Stage | null][]; moves: Move[] } {
  const workflow = statusesOf(team);
  const isClosed = closedBy(team);
  const plan: { stages: [string, Stage | null][]; moves: Move[] } = { stages: [], moves: [] };
  for (const ticket of tickets) {
    const before = stages.get(ticket.id);
    if (!ticket.isWorkable || (ticket.requests.length === 0 && before === undefined)) continue;
    const now = stageOf(ticket.requests.map(({ url }) => ({ url, answer: answers.get(url) })));
    if (now === undefined || now.stage === before) continue;
    plan.stages.push([ticket.id, now.stage]);
    if (now.stage === null || now.url === null || isClosed(ticket.status)) continue;
    const to = statusFor(now.stage, settings.statuses, workflow);
    if (to === null || to === ticket.status) continue;
    plan.moves.push({ itemId: ticket.id, from: ticket.status, to, url: now.url });
  }
  return plan;
}

/** The moves that turning it on would make, from what is known now. */
export async function movesIfTurnedOn(
  context: V2Context,
  access: GitlabAccess,
  workspaceId: string,
  settings: GitlabSettings,
): Promise<Move[]> {
  const [{ state }, work, team] = await Promise.all([
    readState(context, workspaceId),
    readWork(context, workspaceId),
    readTeam(context, workspaceId),
  ]);
  const tickets = ticketsOf(work, access.client).values();
  return planMoves(tickets, state.answers, new Map(), settings, team).moves;
}

/** Moves tickets, and remembers the stage each is at. Returns how many. */
async function moveTickets(
  context: V2Context,
  access: GitlabAccess,
  workspaceId: string,
  settings: GitlabSettings,
  only: ReadonlySet<string> | null,
): Promise<number> {
  const [{ state }, work, team] = await Promise.all([
    readState(context, workspaceId),
    readWork(context, workspaceId),
    readTeam(context, workspaceId),
  ]);
  const tickets = [...ticketsOf(work, access.client).values()].filter(
    (ticket) => !only || only.has(ticket.id),
  );
  const plan = planMoves(tickets, state.answers, state.stages, settings, team);
  if (plan.stages.length === 0) return 0;
  const isClosed = closedBy(team);
  let moved = 0;
  for (const move of plan.moves) {
    const name = access.client.nameOf(move.url);
    const as = asGitlab(context, workspaceId, name);
    let did = false;
    await changeItem(as, workspaceId, move.itemId, (item) => {
      // Someone may have moved it since it was read.
      const now = item.get('status');
      if (now !== move.from || isClosed(now as string | undefined)) return false;
      item.set('status', move.to);
      did = true;
      return true;
    }).catch(ignoreMissing);
    if (!did) continue;
    moved += 1;
    await audit(as, workspaceId, 'gitlab.status', {
      itemId: move.itemId,
      from: move.from ?? null,
      to: move.to,
      mergeRequest: name,
    });
  }
  await changeState(context, workspaceId, { t: 'stages', stages: plan.stages });
  return moved;
}

/** An item deleted in the meantime is nothing to change. */
const ignoreMissing = (error: unknown) => {
  if ((error as { status?: number }).status !== 404) throw error;
};

const audit = (
  context: V2Context,
  workspaceId: string,
  operation: string,
  detail: Record<string, unknown>,
) =>
  context.record({
    operation,
    outcome: 'ok',
    subject: context.caller.subject,
    docId: null,
    detail: { workspaceId, ...detail },
  });

// --- Telling people ----------------------------------------------------------------

/**
 * Tells whoever has a ticket what GitLab now needs them for, and takes back
 * what it no longer does. Every ticket that needed something is looked at,
 * asked about or not: its link may be gone, or the ticket itself.
 */
async function tellAboutNeeds(
  context: V2Context,
  workspaceId: string,
  tickets: ReadonlyMap<string, Ticket>,
  touched: ReadonlySet<string>,
  before: GitlabState,
  answers: ReadonlyMap<string, SavedAnswer>,
): Promise<void> {
  const team = await readTeam(context, workspaceId);
  const isClosed = closedBy(team);
  const accounts = accountsByMember(team);
  const whoIs = memberNow(team);
  const as = asGitlab(context, workspaceId);
  const at = new Date().toISOString();
  const needs: [string, Need[]][] = [];
  for (const itemId of new Set([...touched, ...before.needs.keys()])) {
    const ticket = tickets.get(itemId);
    const held = before.needs.get(itemId) ?? [];
    const { tell, over, holds } = needChanges(
      ticket && !isClosed(ticket.status)
        ? ticket.requests.map(({ url }) => ({
            before: before.answers.get(url),
            now: answers.get(url),
          }))
        : [],
      held,
    );
    if (holds.join() !== held.join()) needs.push([itemId, holds]);
    const people = accounts.get(whoIs(ticket?.assigneeId) ?? '') ?? [];
    for (const userId of people) {
      if (over.length > 0) await withdrawWork(as, userId, { workspaceId, itemId, kinds: over });
      if (tell.length === 0) continue;
      const notices = tell.map(({ need, by }) => ({
        kind: need,
        itemId,
        title: ticket!.title,
        by,
      }));
      await notifyWork(as, userId, workspaceId, notices, at);
    }
  }
  if (needs.length > 0) await changeState(context, workspaceId, { t: 'needs', needs });
}

// --- Linking by title -------------------------------------------------------------

/** The tickets of this workspace a title names. */
const namedBy = (
  title: string,
  tickets: ReadonlyMap<string, Ticket>,
  prefixes: ReadonlySet<string>,
): string[] =>
  idsInTitle(title).filter(
    (id) => prefixes.has(prefixOf(id) ?? '') && tickets.get(id)?.isWorkable === true,
  );

/** Links each merge request to the tickets its title names, and takes away
 * links added for a title it no longer has. Returns the tickets changed. */
async function linkByTitle(
  context: V2Context,
  access: GitlabAccess,
  workspaceId: string,
  asked: readonly AskedMergeRequest[],
  tickets: ReadonlyMap<string, Ticket>,
  prefixes: ReadonlySet<string>,
  state: GitlabState,
): Promise<{ changed: Set<string>; linked: number }> {
  const changed = new Set<string>();
  const added: Pair[] = [];
  const removed: Pair[] = [];
  const dismissed: Pair[] = [];
  const isIn = (pairs: readonly Pair[], itemId: string, key: string) =>
    pairs.some((pair) => pair.itemId === itemId && pair.key === key);
  for (const { url, title, status } of asked) {
    const key = access.client.keyOf(url);
    if (!key || title === undefined || !status) continue;
    const name = access.client.nameOf(url);
    const as = asGitlab(context, workspaceId, name);
    const wanted = namedBy(title, tickets, prefixes);
    for (const itemId of wanted) {
      const ticket = tickets.get(itemId)!;
      if (ticket.requests.some((request) => request.key === key)) continue;
      if (isIn(state.dismissed, itemId, key)) continue;
      // It was added once, and is gone: someone took it away.
      if (isIn(state.linked, itemId, key)) {
        dismissed.push({ itemId, key });
        continue;
      }
      if (status.state === 'closed') continue;
      let did = false;
      await changeItem(as, workspaceId, itemId, (item) => {
        const links = linksOf(item.get('links'));
        if (links.length >= MAX_LINKS) return false;
        did = true;
        if (links.some((link) => access.client.keyOf(link.url) === key)) return false;
        item.set('links', [...links, { id: `l-gitlab-${key.replace(/\W+/g, '-')}`, url }]);
        return true;
      }).catch(ignoreMissing);
      if (!did) continue;
      changed.add(itemId);
      added.push({ itemId, key });
      await audit(as, workspaceId, 'gitlab.link', { itemId, mergeRequest: name });
    }
    for (const pair of state.linked.filter((one) => one.key === key)) {
      if (wanted.includes(pair.itemId)) continue;
      removed.push(pair);
      if (!tickets.has(pair.itemId)) continue;
      await changeItem(as, workspaceId, pair.itemId, (item) => {
        const links = linksOf(item.get('links'));
        const left = links.filter((link) => access.client.keyOf(link.url) !== key);
        if (left.length === links.length) return false;
        if (left.length > 0) item.set('links', left);
        else item.delete('links');
        return true;
      }).catch(ignoreMissing);
      changed.add(pair.itemId);
      await audit(as, workspaceId, 'gitlab.unlink', { itemId: pair.itemId, mergeRequest: name });
    }
  }
  const events: GitlabEvent[] = [];
  if (added.length > 0) events.push({ t: 'linked', pairs: added });
  if (removed.length > 0) events.push({ t: 'unlinked', pairs: removed, dismissed: false });
  if (dismissed.length > 0) events.push({ t: 'unlinked', pairs: dismissed, dismissed: true });
  await changeState(context, workspaceId, ...events);
  return { changed, linked: added.length };
}

/** Merge requests whose titles name a ticket here. All that are open; and
 * once there has been a search, those merged since. */
async function searchTitles(
  access: GitlabAccess,
  secret: string,
  tickets: ReadonlyMap<string, Ticket>,
  prefixes: ReadonlySet<string>,
  searchedAt: number | null,
): Promise<string[]> {
  const urls = new Set<string>();
  // Only prefixes some ticket has: one never used names nothing.
  const used = new Set([...tickets.keys()].map(prefixOf));
  for (const prefix of prefixes) {
    if (!used.has(prefix)) continue;
    const found = [
      ...(await access.client.find(secret, `${prefix}-`, { state: 'opened' })),
      ...(searchedAt === null
        ? []
        : await access.client.find(secret, `${prefix}-`, {
            state: 'merged',
            updatedAfter: new Date(searchedAt - SEARCH_OVERLAP_MS).toISOString(),
          })),
    ];
    for (const { url, title } of found) {
      if (namedBy(title, tickets, prefixes).length > 0) urls.add(url);
    }
  }
  return [...urls];
}

// --- One sync ----------------------------------------------------------------------

export interface SyncRequest {
  /** The tickets whose merge requests to ask about. 'open' is every one that
   * is not finished. */
  items?: ReadonlySet<string> | 'open';
  /** Merge requests something happened to: asked about however new the last
   * answer is, if a ticket links to them. */
  changed?: readonly string[];
  /** An answer no older than this is good enough. */
  maxAgeMs: number;
  /** Search titles too, where that is turned on. */
  search?: boolean;
}

export interface SyncResult {
  /** Why GitLab could not be asked, in words. */
  problem: string | null;
  linked: number;
  moved: number;
}

/** Why the last sync of a workspace failed, for those who asked before it
 * had: they would only wait for the same again. */
const failures = new Map<string, { turn: number; problem: string }>();
let turns = 0;

export function syncWithGitlab(
  context: V2Context,
  workspaceId: string,
  request: SyncRequest,
): Promise<SyncResult> {
  const since = Date.now();
  const turn = ++turns;
  return inTurn(`gitlab:${workspaceId}`, async () => {
    const failed = failures.get(workspaceId);
    // What GitLab called about still has to be written down as unasked.
    if (failed && failed.turn >= turn && !request.changed) {
      return { problem: failed.problem, linked: 0, moved: 0 };
    }
    const result = await sync(context, workspaceId, request, since);
    if (result.problem) failures.set(workspaceId, { turn: turns, problem: result.problem });
    else failures.delete(workspaceId);
    return result;
  });
}

async function sync(
  context: V2Context,
  workspaceId: string,
  request: SyncRequest,
  since: number,
): Promise<SyncResult> {
  const nothing = (problem: string | null): SyncResult => ({ problem, linked: 0, moved: 0 });
  const access = context.deps.gitlab;
  const token = await readToken(context, workspaceId);
  if (!access || !token) return nothing(NOT_CONNECTED);
  const secret = access.secrets.open(token.sealed, workspaceId);
  if (secret === null) return nothing(UNREADABLE);
  const { client } = access;

  // The tickets after the state: another store may be at this too, and a
  // link it adds between the two would look like one someone took away.
  const [{ state }, settings] = await Promise.all([
    readState(context, workspaceId),
    readSettings(context, workspaceId),
  ]);
  const work = await readWork(context, workspaceId);
  const tickets = ticketsOf(work, client);
  const prefixes = settings.linkByTitle
    ? await ownPrefixes(context, workspaceId)
    : new Set<string>();
  /** What to ask about, by key. */
  const wanted = new Map<string, string>();
  const isRecent = (url: string) => {
    const answer = state.answers.get(url);
    return !!answer && !state.stale.has(url) && answer.at >= since - request.maxAgeMs;
  };

  let items = request.items ?? new Set<string>();
  if (items === 'open') {
    const isClosed = closedBy(await readTeam(context, workspaceId));
    items = new Set([...tickets.values()].filter((t) => !isClosed(t.status)).map((t) => t.id));
  }
  for (const itemId of items) {
    for (const { url, key } of tickets.get(itemId)?.requests ?? []) {
      if (!isRecent(url)) wanted.set(key, url);
    }
  }
  for (const url of request.changed ?? []) {
    const key = client.keyOf(url);
    if (key) wanted.set(key, url);
  }

  const fail = async (problem: string, urls: string[]) => {
    const events: GitlabEvent[] = [];
    if (state.problem !== problem) events.push({ t: 'said', problem });
    const fresh = urls.filter((url) => !state.stale.has(url));
    if (fresh.length > 0) events.push({ t: 'stale', urls: fresh });
    await changeState(context, workspaceId, ...events);
    return nothing(problem);
  };

  const isSearching =
    request.search === true &&
    settings.linkByTitle &&
    (state.searchedAt === null || state.searchedAt < since - request.maxAgeMs);
  let asked: AskedMergeRequest[];
  try {
    if (isSearching) {
      const linkedKeys = new Set(
        [...tickets.values()].flatMap((ticket) => ticket.requests.map(({ key }) => key)),
      );
      for (const url of await searchTitles(access, secret, tickets, prefixes, state.searchedAt)) {
        const key = client.keyOf(url)!;
        // One a ticket has already is asked about when its ticket is.
        if (!linkedKeys.has(key)) wanted.set(key, url);
      }
    }
    asked = await client.mergeRequests(secret, [...wanted.values()].slice(0, MAX_REQUESTS));
  } catch (error) {
    return fail(describeFailure(error), [...wanted.values()]);
  }
  const answered = asked.filter((answer) => answer.problem !== 'unreachable');
  const unanswered = asked.filter((answer) => answer.problem === 'unreachable');
  if (asked.length > 0 && answered.length === 0) {
    return fail(
      NO_ANSWER,
      asked.map(({ url }) => url),
    );
  }
  // What a token was told is not saved for the one that took its place.
  if ((await readToken(context, workspaceId))?.id !== token.id) return nothing(null);

  const linking = settings.linkByTitle
    ? await linkByTitle(context, access, workspaceId, answered, tickets, prefixes, state)
    : { changed: new Set<string>(), linked: 0 };
  const now =
    linking.changed.size > 0 ? ticketsOf(await readWork(context, workspaceId), client) : tickets;

  // Saved under each address a ticket has for it, and only while one does.
  const urlsOf = new Map<string, Set<string>>();
  const touched = new Set([...items, ...linking.changed]);
  for (const ticket of now.values()) {
    for (const { url, key } of ticket.requests) {
      urlsOf.set(key, (urlsOf.get(key) ?? new Set()).add(url));
      if (wanted.has(key)) touched.add(ticket.id);
    }
  }
  const at = Date.now();
  const saved = answered.flatMap(({ url, status, problem, branch }): SavedAnswer[] =>
    [...(urlsOf.get(client.keyOf(url) ?? '') ?? [])].map((address) => ({
      url: address,
      status,
      ...(problem ? { problem } : {}),
      ...(branch ? { branch } : {}),
      at,
    })),
  );
  // One not answered keeps what is known of it. Of a new one, that is that.
  const linkedUrls = new Set([...urlsOf.values()].flatMap((urls) => [...urls]));
  const again = unanswered.map(({ url }) => url).filter((url) => linkedUrls.has(url));
  const unknown = again
    .filter((url) => !state.answers.has(url))
    .map((url): SavedAnswer => ({ url, status: null, problem: 'unreachable', at }));
  const gone = [...state.answers.keys()].filter((url) => !linkedUrls.has(url));
  const events: GitlabEvent[] = [];
  if (saved.length + unknown.length > 0) {
    events.push({ t: 'answers', answers: [...saved, ...unknown] });
  }
  if (again.length > 0) events.push({ t: 'stale', urls: again });
  if (gone.length > 0) events.push({ t: 'forget', urls: gone });
  // With some of what it found not answered, the next search looks as far
  // back as this one did.
  const isSearched = isSearching && unanswered.length === 0 && wanted.size <= MAX_REQUESTS;
  if ((asked.length > 0 && state.problem !== null) || isSearching) {
    events.push({ t: 'said', problem: null, ...(isSearched ? { searchedAt: since } : {}) });
  }
  await changeState(context, workspaceId, ...events);

  const answers = new Map(state.answers);
  for (const answer of saved) answers.set(answer.url, answer);
  // What GitLab said is kept whether or not anyone could be told.
  await tellAboutNeeds(context, workspaceId, now, touched, state, answers).catch((error: unknown) =>
    console.error('Nobody was told about a merge request:', error),
  );

  const moved =
    settings.moveStatus && touched.size > 0
      ? await moveTickets(context, access, workspaceId, settings, touched)
      : 0;
  return { problem: null, linked: linking.linked, moved };
}

/** Follows the merge requests of every ticket from now on, and moves those
 * that are behind. Returns how many. */
export function startMoving(
  context: V2Context,
  access: GitlabAccess,
  workspaceId: string,
  settings: GitlabSettings,
): Promise<number> {
  return inTurn(`gitlab:${workspaceId}`, async () => {
    await changeState(context, workspaceId, { t: 'stages', stages: [], all: true });
    return moveTickets(context, access, workspaceId, settings, null);
  });
}
