/**
 * /v2 workspace plan: the cadence every document in a workspace plans
 * against (docs/workspace-plan.md).
 *
 *   GET    /v2/workspaces/:id/plan/cadence?since=&wait=        the cadence
 *   POST   /v2/workspaces/:id/plan/cadence/seed                start it from a document's
 *   PUT    /v2/workspaces/:id/plan/cadence/increments/:incrementId   write one, whole
 *   DELETE /v2/workspaces/:id/plan/cadence/increments/:incrementId
 *   PUT    /v2/workspaces/:id/plan/cadence/milestones/:milestoneId   write one, whole
 *   DELETE /v2/workspaces/:id/plan/cadence/milestones/:milestoneId
 *
 * The cadence is the workspace's program increments, with their sprints and
 * capacity reservations, and its milestones. Anyone in the workspace may
 * read it (viewer); changing it takes an editor. It is stored as rows the
 * store understands (workspacePlan.ts), not as a document, and every change
 * raises the workspace's plan sequence.
 *
 * The workspace's official work items are under /plan too; their routes are
 * in itemRoutes.ts. When the cadence loses a sprint or a milestone, the
 * items that named it are released here.
 *
 * Every reply carries the whole cadence as it then stands, with that
 * sequence: it is small, and a writer who gets it back needs no second
 * request to see what someone else changed meanwhile.
 *
 * `GET ...?since=<seq>&wait=<seconds>` is held until the sequence is past
 * `since`, the wait runs out, or the caller goes away (holdUntilChanged.ts),
 * so a change reaches other browsers as it is made.
 */
import { positiveInt } from '../httpService.ts';
import {
  normalizeIncrement,
  normalizeMilestone,
  normalizeSeed,
  type Cadence,
} from '../workspacePlan.ts';
import {
  fail,
  methodNotAllowed,
  segment,
  translating,
  workspaceFor,
  type V2Context,
} from './context.ts';
import { createChangeWaiters, MAX_WAIT_SECONDS } from './holdUntilChanged.ts';
import { ITEM_COMMENT_SECTIONS, workspaceItemComments } from './itemCommentRoutes.ts';
import { ITEM_SECTIONS, workItemsChanged, workspaceItems } from './itemRoutes.ts';

const waiters = createChangeWaiters();
const waitKey = (workspaceId: string) => `plan:${workspaceId}`;

/** An object from a request body, or a refusal. */
function objectIn(body: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = body[key];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(400, 'bad-request', `Send the ${key} as an object named "${key}".`);
  }
  return value as Record<string, unknown>;
}

/** Everything under /v2/workspaces/:id/plan. */
export async function workspacePlan(context: V2Context, workspaceId: string): Promise<void> {
  const { deps, caller, method } = context;
  // The workspace's official items have routes of their own.
  if (deps.items && ITEM_SECTIONS.has(context.parts[3] ?? '')) {
    return workspaceItems(context, workspaceId, deps.items);
  }
  // And so has what people said about them.
  if (deps.items && ITEM_COMMENT_SECTIONS.has(context.parts[3] ?? '')) {
    return workspaceItemComments(context, workspaceId, deps.items);
  }
  const plan = deps.plan;
  // A store set up without a plan answers as one that predates it.
  if (!plan || context.parts[3] !== 'cadence') {
    fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  }
  const kind = context.parts[4];
  const audit = (operation: string, detail: Record<string, unknown> = {}) =>
    context.record({
      operation,
      outcome: 'ok',
      subject: caller.subject,
      docId: null,
      detail: { workspaceId, ...detail },
    });
  const changed = (cadence: Cadence) => {
    waiters.changed(waitKey(workspaceId));
    return cadence;
  };
  /** After the cadence may have lost a sprint or a milestone: the official
   * items that named one go to the backlog, or lose their milestone. */
  const releaseItems = async (cadence: Cadence) => {
    if (!deps.items) return;
    const released = await deps.items.releaseMissing(workspaceId, {
      sprintIds: cadence.increments.flatMap((increment) =>
        increment.sprints.map((sprint) => sprint.id),
      ),
      milestoneIds: cadence.milestones.map((milestone) => milestone.id),
    });
    if (released > 0) workItemsChanged(workspaceId);
  };

  // /v2/workspaces/:id/plan/cadence
  if (kind === undefined) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('plan.cadence.read');
    await workspaceFor(context, workspaceId, 'plan.read');
    const since = positiveInt(context.url.searchParams.get('since'), 'since') ?? 0;
    const wait = Math.min(
      positiveInt(context.url.searchParams.get('wait'), 'wait') ?? 0,
      MAX_WAIT_SECONDS,
    );
    if (wait > 0) {
      await waiters.wait(
        context.request,
        waitKey(workspaceId),
        async () => (await plan.seq(workspaceId)) > since,
        wait,
      );
    }
    const cadence = await translating(() => plan.cadence(workspaceId));
    return context.send(200, { cadence });
  }

  if (kind === 'seed' && context.parts.length === 5) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('plan.cadence.seed');
    await workspaceFor(context, workspaceId, 'plan.write');
    const body = await context.readJson();
    const result = await translating(async () => plan.seed(workspaceId, normalizeSeed(body)));
    if (result.seeded) {
      changed(result.cadence);
      await audit('plan.cadence.seed', {
        increments: result.cadence.increments.length,
        milestones: result.cadence.milestones.length,
      });
    }
    return context.send(200, result);
  }

  if ((kind === 'increments' || kind === 'milestones') && context.parts.length === 6) {
    const id = segment(context, 5);
    const what = kind === 'increments' ? 'increment' : 'milestone';
    if (method === 'PUT') {
      context.describeForAudit(`plan.${what}.put`);
      await workspaceFor(context, workspaceId, 'plan.write');
      const body = await context.readJson();
      // The address says which one; a body that names another is a mistake.
      const sent = { ...objectIn(body, what) };
      if (sent.id !== undefined && sent.id !== id) {
        fail(400, 'bad-request', `The ${what} sent is not the one this address names.`);
      }
      sent.id = id;
      const cadence = await translating(async () =>
        kind === 'increments'
          ? plan.putIncrement(workspaceId, normalizeIncrement(sent))
          : plan.putMilestone(workspaceId, normalizeMilestone(sent)),
      );
      if (kind === 'increments') await releaseItems(cadence);
      await audit(`plan.${what}.put`, { [`${what}Id`]: id });
      return context.send(200, { cadence: changed(cadence) });
    }
    if (method === 'DELETE') {
      context.describeForAudit(`plan.${what}.delete`);
      await workspaceFor(context, workspaceId, 'plan.write');
      const cadence = await translating(() =>
        kind === 'increments'
          ? plan.deleteIncrement(workspaceId, id)
          : plan.deleteMilestone(workspaceId, id),
      );
      await releaseItems(cadence);
      await audit(`plan.${what}.delete`, { [`${what}Id`]: id });
      return context.send(200, { cadence: changed(cadence) });
    }
    methodNotAllowed(context);
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}
