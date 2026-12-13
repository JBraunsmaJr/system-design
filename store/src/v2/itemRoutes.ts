/**
 * /v2 workspace plan: the workspace's official work items
 * (docs/workspace-plan.md).
 *
 *   PUT    /v2/workspaces/:id/plan/key                          choose the KEY of ENG-412
 *   GET    /v2/workspaces/:id/plan/items?since=&wait=           the items, or what changed
 *   POST   /v2/workspaces/:id/plan/items                        make one in the workspace
 *   GET    /v2/workspaces/:id/plan/items/:number                one item
 *   PATCH  /v2/workspaces/:id/plan/items/:number                change fields of one
 *   DELETE /v2/workspaces/:id/plan/items/:number                remove one whose document is gone
 *   GET    /v2/workspaces/:id/plan/items/:number/history        every change to one
 *   POST   /v2/workspaces/:id/plan/promotions                   make a document's items official
 *   POST   /v2/workspaces/:id/plan/types                        add an item type
 *   PUT    /v2/workspaces/:id/plan/types/:typeId                change one
 *   DELETE /v2/workspaces/:id/plan/types/:typeId                delete one nothing uses
 *   PUT    /v2/workspaces/:id/plan/links/:relationship/:from/:to     link two items
 *   DELETE /v2/workspaces/:id/plan/links/:relationship/:from/:to
 *
 * Anyone in the workspace may read (viewer). Making, changing, linking and
 * promoting take an editor. Choosing the key and removing an item take an
 * owner: the first names every id the workspace will ever give out, and
 * the second is the only thing here that cannot be taken back.
 *
 * Items are rows the store understands (workItems.ts). A change is a patch
 * to named fields and the last write to a field wins; there is nothing to
 * merge, so these routes need the store to be reachable. Every change
 * raises the workspace's item sequence, and
 * `GET .../items?since=<seq>&wait=<seconds>` is held until the sequence is
 * past `since` (holdUntilChanged.ts).
 *
 * A sprint or milestone an item names must be one of the workspace's
 * cadence. The store does not know the team, so an assignee, a priority or
 * a champion is kept as given.
 */
import { positiveInt } from '../httpService.ts';
import {
  WORK_ITEM_RELATIONSHIPS,
  normalizeKey,
  normalizeNewItem,
  normalizePatch,
  normalizePromotion,
  normalizeType,
  type WorkItemLink,
  type WorkItemRelationship,
  type WorkItemStore,
} from '../workItems.ts';
import {
  fail,
  methodNotAllowed,
  segment,
  translating,
  workspaceFor,
  type V2Context,
} from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';

const waiters = createChangeWaiters();
const waitKey = (workspaceId: string) => `items:${workspaceId}`;

/** Tells whoever is waiting on a workspace's items that they changed. */
export function workItemsChanged(workspaceId: string): void {
  waiters.changed(waitKey(workspaceId));
}

/** The sections of /plan that are handled here. */
export const ITEM_SECTIONS: ReadonlySet<string> = new Set([
  'key',
  'items',
  'promotions',
  'types',
  'links',
]);

function itemNumber(context: V2Context, index: number): number {
  const value = Number(segment(context, index));
  if (!Number.isInteger(value) || value < 1) {
    fail(400, 'bad-request', 'An item is named by its number.');
  }
  return value;
}

