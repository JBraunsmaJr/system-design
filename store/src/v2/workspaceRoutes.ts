/**
 * /v2/workspaces: workspaces, their members and their group mappings.
 *
 *   GET    /v2/workspaces                          the caller's workspaces
 *   POST   /v2/workspaces                          create one, with what its ticket ids start with
 *   GET    /v2/workspaces/:id                      one workspace
 *   PATCH  /v2/workspaces/:id                      rename it, or change its classification marking
 *   POST   /v2/workspaces/:id/archive              (administrators)
 *   POST   /v2/workspaces/:id/restore              (administrators)
 *   GET    /v2/workspaces/:id/members              members and group mappings
 *   PUT    /v2/workspaces/:id/members/:userId      add someone or change their role
 *   DELETE /v2/workspaces/:id/members/:userId
 *   PUT    /v2/workspaces/:id/groups               map a group or change its role
 *   DELETE /v2/workspaces/:id/groups?group=        remove a group's role
 *   GET    /v2/workspaces/:id/people?query=        find people to add
 *
 * Documents inside a workspace are in documentRoutes.ts, and the team its
 * documents share is in teamRoutes.ts.
 */
import { workspaceAutomation } from './automationRoutes.ts';
import { workspaceGitlab } from './gitlabRoutes.ts';
import { workspaceDemos } from './demoRoutes.ts';
import { workspaceSecurity } from './securityRoutes.ts';
import { canCreateWorkspace } from '../permissions.ts';
import { requireRole } from '../workspaces.ts';
import {
  fail,
  methodNotAllowed,
  requireAdmin,
  segment,
  translating,
  workspaceFor,
  workspaceJson,
  type V2Context,
} from './context.ts';
import { workspaceDocuments } from './documentRoutes.ts';
import { workspacePoker } from './pokerRoutes.ts';
import { workspaceScrum } from './presentationRoutes.ts';
import { workspaceTeam } from './teamRoutes.ts';
import { prefixForNew, requirePrefix, setPrefix } from './workIds.ts';
import { workspaceWork } from './workRoutes.ts';

/** How many people a search returns at most. */
const PEOPLE_LIMIT = 20;

