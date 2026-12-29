/**
 * /v2 workspace automation: service accounts, and what they may do to a
 * workspace's items.
 *
 * For the workspace's owners, signed in:
 *
 *   GET    /v2/workspaces/:id/automation                       its service accounts, and the statuses they may set
 *   POST   /v2/workspaces/:id/automation/accounts              create one; its token is in this answer only
 *   PATCH  /v2/workspaces/:id/automation/accounts/:accountId   rename it, or change what it may do
 *   DELETE /v2/workspaces/:id/automation/accounts/:accountId   revoke it
 *   PUT    /v2/workspaces/:id/automation/statuses              choose the statuses automation may set
 *
 * For a service account, carrying its token (`Authorization: Bearer ...`):
 *
 *   GET    /v2/workspaces/:id/automation/items/:itemId         an item: its title, status and links
 *   POST   /v2/workspaces/:id/automation/items/:itemId/links   add a link to it
 *   DELETE /v2/workspaces/:id/automation/items/:itemId/links   remove one, by its address
 *   PUT    /v2/workspaces/:id/automation/items/:itemId/status  set its status
 *
 * A service account is a pipeline's identity in one workspace. It is not a
 * person and has no role: it may do the actions it was given by name and
 * nothing else, to that workspace's items and nothing else.
 *
 * - Its token is made here, shown once, and kept only as a hash. Revoking
 *   the account ends the token at once.
 * - `links` lets it add and remove links on an item. A link says where the
 *   work is. It never moves a status.
 * - `status` lets it set an item's status, and only to one the workspace's
 *   owners have listed. The store infers nothing: the pipeline says which
 *   status, because only it knows a draft from a review.
 * - What it changes is recorded in the item's history (workHistory.ts) and
 *   in the audit trail under its own name.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import * as Y from 'yjs';
import { type V2Request } from '../httpService.ts';
import { workspaceAutomationLogId, workspaceWorkLogId } from '../documentCatalog.ts';
import {
  fail,
  methodNotAllowed,
  segment,
  workspaceFor,
  type V2Context,
  type V2Dependencies,
} from './context.ts';
import { createEventLog, isMissing } from './eventLog.ts';
import { workspaceLogChanged } from './teamRoutes.ts';
import { inTurn, recordWorkChange } from './workHistory.ts';

export const AUTOMATION_ACTIONS = ['links', 'status'] as const;
export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];

export const MAX_SERVICE_ACCOUNTS = 20;
export const MAX_ACCOUNT_NAME = 60;
const MAX_STATUSES = 20;
const MAX_LINKS = 20;
const MAX_LINK_TITLE = 120;
const MAX_URL = 2000;
const TOKEN_PREFIX = 'nbk';

interface Account {
  id: string;
  name: string;
  actions: AutomationAction[];
  /** SHA-256 of the token, hex. The token itself is never kept. */
  tokenHash: string;
  createdAt: string;
  createdBy: { userId: string; name: string | null };
  revokedAt?: string;
}

interface State {
  accounts: Account[];
  /** The statuses a service account may set, by id. */
  statuses: string[];
}

type Event =
  | { t: 'create'; account: Account }
  | { t: 'update'; id: string; name?: string; actions?: AutomationAction[] }
  | { t: 'revoke'; id: string; at: string }
  | { t: 'statuses'; statuses: string[] }
  | { t: 'snapshot'; state: State };

function fold(events: Event[]): State {
  let state: State = { accounts: [], statuses: [] };
  for (const event of events) {
    if (event.t === 'snapshot') {
      state = { accounts: [...event.state.accounts], statuses: [...event.state.statuses] };
    } else if (event.t === 'create') {
      state.accounts.push(event.account);
    } else if (event.t === 'statuses') {
      state.statuses = [...event.statuses];
    } else {
      state.accounts = state.accounts.map((account) => {
        if (account.id !== event.id) return account;
        if (event.t === 'revoke')
          return account.revokedAt ? account : { ...account, revokedAt: event.at };
        return {
          ...account,
          ...(event.name !== undefined ? { name: event.name } : {}),
          ...(event.actions !== undefined ? { actions: event.actions } : {}),
        };
      });
    }
  }
  return state;
}