/** Everything under /v2/workspaces/:id/plan that is about items. */
export async function workspaceItems(
  context: V2Context,
  workspaceId: string,
  items: WorkItemStore,
): Promise<void> {
  const { deps, caller, method, parts } = context;
  const section = parts[3];
  const userId = caller.principal.userId;
  const audit = (operation: string, detail: Record<string, unknown> = {}) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });
  const changed = () => workItemsChanged(workspaceId);

  /** Refuses a sprint or a milestone the workspace's cadence does not have. */
  const checkCadence = async (
    named: Array<{ sprintId?: string | null; milestoneId?: string | null }>,
  ) => {
    if (!deps.plan) return;
    const sprintIds = new Set(named.map((entry) => entry.sprintId).filter(Boolean));
    const milestoneIds = new Set(named.map((entry) => entry.milestoneId).filter(Boolean));
    if (sprintIds.size === 0 && milestoneIds.size === 0) return;
    const cadence = await translating(() => deps.plan!.cadence(workspaceId));
    for (const increment of cadence.increments) {
      for (const sprint of increment.sprints) sprintIds.delete(sprint.id);
    }
    for (const milestone of cadence.milestones) milestoneIds.delete(milestone.id);
    const [sprint] = sprintIds;
    const [milestone] = milestoneIds;
    if (sprint !== undefined) {
      fail(409, 'conflict', `The workspace has no sprint ${sprint}.`);
    }
    if (milestone !== undefined) {
      fail(409, 'conflict', `The workspace has no milestone ${milestone}.`);
    }
  };

  // /v2/workspaces/:id/plan/key
  if (section === 'key' && parts.length === 4) {
    if (method !== 'PUT') methodNotAllowed(context);
    context.describeForAudit('plan.key.set');
    await workspaceFor(context, workspaceId, 'workspace.manage');
    const body = await context.readJson();
    const key = await translating(async () => items.setKey(workspaceId, normalizeKey(body.key)));
    changed();
    await audit('plan.key.set', { key });
    return context.send(200, { key });
  }

  // /v2/workspaces/:id/plan/items
  if (section === 'items' && parts.length === 4) {
    if (method === 'GET') {
      context.describeForAudit('plan.items.read');
      await workspaceFor(context, workspaceId, 'plan.read');
      const sinceParam = context.url.searchParams.get('since');
      const since = sinceParam === null ? undefined : (positiveInt(sinceParam, 'since') ?? 0);
      const wait = Math.min(
        positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
        MAX_WAIT_SECONDS,
      );
      if (wait > 0 && since !== undefined) {
        await waiters.wait(
          context.request,
          waitKey(workspaceId),
          async () => (await items.seq(workspaceId)) > since,
          wait,
        );
      }
      const workItems = await translating(() => items.snapshot(workspaceId, since));
      return context.send(200, { workItems });
    }
    if (method === 'POST') {
      context.describeForAudit('plan.item.create');
      await workspaceFor(context, workspaceId, 'plan.write');
      const body = await context.readJson();
      const item = await translating(async () => {
        const fields = normalizeNewItem(body.item);
        await checkCadence([fields]);
        return items.create(workspaceId, fields, userId);
      });
      changed();
      await audit('plan.item.create', { number: item.number });
      return context.send(201, { item });
    }
    methodNotAllowed(context);
  }

  // /v2/workspaces/:id/plan/items/:number
  if (section === 'items' && parts.length === 5) {
    const number = itemNumber(context, 4);
    if (method === 'GET') {
      context.describeForAudit('plan.item.read');
      await workspaceFor(context, workspaceId, 'plan.read');
      return context.send(200, { item: await translating(() => items.item(workspaceId, number)) });
    }
    if (method === 'PATCH') {
      context.describeForAudit('plan.item.patch');
      await workspaceFor(context, workspaceId, 'plan.write');
      const body = await context.readJson();
      const { item, fields } = await translating(async () => {
        const patch = normalizePatch(body.changes);
        await checkCadence([patch]);
        return {
          item: await items.patch(workspaceId, number, patch, userId),
          fields: Object.keys(patch),
        };
      });
      changed();
      await audit('plan.item.patch', { number, fields });
      return context.send(200, { item });
    }
    if (method === 'DELETE') {
      context.describeForAudit('plan.item.remove');
      await workspaceFor(context, workspaceId, 'workspace.manage');
      const item = await translating(() => items.item(workspaceId, number));
      // Official items are canceled. One goes only after the document it
      // came from has.
      if (item.origin && (await deps.catalog.get(item.origin.docId)) !== null) {
        fail(
          409,
          'conflict',
          'The document this item came from still exists. Cancel the item instead.',
        );
      }
      await translating(() => items.remove(workspaceId, number));
      changed();
      await audit('plan.item.remove', { number });
      return context.send(200, { removed: true });
    }
    methodNotAllowed(context);
  }

  // /v2/workspaces/:id/plan/items/:number/history
  if (section === 'items' && parts.length === 6 && parts[5] === 'history') {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('plan.item.history');
    await workspaceFor(context, workspaceId, 'plan.read');
    const number = itemNumber(context, 4);
    return context.send(200, {
      history: await translating(() => items.history(workspaceId, number)),
    });
  }

  // /v2/workspaces/:id/plan/promotions
  if (section === 'promotions' && parts.length === 4) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('plan.promote');
    await workspaceFor(context, workspaceId, 'plan.write');
    const body = await context.readJson();
    const result = await translating(async () => {
      const promotion = normalizePromotion(body.promotion);
      context.describeForAudit('plan.promote', promotion.docId);
      // Only a document of this workspace: its items become the
      // workspace's, and a document elsewhere answers to other people.
      const entry = await deps.catalog.get(promotion.docId);
      if (!entry || entry.workspaceId !== workspaceId) {
        fail(404, 'not-found', 'This workspace has no such document.');
      }
      await checkCadence(promotion.items);
      return { docId: promotion.docId, ...(await items.promote(workspaceId, promotion, userId)) };
    });
    if (result.minted > 0) changed();
    await context.record({
      operation: 'plan.promote',
      outcome: 'ok',
      subject: caller.subject,
      docId: result.docId,
      detail: { workspaceId, minted: result.minted },
    });
    return context.send(200, {
      numbers: result.numbers,
      minted: result.minted,
      seq: result.seq,
      key: await items.key(workspaceId),
    });
  }

  // /v2/workspaces/:id/plan/types
  if (section === 'types' && parts.length === 4) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('plan.type.create');
    await workspaceFor(context, workspaceId, 'plan.write');
    const body = await context.readJson();
    const type = await translating(async () => {
      const { id: _id, ...sent } = normalizeType(body.type);
      return items.putType(workspaceId, sent);
    });
    changed();
    await audit('plan.type.create', { typeId: type.id });
    return context.send(201, { type });
  }

  // /v2/workspaces/:id/plan/types/:typeId
  if (section === 'types' && parts.length === 5) {
    const typeId = segment(context, 4);
    if (method === 'PUT') {
      context.describeForAudit('plan.type.put');
      await workspaceFor(context, workspaceId, 'plan.write');
      const body = await context.readJson();
      const type = await translating(async () =>
        items.putType(workspaceId, { ...normalizeType(body.type), id: typeId }),
      );
      changed();
      await audit('plan.type.put', { typeId });
      return context.send(200, { type });
    }
    if (method === 'DELETE') {
      context.describeForAudit('plan.type.delete');
      await workspaceFor(context, workspaceId, 'plan.write');
      await translating(() => items.deleteType(workspaceId, typeId));
      changed();
      await audit('plan.type.delete', { typeId });
      return context.send(200, { removed: true });
    }
    methodNotAllowed(context);
  }

  // /v2/workspaces/:id/plan/links/:relationship/:from/:to
  if (section === 'links' && parts.length === 7) {
    if (method !== 'PUT' && method !== 'DELETE') methodNotAllowed(context);
    const relationship = segment(context, 4) as WorkItemRelationship;
    if (!WORK_ITEM_RELATIONSHIPS.includes(relationship)) {
      fail(400, 'bad-request', `A link is one of ${WORK_ITEM_RELATIONSHIPS.join(', ')}.`);
    }
    const link: WorkItemLink = {
      relationship,
      from: itemNumber(context, 5),
      to: itemNumber(context, 6),
    };
    const operation = method === 'PUT' ? 'plan.link.put' : 'plan.link.delete';
    context.describeForAudit(operation);
    await workspaceFor(context, workspaceId, 'plan.write');
    await translating(() =>
      method === 'PUT'
        ? items.link(workspaceId, link, userId)
        : items.unlink(workspaceId, link, userId),
    );
    changed();
    await audit(operation, { ...link });
    return context.send(200, method === 'PUT' ? { linked: true } : { removed: true });
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}
