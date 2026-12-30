/**
 * A workspace's connection to GitLab, and what GitLab says about the merge
 * requests on its tickets.
 *
 *   GET    /v2/workspaces/:id/gitlab                  whether it is connected (viewer)
 *   PUT    /v2/workspaces/:id/gitlab/token            save its token (owner)
 *   DELETE /v2/workspaces/:id/gitlab/token            remove it (owner)
 *   POST   /v2/workspaces/:id/gitlab/test             try the saved one (owner)
 *   PUT    /v2/workspaces/:id/gitlab/settings         link by title, move tickets (owner)
 *   PUT    /v2/workspaces/:id/gitlab/webhook          save what GitLab signs its calls with (owner)
 *   DELETE /v2/workspaces/:id/gitlab/webhook          remove it (owner)
 *   GET    /v2/workspaces/:id/gitlab/merge-requests   what GitLab last said, without asking it (viewer)
 *   POST   /v2/workspaces/:id/gitlab/merge-requests   ask GitLab, where what is known is too old (viewer)
 *
 * Which GitLab is the server's to say (GITLAB_URL), and only the token is
 * the workspace's: an owner who could name the address could have the store
 * call anything on its network. The token is kept encrypted (secrets.ts),
 * is never sent to a browser, and is used only for its own workspace.
 *
 * Everyone in the workspace sees the answers through that one token, also
 * for projects they cannot open. So a merge request is asked about only when
 * one of the workspace's own tickets links to it or its title names one, and
 * the answer is states and counts (gitlab.ts).
 *
 * The asking, linking and moving is gitlabSync.ts, and GitLab's own calls
 * gitlabWebhook.ts.
 */
import { randomBytes } from 'crypto';
import type { TokenCheck } from '../gitlab.ts';
import { positiveInt } from '../httpService.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { NO_STATUS, type Stage, STAGES, statusFor } from './gitlabRules.ts';
import {
  changeState,
  type GitlabSettings,
  type GitlabState,
  readSettings,
  readState,
  saveSettings,
  stateVersion,
} from './gitlabState.ts';
import {
  describeCertificate,
  type GitlabAccess,
  movesIfTurnedOn,
  NOT_CONNECTED,
  startMoving,
  type SyncResult,
  syncWithGitlab,
  UNREADABLE,
} from './gitlabSync.ts';
import { readToken, type SavedToken, saveToken } from './gitlabToken.ts';
import { ownPrefixes, readPrefix } from './workIds.ts';
import { readTeam, statusesOf } from './workNotices.ts';

const MAX_TOKEN = 500;
/** Of a webhook's secret: guessing one lets anybody call. */
const MIN_SECRET = 16;
const MAX_ITEMS = 2000;
/** How old an answer may be for someone who asked for it fresh: several
 * people pressing Refresh together are one question. */
const FRESH_MS = 5_000;
/** For someone who only opened a board or a ticket. */
const RECENT_MS = 5 * 60_000;
/** GitLab having called this recently, what is saved is up to date, and is
 * asked about only where nothing is known. */
const CALLS_COUNT_FOR_MS = 3 * 24 * 60 * 60_000;

const NOT_SET_UP =
  'This store is not set up for GitLab. Whoever runs it sets GITLAB_URL and SECRETS_KEY.';
function describeCheck(check: TokenCheck): { ok: boolean; message: string } {
  if (check.certificate) {
    return {
      ok: false,
      message: `${describeCertificate(check.certificate)} The token hasn't been tried yet.`,
    };
  }
  if (check.outcome === 'unreachable') {
    return { ok: false, message: "GitLab didn't answer, so the token hasn't been tried yet." };
  }
  if (check.outcome === 'refused') {
    return {
      ok: false,
      message:
        check.reason === 'scope'
          ? 'GitLab accepted the token but it may not read anything. Give it the read_api scope.'
          : 'GitLab refused this token. Check that all of it was copied and that it has not expired.',
    };
  }
  if (check.seesNothing) {
    return { ok: false, message: "GitLab accepted the token, but it can't see any project." };
  }
  return { ok: true, message: 'GitLab accepted the token.' };
}

