/**
 * A workspace's connection to GitLab, and what GitLab says about the merge
 * requests on its tickets.
 *
 *   GET    /v2/workspaces/:id/gitlab                  whether it is connected (viewer)
 *   PUT    /v2/workspaces/:id/gitlab/token            save its token (owner)
 *   DELETE /v2/workspaces/:id/gitlab/token            remove it (owner)
 *   POST   /v2/workspaces/:id/gitlab/test             try the saved one (owner)
 *   POST   /v2/workspaces/:id/gitlab/merge-requests   where its tickets' merge requests stand (viewer)
 *
 * Which GitLab is the server's to say (GITLAB_URL), and only the token is
 * the workspace's: an owner who could name the address could have the store
 * call anything on its network. The token is kept encrypted (secrets.ts),
 * is never sent to a browser, and is used only for its own workspace.
 *
 * Everyone in the workspace sees the answers through that one token, also
 * for projects they cannot open. So a merge request is asked about only when
 * one of the workspace's own tickets links to it, and the answer is states
 * and counts (gitlab.ts).
 */
import { randomBytes } from 'crypto';
import { workspaceGitlabLogId } from '../documentCatalog.ts';
import {
  CertificateRefused,
  type GitlabClient,
  type MergeRequestAnswer,
  type TokenCheck,
  TokenRefused,
} from '../gitlab.ts';
import type { SecretBox } from '../secrets.ts';
import { itemsOf, linksOf, readWork } from './automationRoutes.ts';
import { fail, methodNotAllowed, workspaceFor, type V2Context } from './context.ts';
import { createEventLog } from './eventLog.ts';

export interface GitlabAccess {
  client: GitlabClient;
  secrets: SecretBox;
}

const MAX_TOKEN = 500;
const MAX_ITEMS = 2000;
/** Merge requests asked about at once. More than any sprint's. */
const MAX_REQUESTS = 300;
/** How long an answer is given again without asking GitLab. */
const REMEMBER_MS = 60_000;
/** The same for someone who asked for it fresh: several people pressing
 * Refresh together are one question. */
const REMEMBER_FRESH_MS = 5_000;