const automationLog = createEventLog<Event, State>({
  kind: 'automation',
  fold,
  snapshot: (state) => ({ t: 'snapshot', state }),
  compactAfter: 100,
});

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

const accountJson = (account: Account) => ({
  id: account.id,
  name: account.name,
  actions: account.actions,
  createdAt: account.createdAt,
  createdBy: { id: account.createdBy.userId, name: account.createdBy.name },
  revokedAt: account.revokedAt ?? null,
});

const stateJson = (workspaceId: string, state: State) => ({
  workspaceId,
  accounts: state.accounts.map(accountJson),
  statuses: state.statuses,
});

function nameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name === '' || name.length > MAX_ACCOUNT_NAME) {
    fail(400, 'bad-request', `name is 1 to ${MAX_ACCOUNT_NAME} characters.`);
  }
  return name;
}

function actionsOf(raw: unknown): AutomationAction[] {
  const actions = Array.isArray(raw)
    ? AUTOMATION_ACTIONS.filter((action) => raw.includes(action))
    : [];
  if (!Array.isArray(raw) || actions.length === 0 || actions.length !== new Set(raw).size) {
    fail(
      400,
      'bad-request',
      `actions is a list of at least one of: ${AUTOMATION_ACTIONS.join(', ')}.`,
    );
  }
  return actions;
}