/** What everyone in the workspace is shown. */
const answersJson = (
  version: number,
  state: GitlabState,
  settings: GitlabSettings,
  gitlab: GitlabAccess | null,
) => ({
  version,
  mergeRequests: [...state.answers.values()].map(({ url, status, problem, at }) => ({
    url,
    status,
    ...(problem ? { problem } : {}),
    checkedAt: new Date(at).toISOString(),
  })),
  /** The tickets whose link is there for the title. */
  linked: state.linked.flatMap(({ itemId, key }) => {
    const [, project, iid] = /^(.+)!(\d+)$/.exec(key) ?? [];
    return gitlab && project ? [{ itemId, url: gitlab.client.urlOf(project, Number(iid)) }] : [];
  }),
  webhook: settings.webhook ? { calledAt: whenOf(state.eventAt) } : null,
});
const whenOf = (at: number | null) => (at === null ? null : new Date(at).toISOString());

/** Everything under /v2/workspaces/:id/gitlab. */
export async function workspaceGitlab(context: V2Context, workspaceId: string): Promise<void> {
  const { method, caller } = context;
  const part = context.parts.length <= 4 ? context.parts[3] : null;
  const gitlab = context.deps.gitlab ?? null;
  const setUp = (): GitlabAccess => gitlab ?? fail(409, 'conflict', NOT_SET_UP);
  const audit = (operation: string, detail: Record<string, unknown> = {}) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });
  const owner = async () => {
    const access = await workspaceFor(context, workspaceId, 'workspace.manage');
    if (access.workspace.archivedAt) {
      fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
    }
  };
  const read = () => readToken(context, workspaceId);
  /** How it is set up, with the statuses there are to choose from. */
  const settingsJson = async () => {
    const [settings, team, { state }] = await Promise.all([
      readSettings(context, workspaceId),
      readTeam(context, workspaceId),
      readState(context, workspaceId),
    ]);
    const workflow = statusesOf(team);
    return {
      linkByTitle: settings.linkByTitle,
      moveStatus: settings.moveStatus,
      statuses: Object.fromEntries(
        STAGES.map((stage) => [stage, statusFor(stage, settings.statuses, workflow) ?? NO_STATUS]),
      ),
      workflow: workflow.map(({ id, label }) => ({ id, label })),
      webhook: settings.webhook && {
        setAt: settings.webhook.setAt,
        setBy: settings.webhook.setBy.name,
        calledAt: whenOf(state.eventAt),
      },
    };
  };
  const stateJson = async (token: SavedToken | null, forOwner: boolean) => ({
    url: gitlab?.client.url ?? null,
    connected: gitlab !== null && token !== null,
    settings: forOwner ? await settingsJson() : null,
    token:
      token && forOwner
        ? {
            setAt: token.setAt,
            setBy: token.setBy.name,
            expiresAt: token.expiresAt,
            canWrite: token.canWrite,
          }
        : null,
  });

  if (part === undefined) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('gitlab.read');
    const { role } = await workspaceFor(context, workspaceId, 'document.read');
    return context.send(200, { gitlab: await stateJson(await read(), role === 'owner') });
  }

  if (part === 'token') {
    if (method !== 'PUT' && method !== 'DELETE') methodNotAllowed(context);
    context.describeForAudit(method === 'PUT' ? 'gitlab.token.set' : 'gitlab.token.remove');
    await owner();
    if (method === 'DELETE') {
      if (await read()) {
        await saveToken(context, workspaceId, null);
        await changeState(context, workspaceId, { t: 'clear' });
        await audit('gitlab.token.remove');
      }
      return context.send(200, { gitlab: await stateJson(null, true) });
    }
    const access = setUp();
    const body = await context.readJson();
    const secret = typeof body.token === 'string' ? body.token.trim() : '';
    // What a request header can carry, and no more.
    if (secret === '' || secret.length > MAX_TOKEN || !/^[\x21-\x7e]+$/.test(secret)) {
      fail(400, 'bad-request', 'That is not a GitLab token: paste the token and nothing else.');
    }
    const tried = await access.client.checkToken(secret);
    const check = describeCheck(tried);
    // One GitLab will not take is not kept in place of one that works.
    if (tried.outcome === 'refused') fail(400, 'invalid', check.message);
    const token: SavedToken = {
      id: randomBytes(6).toString('hex'),
      sealed: access.secrets.seal(secret, workspaceId),
      setAt: new Date().toISOString(),
      setBy: { userId: caller.principal.userId, name: caller.displayName },
      expiresAt: tried.expiresAt,
      canWrite: tried.canWrite,
    };
    await saveToken(context, workspaceId, token);
    // What another token could see is not this one's to show.
    await changeState(context, workspaceId, { t: 'clear' });
    await audit('gitlab.token.set', { expiresAt: token.expiresAt });
    return context.send(200, { gitlab: await stateJson(token, true), check });
  }

  if (part === 'test') {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('gitlab.test');
    await owner();
    const access = setUp();
    const token = await read();
    if (!token) fail(409, 'conflict', 'This workspace has no GitLab token.');
    const secret = access.secrets.open(token.sealed, workspaceId);
    const check =
      secret === null
        ? { ok: false, message: UNREADABLE }
        : describeCheck(await access.client.checkToken(secret));
    await audit('gitlab.test', { ok: check.ok });
    return context.send(200, { gitlab: await stateJson(token, true), check });
  }

  if (part === 'webhook') {
    if (method !== 'PUT' && method !== 'DELETE') methodNotAllowed(context);
    context.describeForAudit(method === 'PUT' ? 'gitlab.webhook.set' : 'gitlab.webhook.remove');
    await owner();
    const settings = await readSettings(context, workspaceId);
    if (method === 'DELETE') {
      if (settings.webhook) {
        await saveSettings(context, workspaceId, { ...settings, webhook: null });
        await audit('gitlab.webhook.remove');
      }
      return context.send(200, { gitlab: await stateJson(await read(), true) });
    }
    const access = setUp();
    const body = await context.readJson();
    const secret = typeof body.token === 'string' ? body.token.trim() : '';
    if (secret.length < MIN_SECRET || secret.length > MAX_TOKEN || !/^[\x21-\x7e]+$/.test(secret)) {
      fail(
        400,
        'bad-request',
        `Paste the webhook's signing token, or a secret token of at least ${MIN_SECRET} characters.`,
      );
    }
    await saveSettings(context, workspaceId, {
      ...settings,
      webhook: {
        sealed: access.secrets.seal(secret, workspaceId),
        setAt: new Date().toISOString(),
        setBy: { userId: caller.principal.userId, name: caller.displayName },
      },
    });
    await audit('gitlab.webhook.set');
    return context.send(200, { gitlab: await stateJson(await read(), true) });
  }

  if (part === 'settings') {
    if (method !== 'PUT') methodNotAllowed(context);
    context.describeForAudit('gitlab.settings');
    await owner();
    const access = setUp();
    if (!(await read())) fail(409, 'conflict', NOT_CONNECTED);
    const body = await context.readJson();
    const before = await readSettings(context, workspaceId);
    const wanted: GitlabSettings = {
      ...before,
      linkByTitle: flag(body.linkByTitle, 'linkByTitle') ?? before.linkByTitle,
      moveStatus: flag(body.moveStatus, 'moveStatus') ?? before.moveStatus,
      statuses: {
        ...before.statuses,
        ...(await chosenStatuses(context, workspaceId, body.statuses)),
      },
    };
    if (wanted.linkByTitle && !before.linkByTitle) {
      const prefix = await readPrefix(context, workspaceId);
      if (!(await ownPrefixes(context, workspaceId)).has(prefix)) {
        fail(
          409,
          'conflict',
          `Another workspace's ticket ids start with ${prefix} too, so a title could mean either. Choose a different prefix under Ticket ids first.`,
        );
      }
    }
    if (flag(body.preview, 'preview')) {
      // From what GitLab says now, not whenever someone last looked.
      const { problem } = await syncWithGitlab(context, workspaceId, {
        items: 'open',
        maxAgeMs: FRESH_MS,
      });
      const moves = await movesIfTurnedOn(context, access, workspaceId, wanted);
      return context.send(200, {
        gitlab: await stateJson(await read(), true),
        problem,
        moves: moves.map(({ itemId, from, to, url }) => ({
          itemId,
          from: from ?? null,
          to,
          mergeRequest: access.client.nameOf(url),
        })),
      });
    }
    await saveSettings(context, workspaceId, wanted);
    await audit('gitlab.settings', {
      linkByTitle: wanted.linkByTitle,
      moveStatus: wanted.moveStatus,
      statuses: wanted.statuses,
    });
    const result: SyncResult = { problem: null, linked: 0, moved: 0 };
    if (wanted.moveStatus && !before.moveStatus) {
      result.moved += await startMoving(context, access, workspaceId, wanted);
    }
    if (wanted.linkByTitle && !before.linkByTitle) {
      const found = await syncWithGitlab(context, workspaceId, { maxAgeMs: 0, search: true });
      result.problem = found.problem;
      result.linked += found.linked;
      result.moved += found.moved;
    }
    return context.send(200, { gitlab: await stateJson(await read(), true), ...result });
  }

  if (part === 'merge-requests') {
    if (method !== 'POST' && method !== 'GET') methodNotAllowed(context);
    context.describeForAudit(method === 'GET' ? 'gitlab.read' : 'gitlab.merge-requests');
    await workspaceFor(context, workspaceId, 'document.read');
    const answer = async (problem?: string | null) => {
      const [{ version, state }, settings] = await Promise.all([
        readState(context, workspaceId),
        readSettings(context, workspaceId),
      ]);
      return context.send(200, {
        problem: problem === undefined ? state.problem : problem,
        ...answersJson(version, state, settings, gitlab),
      });
    };
    if (method === 'GET') {
      const since = positiveInt(context.url.searchParams.get('since'), 'since');
      if (!gitlab || !(await read())) return answer(NOT_CONNECTED);
      if (since !== undefined && since === (await stateVersion(context, workspaceId))) {
        // Nothing has changed since then.
        return context.send(200, { version: since, mergeRequests: null });
      }
      return answer();
    }

    const body = await context.readJson();
    const ids = body.itemIds;
    if (
      !Array.isArray(ids) ||
      ids.length > MAX_ITEMS ||
      ids.some((id) => typeof id !== 'string' || id.length > 200)
    ) {
      fail(400, 'bad-request', `itemIds is a list of at most ${MAX_ITEMS} ticket ids.`);
    }
    const maxAge = body.maxAgeSeconds;
    if (maxAge !== undefined && !(typeof maxAge === 'number' && maxAge >= 0)) {
      fail(400, 'bad-request', 'maxAgeSeconds is a number of seconds, 0 or more.');
    }
    const usual = async () => {
      const [settings, { state }] = await Promise.all([
        readSettings(context, workspaceId),
        readState(context, workspaceId),
      ]);
      const isCalling =
        settings.webhook && state.eventAt && Date.now() - state.eventAt < CALLS_COUNT_FOR_MS;
      return isCalling ? Infinity : RECENT_MS;
    };
    // Named by ticket, not by address: what is asked about is what the
    // workspace's own tickets link to, whoever is asking.
    const { problem } = await syncWithGitlab(context, workspaceId, {
      items: new Set(ids as string[]),
      maxAgeMs:
        body.fresh === true
          ? FRESH_MS
          : maxAge !== undefined
            ? Math.max(FRESH_MS, (maxAge as number) * 1000)
            : await usual(),
      search: body.search === true,
    });
    return answer(problem);
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}

function flag(raw: unknown, name: string): boolean | undefined {
  if (raw === undefined || typeof raw === 'boolean') return raw;
  return fail(400, 'bad-request', `${name} is true or false.`);
}

/** The statuses an owner chose: for any stage, one the team has, or none. */
async function chosenStatuses(
  context: V2Context,
  workspaceId: string,
  raw: unknown,
): Promise<Partial<Record<Stage, string>>> {
  if (raw === undefined) return {};
  const workflow = statusesOf(await readTeam(context, workspaceId));
  const given = raw && typeof raw === 'object' ? Object.entries(raw) : [];
  const isFine = ([stage, id]: [string, unknown]) =>
    STAGES.includes(stage as Stage) &&
    (id === NO_STATUS || workflow.some((status) => status.id === id));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !given.every(isFine)) {
    fail(
      400,
      'bad-request',
      `statuses gives any of ${STAGES.join(', ')} the id of one of the team's statuses, or "" for none.`,
    );
  }
  return Object.fromEntries(given) as Partial<Record<Stage, string>>;
}
