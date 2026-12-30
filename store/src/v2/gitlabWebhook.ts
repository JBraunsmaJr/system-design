/**
 * What GitLab calls when something happens to a merge request:
 *
 *   POST   /v2/workspaces/:id/gitlab/webhook          a merge request, comment or pipeline event (GitLab)
 *
 * GitLab has no session here. It is known by the workspace's webhook
 * secret: GitLab's signing token, with which it signs each call, or the
 * older secret token it sends along. Without one an owner has saved, every
 * call is refused.
 *
 * A call is only taken to mean "this one changed". The store then asks
 * GitLab about it with the workspace's own token (gitlabSync.ts), so calls
 * that are late, repeated or out of order do no harm. Nothing in one is
 * saved. The answer goes back at once: GitLab gives up on a slow receiver,
 * and turns off a webhook that keeps failing.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import type { V2Request } from '../httpService.ts';
import { fail, methodNotAllowed, segment, type V2Context, type V2Dependencies } from './context.ts';
import { idsInTitle } from './gitlabRules.ts';
import { changeState, readSettings, readState } from './gitlabState.ts';
import { asGitlab, syncWithGitlab } from './gitlabSync.ts';
import { itemsOf, linksOf, readWork } from './workItems.ts';

/** Pipelines with many jobs are the longest, at well under a megabyte. */
const MAX_BODY = 5 * 1024 * 1024;
/** How far from now a signed call may be dated: an old one sent again by
 * someone who saw it is refused. */
const MAX_SKEW_SECONDS = 5 * 60;
const SETTLE_MS = 2000;
/** How often it is written down that GitLab called. */
const SEEN_EVERY_MS = 60_000;
const SIGNING_PREFIX = 'whsec_';

export function isGitlabCall(method: string, parts: readonly string[]): boolean {
  return (
    method === 'POST' &&
    parts.length === 4 &&
    parts[0] === 'workspaces' &&
    parts[2] === 'gitlab' &&
    parts[3] === 'webhook'
  );
}

const same = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Whether GitLab sent this: signed with the signing token (Standard
 * Webhooks: `v1,` and an HMAC of id, time and body), or carrying the secret
 * token. */
export function isFromGitlab(
  secret: string,
  headers: Record<string, string | string[] | undefined>,
  body: Uint8Array,
  now = Date.now(),
): boolean {
  const header = (name: string) => String(headers[name] ?? '');
  if (!secret.startsWith(SIGNING_PREFIX)) return same(header('x-gitlab-token'), secret);
  const at = header('webhook-timestamp');
  if (!/^\d+$/.test(at) || Math.abs(now / 1000 - Number(at)) > MAX_SKEW_SECONDS) return false;
  const signature = createHmac('sha256', Buffer.from(secret.slice(SIGNING_PREFIX.length), 'base64'))
    .update(`${header('webhook-id')}.${at}.`)
    .update(body)
    .digest('base64');
  return header('webhook-signature')
    .split(' ')
    .some((given) => same(given, `v1,${signature}`));
}

/** What a call is about. */
interface Happened {
  project: string;
  /** The merge request, or the branch whose pipeline it is. */
  iid: number | null;
  branch: string | null;
  /** The tickets the title begins with. */
  ids: string[];
}

type Json = Record<string, unknown>;
const objectOf = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

/** Statuses of a pipeline that say something a ticket shows. */
const TELLING = ['running', 'success', 'failed', 'canceled', 'skipped'];

export function whatHappened(event: Json): Happened | null {
  const project = objectOf(event.project).path_with_namespace;
  if (typeof project !== 'string' || project === '') return null;
  const about = objectOf(event.object_attributes);
  const request = event.object_kind === 'merge_request' ? about : objectOf(event.merge_request);
  const iid = Number.isSafeInteger(request.iid) ? (request.iid as number) : null;
  const ids = typeof request.title === 'string' ? idsInTitle(request.title) : [];
  switch (event.object_kind) {
    case 'merge_request':
    case 'note':
      return iid === null ? null : { project, iid, branch: null, ids };
    case 'pipeline': {
      if (!TELLING.includes(String(about.status))) return null;
      // One for a branch does not say which merge request it is for.
      const branch = iid === null && typeof about.ref === 'string' ? about.ref : null;
      return iid === null && branch === null ? null : { project, iid, branch, ids };
    }
    default:
      return null;
  }
}