/** Everything under /v2/workspaces/:id/automation that a person does. */
export async function workspaceAutomation(context: V2Context, workspaceId: string): Promise<void> {
  const { method } = context;
  const part = context.parts[3];
  const logId = workspaceAutomationLogId(workspaceId);
  const audit = (operation: string, detail: Record<string, unknown>) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: context.caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });
  const owner = async () => {
    const access = await workspaceFor(context, workspaceId, 'workspace.manage');
    if (access.workspace.archivedAt) {
      fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
    }
  };
  const answer = async (status: number, more: Record<string, unknown> = {}) => {
    const { state } = await automationLog.read(context, logId);
    return context.send(status, { automation: stateJson(workspaceId, state), ...more });
  };

  if (part === undefined) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('automation.read');
    // Who can act on the workspace's work is the owners' to see.
    await workspaceFor(context, workspaceId, 'workspace.manage');
    return answer(200);
  }

  if (part === 'statuses' && context.parts.length === 4) {
    if (method !== 'PUT') methodNotAllowed(context);
    context.describeForAudit('automation.statuses');
    await owner();
    const body = await context.readJson();
    const raw = body.statuses;
    if (
      !Array.isArray(raw) ||
      raw.length > MAX_STATUSES ||
      raw.some((id) => typeof id !== 'string' || id === '' || id.length > 80)
    ) {
      fail(400, 'bad-request', `statuses is a list of at most ${MAX_STATUSES} status ids.`);
    }
    const statuses = [...new Set(raw as string[])];
    await automationLog.append(context, logId, { t: 'statuses', statuses });
    await audit('automation.statuses', { statuses });
    return answer(200);
  }

  if (part === 'accounts' && context.parts.length === 4) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('automation.account.create');
    await owner();
    const body = await context.readJson();
    const name = nameOf(body.name);
    const actions = actionsOf(body.actions);
    const { state } = await automationLog.read(context, logId);
    const active = state.accounts.filter((account) => !account.revokedAt);
    if (active.length >= MAX_SERVICE_ACCOUNTS) {
      fail(409, 'conflict', `A workspace has at most ${MAX_SERVICE_ACCOUNTS} service accounts.`);
    }
    if (active.some((account) => account.name.toLowerCase() === name.toLowerCase())) {
      fail(409, 'conflict', 'This workspace already has a service account with that name.');
    }
    const id = randomBytes(6).toString('hex');
    const token = `${TOKEN_PREFIX}_${id}_${randomBytes(32).toString('base64url')}`;
    const account: Account = {
      id,
      name,
      actions,
      tokenHash: hashOf(token),
      createdAt: new Date().toISOString(),
      createdBy: { userId: context.caller.principal.userId, name: context.caller.displayName },
    };
    await automationLog.append(context, logId, { t: 'create', account });
    await audit('automation.account.create', { accountId: id, name, actions });
    // The only time the token is ever sent.
    return answer(201, { account: accountJson(account), token });
  }

  if (part === 'accounts' && context.parts.length === 5) {
    const accountId = segment(context, 4);
    if (method !== 'PATCH' && method !== 'DELETE') methodNotAllowed(context);
    context.describeForAudit(
      method === 'DELETE' ? 'automation.account.revoke' : 'automation.account.update',
    );
    await owner();
    const { state } = await automationLog.read(context, logId);
    const account = state.accounts.find((candidate) => candidate.id === accountId);
    if (!account) fail(404, 'not-found', 'There is no such service account.');
    if (method === 'DELETE') {
      if (!account.revokedAt) {
        await automationLog.append(context, logId, {
          t: 'revoke',
          id: accountId,
          at: new Date().toISOString(),
        });
        await audit('automation.account.revoke', { accountId, name: account.name });
      }
      return answer(200);
    }
    if (account.revokedAt) fail(409, 'conflict', 'This service account has been revoked.');
    const body = await context.readJson();
    const name = body.name === undefined ? undefined : nameOf(body.name);
    const actions = body.actions === undefined ? undefined : actionsOf(body.actions);
    if (name === undefined && actions === undefined) {
      fail(400, 'bad-request', 'Send a name, actions, or both.');
    }
    if (
      name !== undefined &&
      state.accounts.some(
        (other) =>
          other.id !== accountId &&
          !other.revokedAt &&
          other.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      fail(409, 'conflict', 'This workspace already has a service account with that name.');
    }
    await automationLog.append(context, logId, {
      t: 'update',
      id: accountId,
      ...(name !== undefined ? { name } : {}),
      ...(actions !== undefined ? { actions } : {}),
    });
    await audit('automation.account.update', { accountId, name, actions });
    return answer(200);
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}

// --- What a service account does ----------------------------------------------

/** Whether a request is one a service account makes, to be answered here. */
export function isAutomationItemsRequest(parts: readonly string[]): boolean {
  return parts[0] === 'workspaces' && parts[2] === 'automation' && parts[3] === 'items';
}

const UNAUTHENTICATED =
  "Send a service account's token for this workspace: Authorization: Bearer <token>.";

/** The account a request's token is for. The same refusal whatever is wrong
 * with it, so a token cannot be probed. */
async function accountFor(
  context: V2Context,
  workspaceId: string,
): Promise<{ account: Account; state: State }> {
  const header = context.request.headers.authorization;
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  const token = match?.[1] ?? '';
  const [prefix, accountId] = token.split('_');
  if (prefix !== TOKEN_PREFIX || !accountId) fail(401, 'unauthenticated', UNAUTHENTICATED);
  const workspace = await context.deps.workspaces.getWorkspace(workspaceId);
  if (!workspace) fail(401, 'unauthenticated', UNAUTHENTICATED);
  const { state } = await automationLog.read(context, workspaceAutomationLogId(workspaceId));
  const account = state.accounts.find((candidate) => candidate.id === accountId);
  const given = Buffer.from(hashOf(token), 'hex');
  const kept = Buffer.from(account?.tokenHash ?? hashOf(''), 'hex');
  const matches = given.length === kept.length && timingSafeEqual(given, kept);
  if (!account || !matches || account.revokedAt) fail(401, 'unauthenticated', UNAUTHENTICATED);
  if (workspace.archivedAt) {
    fail(403, 'forbidden', 'This workspace is archived: nothing in it can be changed.');
  }
  return { account, state };
}

/** An address as it is kept: http or https only (as the editor's itemLinks.ts). */
function cleanLinkUrl(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '' || text.length > MAX_URL || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.toString();
  } catch {
    return null;
  }
}

