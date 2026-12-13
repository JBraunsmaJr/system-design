/**
 * The editor's client for the store's workspace API (/v2).
 *
 * In this API the server decides access, so there is nothing here to seal,
 * wrap or enroll: a request carries the session cookie, and the store allows
 * it or not from the signed-in person's role. See docs/trusted-store.md.
 *
 * Errors are StoreClientError, with a reason the editor can act on:
 * "offline", "conflict", "forbidden" and so on.
 */
import type {
  OfficialFields,
  OfficialItem,
  OfficialLink,
  OfficialType,
  PromotionPayload,
} from '../../domain/requirements/promotion.ts';
import { StoreClientError, type StoreClientErrorReason } from '../access/storeErrors.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';

export type WorkspaceRole = 'viewer' | 'editor' | 'owner';

/** How a role was arrived at. */
export type RoleSource = { kind: 'member' } | { kind: 'group'; group: string } | { kind: 'admin' };

export interface TrustedWorkspace {
  workspaceId: string;
  name: string;
  createdAt: string;
  archivedAt: string | null;
  /** The signed-in person's own role here, and how they came by it. */
  role: WorkspaceRole;
  via: RoleSource;
}

export interface TrustedDocument {
  docId: string;
  workspaceId: string;
  title: string;
  createdAt: string;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
  purgeAfter: string | null;
  legalHold: { reason: string; placedAt: string } | null;
}

export interface TrustedDocumentSession {
  room: string;
  key: string;
  /** Null where the relay admits anyone who knows the room. */
  relayToken: string | null;
  relayTokenExpiresAt: string | null;
}

/** Who is presenting one of a document's demos, and where they are. */
export interface TrustedPresentation {
  docId: string;
  /** Goes up with every write; 0 before anyone has presented. */
  version: number;
  live: boolean;
  /** Unchecked: see parseLivePosition. */
  position: unknown;
  presenter: { userId: string; name: string | null } | null;
  /** Whether the signed-in person is the presenter. */
  mine: boolean;
  updatedAt: string | null;
}

/** Feedback left on a document's demos. `items` is null when nothing has
 * changed since the version asked about. Items are unchecked: see
 * parseFeedbackItem. */
export interface TrustedFeedback {
  docId: string;
  version: number;
  items: unknown[] | null;
}

/** Comments on a document's requirement items. `items` is null when
 * nothing has changed since the version asked about. Items are unchecked:
 * see parseItemComment. */
export interface TrustedComments {
  /** Absent for a workspace's comments on its official items. */
  docId?: string;
  version: number;
  items: unknown[] | null;
}

/** Someone a comment on a document can mention. */
export interface TrustedMentionable {
  userId: string;
  displayName: string;
  /** The caller. */
  me: boolean;
}

/** What was said to the caller. Items are unchecked: see
 * parseMentionNotifications. */
export interface TrustedNotifications {
  unread: number;
  items: unknown[];
}

export interface TrustedMe {
  user: { userId: string; displayName: string | null };
  groups: string[];
  isAdmin: boolean;
  canCreateWorkspaces: boolean;
}

export interface TrustedMember {
  userId: string;
  displayName: string | null;
  role: WorkspaceRole;
  addedAt: string;
}

export interface TrustedGroupMapping {
  group: string;
  role: WorkspaceRole;
  addedAt: string;
}

/**
 * A workspace's cadence (docs/workspace-plan.md): the program increments,
 * with their sprints and reservations, and the milestones every document in
 * the workspace plans against. A milestone here says nothing about which
 * items it is for: those are each document's own.
 */
export interface TrustedCadence {
  /** Rises with every change; 0 before anything was written. */
  seq: number;
  increments: ProgramIncrement[];
  milestones: Milestone[];
}

/** A workspace's official work items, as the store holds them. */
export interface TrustedWorkItems {
  /** Rises with every change to the items; 0 before anything was made. */
  seq: number;
  /** The KEY of an id like ENG-412. Null until an owner chooses it. */
  key: string | null;
  types: OfficialType[];
  /** Every item, or with `since` those changed after it. */
  items: OfficialItem[];
  links: OfficialLink[];
  /** Numbers removed after `since`. */
  removed: number[];
}

/** One change to an official item. */
export interface WorkItemChange {
  number: number;
  at: string;
  userId: string | null;
  field: string;
  from?: unknown;
  to?: unknown;
}