export async function workspaceRoutes(context: V2Context): Promise<void> {
  const { deps, caller, method } = context;
  const { principal } = caller;
  const audit = (operation: string, detail: Record<string, unknown>) =>
    context.record({ operation, outcome: 'ok', subject: caller.subject, docId: null, detail });

  // /v2/workspaces
  if (context.parts.length === 1) {
    if (method === 'GET') {
      context.describeForAudit('workspace.list');
      const includeArchived = context.url.searchParams.get('archived') === 'true';
      const accessible = await deps.workspaces.listAccessible(principal, { includeArchived });
      return context.send(200, { workspaces: accessible.map(workspaceJson) });
    }
    if (method === 'POST') {
      context.describeForAudit('workspace.create');
      if (!canCreateWorkspace(principal, deps.workspaceCreation)) {
        fail(403, 'forbidden', 'Only store administrators can create workspaces here.');
      }
      const body = await context.readJson();
      const wanted = body.prefix === undefined ? null : requirePrefix(body.prefix);
      const prefix = await prefixForNew(context, wanted);
      const workspace = await translating(() =>
        deps.workspaces.createWorkspace({
          name: body.name as string,
          createdBy: principal.userId,
        }),
      );
      // Taken by another being made at the same moment, it is the next that
      // is free: the workspace is there, and its owner can choose again.
      const { prefix: given } = await setPrefix(context, workspace.workspaceId, prefix).catch(
        async () => setPrefix(context, workspace.workspaceId, await prefixForNew(context, null)),
      );
      await audit('workspace.create', {
        workspaceId: workspace.workspaceId,
        name: workspace.name,
        prefix: given,
      });
      return context.send(201, {
        workspace: workspaceJson({ workspace, role: 'owner', source: { kind: 'member' } }),
      });
    }
    methodNotAllowed(context);
  }

  const workspaceId = segment(context, 1);
  const section = context.parts[2];

  // /v2/workspaces/:id
  if (section === undefined) {
    if (method === 'GET') {
      context.describeForAudit('workspace.read');
      return context.send(200, {
        workspace: workspaceJson(await workspaceFor(context, workspaceId, 'workspace.read')),
      });
    }
    if (method === 'PATCH') {
      context.describeForAudit('workspace.rename');
      const access = await workspaceFor(context, workspaceId, 'workspace.manage');
      const body = await context.readJson();
      if (body.classification !== undefined && body.name !== undefined) {
        fail(400, 'bad-request', 'Change the name or the classification, one at a time.');
      }
      if (body.classification !== undefined) {
        context.describeForAudit('workspace.classification');
        const marked = await translating(() =>
          deps.workspaces.setClassification(workspaceId, body.classification as string | null),
        );
        await audit('workspace.classification', {
          workspaceId,
          classification: marked.classification,
        });
        return context.send(200, { workspace: workspaceJson({ ...access, workspace: marked }) });
      }
      const workspace = await translating(() =>
        deps.workspaces.renameWorkspace(workspaceId, body.name as string),
      );
      await audit('workspace.rename', { workspaceId, name: workspace.name });
      return context.send(200, { workspace: workspaceJson({ ...access, workspace }) });
    }
    methodNotAllowed(context);
  }

  if ((section === 'archive' || section === 'restore') && context.parts.length === 3) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit(`workspace.${section}`);
    requireAdmin(context);
    const workspace = await translating(() =>
      deps.workspaces.setArchived(workspaceId, section === 'archive'),
    );
    await audit(`workspace.${section}`, { workspaceId });
    return context.send(200, {
      workspace: workspaceJson({ workspace, role: 'owner', source: { kind: 'admin' } }),
    });
  }

  if (section === 'members') {
    // /v2/workspaces/:id/members
    if (context.parts.length === 3) {
      if (method !== 'GET') methodNotAllowed(context);
      context.describeForAudit('workspace.members');
      await workspaceFor(context, workspaceId, 'workspace.read');
      const [members, groups] = await Promise.all([
        deps.workspaces.listMembers(workspaceId),
        deps.workspaces.listGroupMappings(workspaceId),
      ]);
      return context.send(200, {
        members: await Promise.all(
          members.map(async (member) => ({
            userId: member.userId,
            displayName: await displayNameOf(context, member.userId),
            role: member.role,
            addedAt: member.addedAt,
          })),
        ),
        groups: groups.map((mapping) => ({
          group: mapping.group,
          role: mapping.role,
          addedAt: mapping.addedAt,
        })),
      });
    }
    // /v2/workspaces/:id/members/:userId
    if (context.parts.length === 4) {
      const userId = segment(context, 3);
      if (method === 'PUT') {
        context.describeForAudit('workspace.member.put');
        await workspaceFor(context, workspaceId, 'workspace.manage');
        const body = await context.readJson();
        const member = await translating(async () =>
          deps.workspaces.putMember({
            workspaceId,
            userId,
            role: requireRole(body.role),
            addedBy: principal.userId,
          }),
        );
        await audit('workspace.member.put', { workspaceId, userId, role: member.role });
        return context.send(200, {
          member: {
            userId: member.userId,
            displayName: await displayNameOf(context, member.userId),
            role: member.role,
            addedAt: member.addedAt,
          },
        });
      }
      if (method === 'DELETE') {
        context.describeForAudit('workspace.member.remove');
        await workspaceFor(context, workspaceId, 'workspace.manage');
        const removed = await translating(() => deps.workspaces.removeMember(workspaceId, userId));
        if (!removed) fail(404, 'not-found', 'That person was not added to this workspace.');
        await audit('workspace.member.remove', { workspaceId, userId });
        return context.send(200, { removed: true });
      }
      methodNotAllowed(context);
    }
  }

  // /v2/workspaces/:id/groups
  //
  // The group is named in the body or the query, never in the path. A
  // group's name is whatever the identity provider calls it, and Keycloak's
  // start with a slash: "/platform-eng". A reverse proxy that serves the
  // store under a prefix rewrites the path, turning an encoded slash back
  // into a real one, and the name would arrive as something else.
  if (section === 'groups' && context.parts.length === 3) {
    if (method === 'PUT') {
      context.describeForAudit('workspace.group.put');
      await workspaceFor(context, workspaceId, 'workspace.manage');
      const body = await context.readJson();
      const group = body.group as string;
      const mapping = await translating(async () =>
        deps.workspaces.putGroupMapping({
          workspaceId,
          group,
          role: requireRole(body.role),
          addedBy: principal.userId,
        }),
      );
      await audit('workspace.group.put', { workspaceId, group: mapping.group, role: mapping.role });
      return context.send(200, {
        group: { group: mapping.group, role: mapping.role, addedAt: mapping.addedAt },
      });
    }
    if (method === 'DELETE') {
      context.describeForAudit('workspace.group.remove');
      await workspaceFor(context, workspaceId, 'workspace.manage');
      const group = context.url.searchParams.get('group') ?? '';
      if (group === '') fail(400, 'bad-request', 'Name the group to remove: ?group=...');
      const removed = await translating(() =>
        deps.workspaces.removeGroupMapping(workspaceId, group),
      );
      if (!removed) fail(404, 'not-found', 'That group is not mapped in this workspace.');
      await audit('workspace.group.remove', { workspaceId, group });
      return context.send(200, { removed: true });
    }
    methodNotAllowed(context);
  }

  // /v2/workspaces/:id/poker
  if (section === 'poker' && context.parts.length === 3) {
    return workspacePoker(context, workspaceId);
  }

  // /v2/workspaces/:id/scrum
  if (section === 'scrum' && context.parts.length === 3) {
    return workspaceScrum(context, workspaceId);
  }

  // /v2/workspaces/:id/people?query=
  // The store's user list is not public: only someone who can add members
  // here may search it, and only by name.
  if (section === 'people' && context.parts.length === 3) {
    if (method !== 'GET') methodNotAllowed(context);
    context.describeForAudit('workspace.people');
    await workspaceFor(context, workspaceId, 'workspace.manage');
    const query = (context.url.searchParams.get('query') ?? '').trim().toLowerCase();
    if (query.length < 2) {
      fail(400, 'bad-request', 'Search for at least two characters of a name.');
    }
    const people = (await deps.directory.listUsers())
      .filter((user) => (user.displayName ?? '').toLowerCase().includes(query))
      .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
      .slice(0, PEOPLE_LIMIT)
      .map((user) => ({ userId: user.userId, displayName: user.displayName ?? null }));
    return context.send(200, { people });
  }

  // /v2/workspaces/:id/documents
  if (section === 'documents' && context.parts.length === 3) {
    return workspaceDocuments(context, workspaceId);
  }

  // /v2/workspaces/:id/team, and what is under it
  if (section === 'team') {
    return workspaceTeam(context, workspaceId);
  }

  // /v2/workspaces/:id/work, and what is under it
  if (section === 'work') {
    return workspaceWork(context, workspaceId);
  }

  // /v2/workspaces/:id/demos, and what is under it
  if (section === 'demos') {
    return workspaceDemos(context, workspaceId);
  }

  // /v2/workspaces/:id/security, and what is under it
  if (section === 'security') {
    return workspaceSecurity(context, workspaceId);
  }

  // /v2/workspaces/:id/automation: its service accounts (automationRoutes.ts)
  if (section === 'automation') {
    return workspaceAutomation(context, workspaceId);
  }

  // /v2/workspaces/:id/gitlab, and what is under it
  if (section === 'gitlab') {
    return workspaceGitlab(context, workspaceId);
  }

  fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
}

/** A person's name for a list. Someone whose account is gone has none. */
async function displayNameOf(context: V2Context, userId: string): Promise<string | null> {
  try {
    return (await context.deps.directory.getUser(userId)).displayName ?? null;
  } catch {
    return null;
  }
}