interface Link {
  id: string;
  url: string;
  title?: string;
}

/** An item's links, as far as they are links. */
export function linksOf(raw: unknown): Link[] {
  if (!Array.isArray(raw)) return [];
  const links: Link[] = [];
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, url, title } = value as Record<string, unknown>;
    if (typeof id !== 'string' || typeof url !== 'string') continue;
    links.push({ id, url, ...(typeof title === 'string' && title !== '' ? { title } : {}) });
  }
  return links;
}

/** The workspace's work as it stands. */
export async function readWork(context: V2Context, workspaceId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    const { blobs } = await context.deps.documents.read(workspaceWorkLogId(workspaceId));
    for (const blob of blobs) {
      try {
        Y.applyUpdate(doc, blob.bytes);
      } catch {
        // Not an update the store can read.
      }
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return doc;
}

export const itemsOf = (work: Y.Doc): Y.Map<unknown>[] =>
  [...work.getMap<unknown>('items').values()].filter((item) => item instanceof Y.Map);

/** The workspace's work as it stands, and the item with that id in it. */
async function workWith(
  context: V2Context,
  workspaceId: string,
  itemId: string,
): Promise<{ doc: Y.Doc; item: Y.Map<unknown> }> {
  const doc = await readWork(context, workspaceId);
  const item = itemsOf(doc).find((candidate) => candidate.get('id') === itemId);
  if (item) return { doc, item };
  fail(404, 'not-found', `This workspace has no item ${itemId}.`);
}

const itemJson = (item: Y.Map<unknown>) => ({
  id: item.get('id') as string,
  title: typeof item.get('title') === 'string' ? (item.get('title') as string) : '',
  status: typeof item.get('status') === 'string' ? (item.get('status') as string) : null,
  links: linksOf(item.get('links')),
});

/**
 * Changes one item of a workspace's work as a service account: in turn
 * with everyone else's changes, stored as one more change to the work, and
 * recorded like any other.
 */
async function changeItem(
  context: V2Context,
  workspaceId: string,
  itemId: string,
  change: (item: Y.Map<unknown>) => boolean,
): Promise<ReturnType<typeof itemJson>> {
  return inTurn(workspaceId, async () => {
    const { doc, item } = await workWith(context, workspaceId, itemId);
    const before = Y.encodeStateVector(doc);
    let changed = false;
    doc.transact(() => {
      changed = change(item);
    });
    if (changed) {
      const logId = workspaceWorkLogId(workspaceId);
      const stored = await context.deps.documents.append({
        docId: logId,
        kind: 'update',
        bytes: Y.encodeStateAsUpdate(doc, before),
      });
      await recordWorkChange(context, workspaceId, stored.version);
      workspaceLogChanged(logId);
    }
    return itemJson(item);
  });
}

/**
 * Everything under /v2/workspaces/:id/automation/items. Reached before the
 * store asks who is signed in: the caller is a service account, known by
 * its token.
 */
export async function automationItems(request: V2Request, deps: V2Dependencies): Promise<void> {
  const base = { ...request, deps } as V2Context;
  request.describeForAudit('automation.item');
  const workspaceId = segment(base, 1);
  const itemId = segment(base, 4);
  const sub = request.parts[5];
  if (request.parts.length > 6 || (sub !== undefined && sub !== 'links' && sub !== 'status')) {
    fail(404, 'unsupported', `No route for ${request.url.pathname}.`);
  }
  // Someone to name before the token is checked, so a refusal is audited.
  base.caller = {
    principal: { userId: 'service:unknown', groups: [], isAdmin: false },
    displayName: null,
    subject: `service:${workspaceId}`,
  };
  const { account, state } = await accountFor(base, workspaceId);
  const context: V2Context = {
    ...base,
    caller: {
      principal: { userId: `service:${account.id}`, groups: [], isAdmin: false },
      // Named as itself wherever a person would be named.
      displayName: `${account.name} (automation)`,
      subject: `service:${workspaceId}/${account.id}`,
    },
  };
  const may = (action: AutomationAction) => {
    if (!account.actions.includes(action)) {
      fail(403, 'forbidden', `This service account may not use "${action}".`);
    }
  };
  const audit = (operation: string, detail: Record<string, unknown>) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: context.caller.subject,
      docId: null,
      detail: { workspaceId, itemId, account: account.name, ...detail },
    });

  if (sub === undefined) {
    if (request.method !== 'GET') methodNotAllowed(request);
    const { item } = await workWith(context, workspaceId, itemId);
    return request.send(200, { item: itemJson(item) });
  }

  if (sub === 'links') {
    if (request.method !== 'POST' && request.method !== 'DELETE') methodNotAllowed(request);
    may('links');
    if (request.method === 'DELETE') {
      const url = cleanLinkUrl(request.url.searchParams.get('url'));
      if (!url) fail(400, 'bad-request', 'Say which link with ?url=, its address.');
      let removed = false;
      const item = await changeItem(context, workspaceId, itemId, (map) => {
        const links = linksOf(map.get('links'));
        const kept = links.filter((link) => link.url !== url);
        removed = kept.length !== links.length;
        if (!removed) return false;
        if (kept.length > 0) map.set('links', kept);
        else map.delete('links');
        return true;
      });
      if (removed) await audit('automation.link.remove', { url });
      return request.send(200, { item });
    }
    const body = await request.readJson();
    const url = cleanLinkUrl(body.url);
    if (!url) fail(400, 'bad-request', 'url is an http or https address.');
    if (body.title !== undefined && typeof body.title !== 'string') {
      fail(400, 'bad-request', 'title is text.');
    }
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, MAX_LINK_TITLE) : '';
    let full = false;
    let added = false;
    const item = await changeItem(context, workspaceId, itemId, (map) => {
      const links = linksOf(map.get('links'));
      const existing = links.find((link) => link.url === url);
      if (existing) {
        // Sent again: the same link, renamed if a new title came with it.
        if (title === '' || existing.title === title) return false;
        map.set(
          'links',
          links.map((link) => (link === existing ? { ...link, title } : link)),
        );
        return true;
      }
      if (links.length >= MAX_LINKS) {
        full = true;
        return false;
      }
      added = true;
      map.set('links', [
        ...links,
        { id: `l-${randomUUID().slice(0, 12)}`, url, ...(title ? { title } : {}) },
      ]);
      return true;
    });
    if (full) fail(409, 'conflict', `An item has at most ${MAX_LINKS} links.`);
    if (added) await audit('automation.link.add', { url });
    return request.send(added ? 201 : 200, { item });
  }

  if (request.method !== 'PUT') methodNotAllowed(request);
  may('status');
  const body = await request.readJson();
  const status = body.status;
  if (typeof status !== 'string' || status === '') {
    fail(400, 'bad-request', 'status is the id of the status to set.');
  }
  if (!state.statuses.includes(status)) {
    fail(403, 'forbidden', 'This workspace does not let automation set that status.');
  }
  let from: string | null = null;
  let moved = false;
  const item = await changeItem(context, workspaceId, itemId, (map) => {
    const current = map.get('status');
    from = typeof current === 'string' ? current : null;
    if (current === status) return false;
    map.set('status', status);
    moved = true;
    return true;
  });
  if (moved) await audit('automation.status', { from, to: status });
  return request.send(200, { item });
}