/** A milestone as the store takes it: without the items it is for, which
 * are a document's, and without when it was written, which the store says. */
export type CadenceMilestone = Omit<
  Milestone,
  'relatedItemIds' | 'relatedWorkableItemIds' | 'createdAt' | 'updatedAt'
>;

const cadenceMilestone = (milestone: Milestone | CadenceMilestone): CadenceMilestone => {
  const { id, type, name, scheduledAt, version, description, color, icon } = milestone;
  return { id, type, name, scheduledAt, version, description, color, icon };
};

export interface TrustedStoreClientOptions {
  /** Where the store is, e.g. https://store.example.com */
  baseUrl: string;
  /** Injected for tests; defaults to the platform fetch with cookies. */
  fetch?: typeof fetch;
}

const toBase64 = (bytes: Uint8Array) => {
  // In chunks: spreading a large update into one call overflows the stack.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

const KNOWN_REASONS: readonly StoreClientErrorReason[] = [
  'unauthenticated',
  'not-found',
  'deleted',
  'conflict',
  'quota',
  'too-large',
  'forbidden',
];

export function createTrustedStoreClient(options: TrustedStoreClientOptions) {
  const call =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      fetch(input, { ...init, credentials: 'include' }));
  const base = `${options.baseUrl.replace(/\/+$/, '')}/v2`;
  const id = encodeURIComponent;

  async function request(
    path: string,
    init: { method?: string; body?: unknown; keepalive?: boolean; signal?: AbortSignal } = {},
  ): Promise<{ body: Record<string, unknown>; version: number | null }> {
    let response: Response;
    try {
      response = await call(`${base}${path}`, {
        method: init.method ?? 'GET',
        keepalive: init.keepalive,
        signal: init.signal,
        headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (error) {
      // The store being unreachable is ordinary - the editor works without
      // it - so it is its own reason rather than an error to surface raw.
      throw new StoreClientError(`The store could not be reached: ${String(error)}`, 'offline');
    }
    const text = await response.text();
    let body: Record<string, unknown>;
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new StoreClientError(
        'The store returned something that is not JSON.',
        'store-error',
        response.status,
      );
    }
    if (!response.ok) {
      const error = (body.error ?? {}) as { reason?: string; message?: string };
      const reason = KNOWN_REASONS.includes(error.reason as StoreClientErrorReason)
        ? (error.reason as StoreClientErrorReason)
        : 'store-error';
      throw new StoreClientError(
        error.message ?? `The store refused the request (${response.status}).`,
        reason,
        response.status,
      );
    }
    const header = response.headers.get('x-document-version');
    return { body, version: header === null ? null : Number(header) };
  }

  return {
    /** Who is signed in and what they may do store-wide. Throws
     * `unauthenticated` when nobody is. */
    async me(): Promise<TrustedMe> {
      return (await request('/me')).body as unknown as TrustedMe;
    },

    // --- Workspaces --------------------------------------------------------

    /** The signed-in person's workspaces, in name order. */
    async listWorkspaces(options: { includeArchived?: boolean } = {}): Promise<TrustedWorkspace[]> {
      const { body } = await request(
        `/workspaces${options.includeArchived ? '?archived=true' : ''}`,
      );
      return body.workspaces as TrustedWorkspace[];
    },

    async createWorkspace(name: string): Promise<TrustedWorkspace> {
      const { body } = await request('/workspaces', { method: 'POST', body: { name } });
      return body.workspace as TrustedWorkspace;
    },

    async renameWorkspace(workspaceId: string, name: string): Promise<TrustedWorkspace> {
      const { body } = await request(`/workspaces/${id(workspaceId)}`, {
        method: 'PATCH',
        body: { name },
      });
      return body.workspace as TrustedWorkspace;
    },

    async setWorkspaceArchived(workspaceId: string, archived: boolean): Promise<TrustedWorkspace> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/${archived ? 'archive' : 'restore'}`,
        { method: 'POST' },
      );
      return body.workspace as TrustedWorkspace;
    },

    // --- Members and groups ------------------------------------------------

    async listMembers(
      workspaceId: string,
    ): Promise<{ members: TrustedMember[]; groups: TrustedGroupMapping[] }> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/members`);
      return {
        members: body.members as TrustedMember[],
        groups: body.groups as TrustedGroupMapping[],
      };
    },

    /** Adds someone, or changes the role of someone already there. */
    async putMember(
      workspaceId: string,
      userId: string,
      role: WorkspaceRole,
    ): Promise<TrustedMember> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/members/${id(userId)}`, {
        method: 'PUT',
        body: { role },
      });
      return body.member as TrustedMember;
    },

    async removeMember(workspaceId: string, userId: string): Promise<void> {
      await request(`/workspaces/${id(workspaceId)}/members/${id(userId)}`, { method: 'DELETE' });
    },

    /** Maps an identity-provider group to a role, or changes its role. */
    async putGroupMapping(
      workspaceId: string,
      group: string,
      role: WorkspaceRole,
    ): Promise<TrustedGroupMapping> {
      // The group goes in the body, not the address: its name may contain
      // a slash, which a proxy in front of the store would rewrite.
      const { body } = await request(`/workspaces/${id(workspaceId)}/groups`, {
        method: 'PUT',
        body: { group, role },
      });
      return body.group as TrustedGroupMapping;
    },

    async removeGroupMapping(workspaceId: string, group: string): Promise<void> {
      await request(`/workspaces/${id(workspaceId)}/groups?group=${encodeURIComponent(group)}`, {
        method: 'DELETE',
      });
    },

    /** People to add, by name. At least two characters. */
    async findPeople(
      workspaceId: string,
      query: string,
    ): Promise<{ userId: string; displayName: string | null }[]> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/people?query=${encodeURIComponent(query)}`,
      );
      return body.people as { userId: string; displayName: string | null }[];
    },

    // --- Documents ---------------------------------------------------------

    async listDocuments(
      workspaceId: string,
      options: { deleted?: boolean } = {},
    ): Promise<TrustedDocument[]> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/documents${options.deleted ? '?deleted=true' : ''}`,
      );
      return body.documents as TrustedDocument[];
    },

    /** Puts a new, empty document in a workspace. Its content follows as
     * updates. Refused (`conflict`) if the id is already in the store. */
    async createDocument(
      workspaceId: string,
      document: { docId: string; title: string },
    ): Promise<TrustedDocument> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/documents`, {
        method: 'POST',
        body: document,
      });
      return body.document as TrustedDocument;
    },

    /**
     * Where a document is and what it is called, or null when it is not in
     * the store or this person may not see it - which the store does not
     * tell apart, on purpose.
     */
    async findDocument(docId: string): Promise<TrustedDocument | null> {
      try {
        // No updates are wanted, only the record: ask for those after a
        // version far beyond any real one.
        const { body } = await request(
          `/documents/${id(docId)}/updates?since=${Number.MAX_SAFE_INTEGER}`,
        );
        return body.document as TrustedDocument;
      } catch (error) {
        if (error instanceof StoreClientError && error.reason === 'not-found') return null;
        throw error;
      }
    },

    async retitleDocument(docId: string, title: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}`, {
        method: 'PATCH',
        body: { title },
      });
      return body.document as TrustedDocument;
    },

    async moveDocument(docId: string, workspaceId: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}`, {
        method: 'PATCH',
        body: { workspaceId },
      });
      return body.document as TrustedDocument;
    },

    async deleteDocument(docId: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}`, { method: 'DELETE' });
      return body.document as TrustedDocument;
    },

    async restoreDocument(docId: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}/restore`, { method: 'POST' });
      return body.document as TrustedDocument;
    },

    /**
     * The document's live session: the relay room and the key that
     * encrypts it between browsers, with a token for the relay where it
     * asks for one. Given to people who may edit the document; a viewer is
     * refused (`forbidden`) and follows along through the store instead.
     */
    async documentSession(docId: string): Promise<TrustedDocumentSession> {
      const { body } = await request(`/documents/${id(docId)}/session`);
      return body.session as TrustedDocumentSession;
    },

    // --- Retention (store administrators) -----------------------------------

    /** Keeps a document from being purged, whatever its retention says,
     * until the hold is released. The reason is recorded with it. */
    async placeHold(docId: string, reason: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}/hold`, {
        method: 'PUT',
        body: { reason },
      });
      return body.document as TrustedDocument;
    },

    async releaseHold(docId: string): Promise<TrustedDocument> {
      const { body } = await request(`/documents/${id(docId)}/hold`, { method: 'DELETE' });
      return body.document as TrustedDocument;
    },

    /** Removes a deleted document for good, before its retention ends. */
    async purgeDocument(docId: string): Promise<void> {
      await request(`/documents/${id(docId)}/purge`, { method: 'POST' });
    },

    /**
     * The document's update log, for documentSync. Updates travel as they
     * are: this store is trusted with them.
     */
    documentLog(docId: string): DocumentLog {
      return logAt(`/documents/${id(docId)}`, 'document');
    },

    /**
     * Who is presenting a demo of this document, for anyone who may read
     * it. With `waitSeconds` the store holds the reply until the version
     * passes `since` or the wait runs out.
     */
    async presentation(
      docId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedPresentation> {
      const query = options.waitSeconds
        ? `?since=${options.since ?? 0}&wait=${options.waitSeconds}`
        : '';
      const { body } = await request(`/documents/${id(docId)}/presentation${query}`, {
        signal: options.signal,
      });
      return body.presentation as TrustedPresentation;
    },

    /** Presents, or moves to another beat. Editors only. */
    async present(
      docId: string,
      position: { demoId: string; beatKey: string; beatIndex: number },
    ): Promise<TrustedPresentation> {
      const { body } = await request(`/documents/${id(docId)}/presentation`, {
        method: 'PUT',
        body: position,
      });
      return body.presentation as TrustedPresentation;
    },

    /** Stops presenting. `keepalive` lets it be sent as the page closes. */
    async endPresentation(
      docId: string,
      options: { keepalive?: boolean } = {},
    ): Promise<TrustedPresentation> {
      const { body } = await request(`/documents/${id(docId)}/presentation`, {
        method: 'DELETE',
        keepalive: options.keepalive,
      });
      return body.presentation as TrustedPresentation;
    },

    /** The feedback on a document's demos, for anyone who may read it. */
    async feedback(docId: string, options: { since?: number } = {}): Promise<TrustedFeedback> {
      const query = options.since !== undefined ? `?since=${options.since}` : '';
      const { body } = await request(`/documents/${id(docId)}/feedback${query}`);
      return body.feedback as TrustedFeedback;
    },

    /** Leaves feedback. Anyone who may read the document may. */
    async leaveFeedback(
      docId: string,
      draft: { text: string; place: unknown },
    ): Promise<TrustedFeedback> {
      const { body } = await request(`/documents/${id(docId)}/feedback`, {
        method: 'POST',
        body: draft,
      });
      return body.feedback as TrustedFeedback;
    },

    /** Resolves or reopens an item, or records its requirement. Editors. */
    async updateFeedback(
      docId: string,
      itemId: string,
      change: { status: 'open' | 'resolved' } | { requirementId: string | null },
    ): Promise<TrustedFeedback> {
      const { body } = await request(`/documents/${id(docId)}/feedback/${id(itemId)}`, {
        method: 'PATCH',
        body: change,
      });
      return body.feedback as TrustedFeedback;
    },

    /** Removes an item: its author, or an editor. */
    async removeFeedback(docId: string, itemId: string): Promise<TrustedFeedback> {
      const { body } = await request(`/documents/${id(docId)}/feedback/${id(itemId)}`, {
        method: 'DELETE',
      });
      return body.feedback as TrustedFeedback;
    },

    /**
     * The comments on a document's requirement items, for anyone who may
     * read it. With `since` and `waitSeconds` the store holds the read until
     * there is a version after `since`, or the wait runs out.
     */
    async comments(
      docId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedComments> {
      const query = new URLSearchParams();
      if (options.since !== undefined) query.set('since', String(options.since));
      if (options.since !== undefined && options.waitSeconds) {
        query.set('wait', String(options.waitSeconds));
      }
      const suffix = query.size > 0 ? `?${query.toString()}` : '';
      const { body } = await request(`/documents/${id(docId)}/comments${suffix}`, {
        signal: options.signal,
      });
      return body.comments as TrustedComments;
    },

    /** Comments on an item, or replies to a thread. Anyone who may read
     * the document may. */
    async addComment(
      docId: string,
      draft:
        | { itemId: string; text: string; kind?: string; mentions?: string[] }
        | { parentId: string; text: string; mentions?: string[] },
    ): Promise<TrustedComments> {
      const { body } = await request(`/documents/${id(docId)}/comments`, {
        method: 'POST',
        body: draft,
      });
      return body.comments as TrustedComments;
    },

    /** Resolves or reopens a thread, or changes its kind: an editor, or
     * whoever started it. */
    async updateComment(
      docId: string,
      commentId: string,
      change: { status: 'open' | 'resolved' } | { kind: 'comment' | 'needs-resolution' },
    ): Promise<TrustedComments> {
      const { body } = await request(`/documents/${id(docId)}/comments/${id(commentId)}`, {
        method: 'PATCH',
        body: change,
      });
      return body.comments as TrustedComments;
    },

    /** Removes a comment; a thread goes with its replies. Editors. */
    async removeComment(docId: string, commentId: string): Promise<TrustedComments> {
      const { body } = await request(`/documents/${id(docId)}/comments/${id(commentId)}`, {
        method: 'DELETE',
      });
      return body.comments as TrustedComments;
    },

    /** Removes everything said about one item. Editors. */
    async removeItemComments(docId: string, itemId: string): Promise<TrustedComments> {
      const { body } = await request(
        `/documents/${id(docId)}/comments?itemId=${encodeURIComponent(itemId)}`,
        { method: 'DELETE' },
      );
      return body.comments as TrustedComments;
    },

    /** Points everything said about one item at its new id. Editors. */
    async moveItemComments(
      docId: string,
      fromItemId: string,
      toItemId: string,
    ): Promise<TrustedComments> {
      const { body } = await request(
        `/documents/${id(docId)}/comments?itemId=${encodeURIComponent(fromItemId)}`,
        { method: 'PUT', body: { itemId: toItemId } },
      );
      return body.comments as TrustedComments;
    },

    /** Who a comment on the document can mention: the people it is shared
     * with, as far as the store knows them. */
    async mentionablePeople(docId: string, signal?: AbortSignal): Promise<TrustedMentionable[]> {
      const { body } = await request(`/documents/${id(docId)}/people`, { signal });
      return body.people as TrustedMentionable[];
    },

    /** The comments that mention the caller, newest first. */
    async notifications(signal?: AbortSignal): Promise<TrustedNotifications> {
      const { body } = await request('/me/notifications', { signal });
      return body.notifications as TrustedNotifications;
    },

    /** Marks one of the caller's notifications read or unread. */
    async markNotification(notificationId: string, read: boolean): Promise<TrustedNotifications> {
      const { body } = await request(`/me/notifications/${id(notificationId)}`, {
        method: 'PATCH',
        body: { read },
      });
      return body.notifications as TrustedNotifications;
    },

    async markAllNotificationsRead(): Promise<TrustedNotifications> {
      const { body } = await request('/me/notifications', {
        method: 'PATCH',
        body: { read: true },
      });
      return body.notifications as TrustedNotifications;
    },

    /** Takes a notification off the caller's list; the comment stays. */
    async dismissNotification(notificationId: string): Promise<TrustedNotifications> {
      const { body } = await request(`/me/notifications/${id(notificationId)}`, {
        method: 'DELETE',
      });
      return body.notifications as TrustedNotifications;
    },

    async dismissAllNotifications(): Promise<TrustedNotifications> {
      const { body } = await request('/me/notifications', { method: 'DELETE' });
      return body.notifications as TrustedNotifications;
    },

    // --- The workspace's cadence -------------------------------------------

    /**
     * The workspace's cadence. With `waitSeconds`, the store holds the
     * request until its sequence is past `since` or the wait runs out, and
     * answers with the cadence as it then stands.
     */
    async cadence(
      workspaceId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedCadence> {
      const query =
        options.waitSeconds && options.since !== undefined
          ? `?since=${options.since}&wait=${options.waitSeconds}`
          : '';
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/cadence${query}`, {
        signal: options.signal,
      });
      return body.cadence as TrustedCadence;
    },

    /**
     * Starts the workspace's cadence from a document's, if it has none.
     * `seeded` says whether this call did; the cadence is how it now stands.
     */
    async seedCadence(
      workspaceId: string,
      seed: { increments: ProgramIncrement[]; milestones: Milestone[] },
    ): Promise<{ seeded: boolean; cadence: TrustedCadence }> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/cadence/seed`, {
        method: 'POST',
        body: { increments: seed.increments, milestones: seed.milestones.map(cadenceMilestone) },
      });
      return { seeded: body.seeded === true, cadence: body.cadence as TrustedCadence };
    },

    /** Writes a program increment whole, sprints and reservations included. */
    async putIncrement(workspaceId: string, increment: ProgramIncrement): Promise<TrustedCadence> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/cadence/increments/${id(increment.id)}`,
        { method: 'PUT', body: { increment } },
      );
      return body.cadence as TrustedCadence;
    },

    async deleteIncrement(workspaceId: string, incrementId: string): Promise<TrustedCadence> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/cadence/increments/${id(incrementId)}`,
        { method: 'DELETE' },
      );
      return body.cadence as TrustedCadence;
    },

    /** Writes a milestone whole. */
    async putMilestone(
      workspaceId: string,
      milestone: Milestone | CadenceMilestone,
    ): Promise<TrustedCadence> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/cadence/milestones/${id(milestone.id)}`,
        { method: 'PUT', body: { milestone: cadenceMilestone(milestone) } },
      );
      return body.cadence as TrustedCadence;
    },

    async deleteMilestone(workspaceId: string, milestoneId: string): Promise<TrustedCadence> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/cadence/milestones/${id(milestoneId)}`,
        { method: 'DELETE' },
      );
      return body.cadence as TrustedCadence;
    },

    /**
     * The workspace's official work items, their types and the links
     * between them (docs/workspace-plan.md). With `since`, only the items
     * changed after that sequence and the numbers removed after it; with
     * `waitSeconds` as well, the store holds the request for a change.
     */
    async workItems(
      workspaceId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedWorkItems> {
      const query =
        options.since === undefined
          ? ''
          : `?since=${options.since}${options.waitSeconds ? `&wait=${options.waitSeconds}` : ''}`;
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/items${query}`, {
        signal: options.signal,
      });
      return body.workItems as TrustedWorkItems;
    },

    /** Chooses the KEY of the workspace's ids. Owners only. */
    async setItemKey(workspaceId: string, key: string): Promise<string> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/key`, {
        method: 'PUT',
        body: { key },
      });
      return body.key as string;
    },

    /** Makes a document's items official. Sending the same items again
     * mints nothing: each keeps the number it was given. */
    async promoteItems(
      workspaceId: string,
      promotion: PromotionPayload,
    ): Promise<{ numbers: Record<string, number>; minted: number; seq: number; key: string }> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/promotions`, {
        method: 'POST',
        body: { promotion },
      });
      return {
        numbers: body.numbers as Record<string, number>,
        minted: body.minted as number,
        seq: body.seq as number,
        key: body.key as string,
      };
    },

    /** Makes an item in the workspace, with no document behind it. */
    async createWorkItem(
      workspaceId: string,
      item: Partial<OfficialFields> & { typeId: string; title: string },
    ): Promise<OfficialItem> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/items`, {
        method: 'POST',
        body: { item },
      });
      return body.item as OfficialItem;
    },

    /** Adds an item type to the workspace. */
    async createWorkItemType(
      workspaceId: string,
      type: { name: string; color: string; isEpic: boolean },
    ): Promise<OfficialType> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/types`, {
        method: 'POST',
        body: { type },
      });
      return body.type as OfficialType;
    },

    // What people said about official items. The same shapes as a
    // document's comments, with the item named by number.

    async workItemComments(
      workspaceId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedComments> {
      const query = new URLSearchParams();
      if (options.since !== undefined) query.set('since', String(options.since));
      if (options.since !== undefined && options.waitSeconds) {
        query.set('wait', String(options.waitSeconds));
      }
      const suffix = query.size > 0 ? `?${query.toString()}` : '';
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/comments${suffix}`, {
        signal: options.signal,
      });
      return body.comments as TrustedComments;
    },

    async addWorkItemComment(
      workspaceId: string,
      draft:
        | { number: number; text: string; kind?: string; mentions?: string[] }
        | { parentId: string; text: string; mentions?: string[] },
    ): Promise<TrustedComments> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/comments`, {
        method: 'POST',
        body: draft,
      });
      return body.comments as TrustedComments;
    },

    async updateWorkItemComment(
      workspaceId: string,
      commentId: string,
      change: { status: 'open' | 'resolved' } | { kind: 'comment' | 'needs-resolution' },
    ): Promise<TrustedComments> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/comments/${id(commentId)}`,
        { method: 'PATCH', body: change },
      );
      return body.comments as TrustedComments;
    },

    async removeWorkItemComment(workspaceId: string, commentId: string): Promise<TrustedComments> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/plan/comments/${id(commentId)}`,
        { method: 'DELETE' },
      );
      return body.comments as TrustedComments;
    },

    /** Moves what a document's comments say about items it has promoted
     * to the workspace. Resolves to how many moved. */
    async adoptItemComments(
      workspaceId: string,
      docId: string,
      moves: Array<{ itemId: string; number: number }>,
    ): Promise<number> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/comments/adoptions`, {
        method: 'POST',
        body: { docId, moves },
      });
      return body.adopted as number;
    },

    async mentionablePlanPeople(
      workspaceId: string,
      signal?: AbortSignal,
    ): Promise<TrustedMentionable[]> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/people`, { signal });
      return body.people as TrustedMentionable[];
    },

    /** Renames or recolors an item type of the workspace. */
    async putWorkItemType(
      workspaceId: string,
      type: { id: string; name: string; color: string; isEpic: boolean },
    ): Promise<OfficialType> {
      const { id: typeId, ...rest } = type;
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/types/${id(typeId)}`, {
        method: 'PUT',
        body: { type: rest },
      });
      return body.type as OfficialType;
    },

    /** Removes an item type nothing uses. */
    async deleteWorkItemType(workspaceId: string, typeId: string): Promise<void> {
      await request(`/workspaces/${id(workspaceId)}/plan/types/${id(typeId)}`, {
        method: 'DELETE',
      });
    },

    /** Sets fields of an item; `null` clears one. */
    async patchWorkItem(
      workspaceId: string,
      number: number,
      changes: Record<string, unknown>,
    ): Promise<OfficialItem> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/items/${number}`, {
        method: 'PATCH',
        body: { changes },
      });
      return body.item as OfficialItem;
    },

    /** Every change to an item, oldest first. */
    async workItemHistory(workspaceId: string, number: number): Promise<WorkItemChange[]> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/plan/items/${number}/history`);
      return body.history as WorkItemChange[];
    },

    async putWorkItemLink(workspaceId: string, link: OfficialLink): Promise<void> {
      await request(
        `/workspaces/${id(workspaceId)}/plan/links/${link.relationship}/${link.from}/${link.to}`,
        { method: 'PUT' },
      );
    },

    async deleteWorkItemLink(workspaceId: string, link: OfficialLink): Promise<void> {
      await request(
        `/workspaces/${id(workspaceId)}/plan/links/${link.relationship}/${link.from}/${link.to}`,
        { method: 'DELETE' },
      );
    },

    /**
     * The update log of a workspace's team: the members, their time off and
     * the working-day settings every document in the workspace shares. Read
     * and written like a document's log, by the same roles.
     */
    workspaceTeamLog(workspaceId: string): DocumentLog {
      return logAt(`/workspaces/${id(workspaceId)}/team`, 'team');
    },
  };

  /** A log of updates at `path`, whose replies describe it under `key`. */
  function logAt(path: string, key: 'document' | 'team'): DocumentLog {
    type Blob = { kind: string; bytes: string };
    type Described = { version: number };
    return {
      async all() {
        const { body, version } = await request(path);
        return {
          version: version ?? (body[key] as Described).version,
          blobs: ((body.blobs as Blob[]) ?? []).map((blob) => ({
            kind: blob.kind,
            bytes: fromBase64(blob.bytes),
          })),
        };
      },
      async since(after, sinceOptions) {
        const wait = sinceOptions?.waitSeconds ? `&wait=${sinceOptions.waitSeconds}` : '';
        const { body, version } = await request(`${path}/updates?since=${after}${wait}`);
        return {
          version: version ?? (body[key] as Described).version,
          updates: ((body.blobs as Blob[]) ?? []).map((blob) => fromBase64(blob.bytes)),
        };
      },
      async append(update, expectedVersion, appendOptions) {
        const { body, version } = await request(`${path}/updates`, {
          method: 'POST',
          body: { kind: 'update', bytes: toBase64(update), expectedVersion },
          keepalive: appendOptions?.keepalive,
        });
        return version ?? (body[key] as Described).version;
      },
      async compact(state, expectedVersion) {
        const { body, version } = await request(`${path}/compact`, {
          method: 'POST',
          body: { kind: 'snapshot', bytes: toBase64(state), expectedVersion },
        });
        return version ?? (body[key] as Described).version;
      },
    };
  }
}

export type TrustedStoreClient = ReturnType<typeof createTrustedStoreClient>;