/** What happened in each workspace and has not been looked at yet. */
const waiting = new Map<string, { context: V2Context; happened: Happened[] }>();

function lookSoon(context: V2Context, workspaceId: string, happened: Happened): void {
  const queue = waiting.get(workspaceId);
  if (queue) {
    queue.happened.push(happened);
    return;
  }
  waiting.set(workspaceId, { context, happened: [happened] });
  setTimeout(() => {
    const { happened: all } = waiting.get(workspaceId)!;
    waiting.delete(workspaceId);
    look(context, workspaceId, all).catch((error: unknown) =>
      console.error('A call from GitLab was not followed up:', error),
    );
  }, context.deps.gitlab?.settleMs ?? SETTLE_MS);
}

/** Asks about the merge requests that matter here: ones a ticket links to,
 * or whose title names one. The rest of a group's are none of this
 * workspace's business, and nothing is asked about them. */
async function look(context: V2Context, workspaceId: string, happened: Happened[]): Promise<void> {
  const { client } = context.deps.gitlab!;
  const [work, { state }, settings] = await Promise.all([
    readWork(context, workspaceId),
    readState(context, workspaceId),
    readSettings(context, workspaceId),
  ]);
  const items = itemsOf(work);
  const linked = new Map<string, string>();
  for (const item of items) {
    for (const { url } of linksOf(item.get('links'))) {
      const key = client.keyOf(url);
      if (key) linked.set(key, url);
    }
  }
  const ids = new Set(items.map((item) => item.get('id')));
  const changed = new Map<string, string>();
  for (const { project, iid, branch, ids: named } of happened) {
    if (iid !== null) {
      const url = client.urlOf(project, iid);
      const key = client.keyOf(url);
      if (!key) continue;
      if (linked.has(key) || (settings.linkByTitle && named.some((id) => ids.has(id)))) {
        changed.set(key, linked.get(key) ?? url);
      }
      continue;
    }
    const inProject = `${project.toLowerCase()}!`;
    for (const [key, url] of linked) {
      if (key.startsWith(inProject) && state.answers.get(url)?.branch === branch) {
        changed.set(key, url);
      }
    }
  }
  if (changed.size === 0) return;
  await syncWithGitlab(context, workspaceId, { changed: [...changed.values()], maxAgeMs: 0 });
}

/** A call from GitLab. Answered before the store asks who is signed in. */
export async function gitlabCall(request: V2Request, deps: V2Dependencies): Promise<void> {
  if (request.method !== 'POST') methodNotAllowed(request);
  request.describeForAudit('gitlab.webhook');
  const base = { ...request, deps } as V2Context;
  const workspaceId = segment(base, 1);
  const context = asGitlab(base, workspaceId);
  // One answer, whatever is wrong with it.
  const refuse = (): never =>
    fail(401, 'unauthenticated', "This call isn't signed with this workspace's webhook token.");
  const workspace = await deps.workspaces.getWorkspace(workspaceId);
  if (!workspace || !deps.gitlab) return refuse();
  const { webhook } = await readSettings(context, workspaceId);
  const secret = webhook && deps.gitlab.secrets.open(webhook.sealed, workspaceId);
  if (!secret) return refuse();
  const body = await request.readBytes(MAX_BODY);
  if (!isFromGitlab(secret, request.request.headers, body)) return refuse();
  if (workspace.archivedAt) {
    fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
  }
  let event: Json;
  try {
    event = objectOf(JSON.parse(Buffer.from(body).toString('utf8')));
  } catch {
    return fail(400, 'bad-request', 'The request body is not valid JSON.');
  }
  const { state } = await readState(context, workspaceId);
  if (state.eventAt === null || Date.now() - state.eventAt > SEEN_EVERY_MS) {
    await changeState(context, workspaceId, { t: 'said', eventAt: Date.now() });
  }
  const happened = whatHappened(event);
  if (happened) lookSoon(context, workspaceId, happened);
  // Also for what is nothing to this workspace: GitLab turns off a webhook
  // that is answered with errors.
  return request.send(200, { received: true });
}