interface SavedToken {
  /** Differs for every token saved, so nothing one was told is given to
   * another. */
  id: string;
  sealed: string;
  setAt: string;
  setBy: { userId: string; name: string | null };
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

const NOT_SET_UP =
  'This store is not set up for GitLab. Whoever runs it sets GITLAB_URL and SECRETS_KEY.';
const REFUSED =
  "GitLab refused the workspace's token. It may have expired. An owner can replace it in the workspace's settings.";
const UNREADABLE =
  "The workspace's GitLab token can no longer be read, because the server's key changed. An owner can paste it again in the workspace's settings.";
const NO_ANSWER = "GitLab didn't answer.";

/** For whoever is reading, who may not be who can fix it: what is wrong, and
 * whose it is to put right. The code is what to search the guide for. */
function describeCertificate({ fault, code }: CertificateRefused): string {
  switch (fault) {
    case 'untrusted':
      return `The store doesn't trust GitLab's certificate (${code}). Whoever runs the store can add your certificate authority with NODE_EXTRA_CA_CERTS.`;
    case 'expired':
      return `GitLab's certificate has expired or isn't valid yet (${code}). Whoever runs GitLab has to renew it.`;
    case 'other-name':
      return `GitLab's certificate is for a different address (${code}). Whoever runs the store has to set GITLAB_URL to a name that is on the certificate.`;
  }
}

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

const remembered = new Map<string, { at: number; answer: MergeRequestAnswer }>();

/** For tests, which share a process. */
export const forgetMergeRequests = (): void => remembered.clear();

async function answersFor(
  access: GitlabAccess,
  secret: string,
  place: string,
  urls: readonly string[],
  fresh: boolean,
): Promise<MergeRequestAnswer[]> {
  const now = Date.now();
  for (const [key, { at }] of remembered) {
    if (now - at > REMEMBER_MS) remembered.delete(key);
  }
  const keyOf = (url: string) => `${place} ${url}`;
  const known = (url: string) => {
    const found = remembered.get(keyOf(url));
    return found && now - found.at <= (fresh ? REMEMBER_FRESH_MS : REMEMBER_MS) ? found : null;
  };
  const toAsk = urls.filter((url) => !known(url));
  const asked = await access.client.mergeRequests(secret, toAsk);
  const answers = new Map(asked.map((answer) => [answer.url, answer]));
  for (const answer of asked) {
    // One GitLab did not answer is asked about again next time.
    if (answer.problem === 'unreachable') continue;
    remembered.set(keyOf(answer.url), { at: Date.now(), answer });
  }
  return urls.flatMap((url) => answers.get(url) ?? known(url)?.answer ?? []);
}

/** Everything under /v2/workspaces/:id/gitlab. */
export async function workspaceGitlab(context: V2Context, workspaceId: string): Promise<void> {
  const { method, caller } = context;
  const part = context.parts.length <= 4 ? context.parts[3] : null;
  const gitlab = context.deps.gitlab ?? null;
  const logId = workspaceGitlabLogId(workspaceId);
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
  const read = async () => (await gitlabLog.read(context, logId)).state.token;
  const stateJson = (token: SavedToken | null, forOwner: boolean) => ({
    url: gitlab?.client.url ?? null,
    connected: gitlab !== null && token !== null,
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
    return context.send(200, { gitlab: stateJson(await read(), role === 'owner') });
  }

  if (part === 'token') {
    if (method !== 'PUT' && method !== 'DELETE') methodNotAllowed(context);
    context.describeForAudit(method === 'PUT' ? 'gitlab.token.set' : 'gitlab.token.remove');
    await owner();
    if (method === 'DELETE') {
      if (await read()) {
        await gitlabLog.append(context, logId, { t: 'token', token: null });
        await audit('gitlab.token.remove');
      }
      return context.send(200, { gitlab: stateJson(null, true) });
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
    await gitlabLog.append(context, logId, { t: 'token', token });
    await audit('gitlab.token.set', { expiresAt: token.expiresAt });
    return context.send(200, { gitlab: stateJson(token, true), check });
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
    return context.send(200, { gitlab: stateJson(token, true), check });
  }

  if (part === 'merge-requests') {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('gitlab.merge-requests');
    await workspaceFor(context, workspaceId, 'document.read');
    const body = await context.readJson();
    const ids = body.itemIds;
    if (
      !Array.isArray(ids) ||
      ids.length > MAX_ITEMS ||
      ids.some((id) => typeof id !== 'string' || id.length > 200)
    ) {
      fail(400, 'bad-request', `itemIds is a list of at most ${MAX_ITEMS} ticket ids.`);
    }
    const none = (problem: string | null) =>
      context.send(200, { problem, mergeRequests: [] as MergeRequestAnswer[] });
    const token = await read();
    if (!gitlab || !token) return none("This workspace isn't connected to GitLab.");
    const secret = gitlab.secrets.open(token.sealed, workspaceId);
    if (secret === null) return none(UNREADABLE);
    // Named by ticket, not by address: what is asked about is what the
    // workspace's own tickets link to, whoever is asking.
    const wanted = new Set(ids as string[]);
    const urls = new Set<string>();
    for (const item of itemsOf(await readWork(context, workspaceId))) {
      if (!wanted.has(item.get('id') as string)) continue;
      for (const { url } of linksOf(item.get('links'))) {
        if (gitlab.client.recognizes(url)) urls.add(url);
      }
    }
    if (urls.size === 0) return none(null);
    try {
      const answers = await answersFor(
        gitlab,
        secret,
        `${workspaceId} ${token.id}`,
        [...urls].slice(0, MAX_REQUESTS),
        body.fresh === true,
      );
      if (answers.every((answer) => answer.problem === 'unreachable')) return none(NO_ANSWER);
      return context.send(200, { problem: null, mergeRequests: answers });
    } catch (error) {
      if (error instanceof TokenRefused) return none(REFUSED);
      if (error instanceof CertificateRefused) return none(describeCertificate(error));
      throw error;
    }
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}
