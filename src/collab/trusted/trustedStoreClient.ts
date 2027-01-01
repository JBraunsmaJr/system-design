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
import { heldReadsOf } from './heldReads';
import type { MergeRequestAnswer } from '../../domain/requirements/mergeRequests.ts';
import type { ScrumPosition } from '../../domain/timeline/scrumLive.ts';
import type { WorkHistoryApi } from './workHistory.ts';
import { StoreClientError, type StoreClientErrorReason } from '../access/storeErrors.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import type { ScanFindingsLog } from '../stores/yjsSecurityStore.ts';

export type WorkspaceRole = 'viewer' | 'editor' | 'owner';

/** How a role was arrived at. */
export type RoleSource = { kind: 'member' } | { kind: 'group'; group: string } | { kind: 'admin' };

export interface TrustedWorkspace {
  workspaceId: string;
  name: string;
  createdAt: string;
  archivedAt: string | null;
  /** What its demos are marked with unless one says otherwise; null for
   * none. Absent from a store that does not keep one. */
  classification?: string | null;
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

/** A document's planning poker session, as the signed-in person may see
 * it. Unchecked beyond its version: see parsePoker. */
/** Whose planning poker session: one document's, or the workspace's own. */
export type PokerPlace = { docId: string } | { workspaceId: string };

export interface TrustedPoker {
  /** Goes up with every write; 0 before there has been a session. */
  version: number;
  live: boolean;
  [field: string]: unknown;
}

export type TrustedPokerAction =
  | { action: 'join' | 'leave' | 'reveal' | 'revote' }
  | { action: 'estimate'; itemId: string; scopeId?: string | null }
  | { action: 'vote'; value: number | '?' | null; round?: number }
  | { action: 'decide'; value: number };

/** Who is presenting something, and where they are in it. */
export interface TrustedLive {
  /** Goes up with every write; 0 before anyone has presented. */
  version: number;
  live: boolean;
  /** Unchecked: see parseLivePosition and parseScrumPosition. */
  position: unknown;
  presenter: { userId: string; name: string | null } | null;
  /** Whether the signed-in person is the presenter. */
  mine: boolean;
  updatedAt: string | null;
}

/** One of a document's demos being presented. */
export interface TrustedPresentation extends TrustedLive {
  docId: string;
}

/** A workspace's scrum being presented. */
export interface TrustedScrum extends TrustedLive {
  workspaceId: string;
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
/** Whose comments: a document's, by its id, or the ones a workspace keeps
 * about its own tickets and epics. */
export type CommentsOf = string | { workspaceId: string };

export interface TrustedComments {
  docId?: string;
  workspaceId?: string;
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
 * parseNotifications. */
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

/** How a workspace's items are numbered: ids are `prefix-number`. */
export type AutomationAction = 'links' | 'status';

/** A pipeline's identity in one workspace. Its token is never part of it. */
export interface ServiceAccount {
  id: string;
  name: string;
  actions: AutomationAction[];
  createdAt: string;
  createdBy: { id: string; name: string | null };
  revokedAt: string | null;
}

export interface WorkspaceAutomationState {
  workspaceId: string;
  accounts: ServiceAccount[];
  /** The ids of the statuses a service account may set. */
  statuses: string[];
}

/** A workspace's connection to the store's GitLab. */
export interface WorkspaceGitlab {
  /** The GitLab this store may ask. Null when it was set up with none. */
  url: string | null;
  /** The workspace has a token. */
  connected: boolean;
  /** About the token, for the workspace's owners. Never the token. */
  token: {
    setAt: string;
    setBy: string | null;
    /** YYYY-MM-DD. Null when it has no end, or GitLab did not say. */
    expiresAt: string | null;
    /** GitLab said it can change things, which is more than it needs. */
    canWrite: boolean;
  } | null;
  /** How it is set up, for its owners. Absent from a store that predates it. */
  settings?: GitlabSettings | null;
}

/** How far a ticket's merge requests have come: the one furthest behind. */
export type GitlabStage = 'draft' | 'review' | 'merged';

export interface GitlabSettings {
  /** Merge requests are linked to the tickets their titles begin with. */
  linkByTitle: boolean;
  /** Tickets are moved as their merge requests are. */
  moveStatus: boolean;
  /** The status each stage moves a ticket to, by id. Empty for none. */
  statuses: Record<GitlabStage, string>;
  /** The statuses there are to choose from. */
  workflow: { id: string; label: string }[];
  /** Null until the token GitLab signs its calls with is saved. */
  webhook: { setAt: string; setBy: string | null; calledAt: string | null } | null;
}

export interface GitlabSettingsReply extends GitlabReply {
  problem: string | null;
  /** How many links were added and tickets moved by turning it on. */
  linked?: number;
  moved?: number;
  /** With `preview`: what it would move. */
  moves?: { itemId: string; from: string | null; to: string; mergeRequest: string }[];
}

export interface GitlabReply {
  gitlab: WorkspaceGitlab;
  /** What GitLab answered when the token was tried. */
  check?: { ok: boolean; message: string };
}

export interface MergeRequestsReply {
  /** Why none could be asked about, in words. */
  problem?: string | null;
  /** Null: nothing has changed since the version asked about. */
  mergeRequests: MergeRequestAnswer[] | null;
  /** Absent from a store that answers only what it was asked, and keeps
   * nothing: there is nothing to follow then. */
  version?: number;
  /** The links that are there for the merge request's title. */
  linked?: { itemId: string; url: string }[];
  /** Null when GitLab is not set up to call the store. */
  webhook?: { calledAt: string | null } | null;
}

export interface MergeRequestsCheck {
  /** Past what the store knows from a moment ago. */
  fresh?: boolean;
  /** Or from longer ago than this. Without either, the store decides. */
  maxAgeSeconds?: number;
  /** Look for ones nobody linked, by their titles. */
  search?: boolean;
}

/** One entry of a workspace's history, as the store answers it. */
export interface TrustedWorkHistory {
  workspaceId: string;
  version: number;
  items: unknown[] | null;
}

export interface WorkIds {
  prefix: string;
  next: number;
  /** Another workspace has the prefix too, from before the store kept them
   * apart. */
  shared?: boolean;
}

/** Whose images: a document's, or those of its workspace's tickets. */
export type ImagesOf = string | { workspaceId: string };

const imagesAt = (of: ImagesOf) =>
  typeof of === 'string'
    ? `/documents/${encodeURIComponent(of)}/images`
    : `/workspaces/${encodeURIComponent(of.workspaceId)}/work/images`;

const filesAt = (of: ImagesOf) => imagesAt(of).replace(/images$/, 'files');

const commentsAt = (of: CommentsOf) =>
  typeof of === 'string'
    ? `/documents/${encodeURIComponent(of)}/comments`
    : `/workspaces/${encodeURIComponent(of.workspaceId)}/work/comments`;

interface RequestOptions {
  method?: string;
  body?: unknown;
  keepalive?: boolean;
  signal?: AbortSignal;
}

export function createTrustedStoreClient(options: TrustedStoreClientOptions) {
  const call =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) =>
      fetch(input, { ...init, credentials: 'include' }));
  const base = `${options.baseUrl.replace(/\/+$/, '')}/v2`;
  const heldReads = heldReadsOf(base);
  const id = encodeURIComponent;
  const pokerPath = (place: PokerPlace) =>
    'docId' in place
      ? `/documents/${id(place.docId)}/poker`
      : `/workspaces/${id(place.workspaceId)}/poker`;

  async function reach(path: string, init: RequestInit): Promise<Response> {
    try {
      return await call(`${base}${path}`, init);
    } catch (error) {
      // The store being unreachable is ordinary - the editor works without
      // it - so it is its own reason rather than an error to surface raw.
      throw new StoreClientError(`The store could not be reached: ${String(error)}`, 'offline');
    }
  }

  async function request(
    path: string,
    init: RequestOptions = {},
  ): Promise<{ body: Record<string, unknown>; version: number | null }> {
    // Only so many are held at once, or they leave no connection for a save.
    return /[?&]wait=/.test(path)
      ? heldReads.run(
          (held) => send(held ? path : path.replace(/([?&])wait=[^&]*&?/, '$1'), init),
          init.signal,
        )
      : send(path, init);
  }

  async function send(
    path: string,
    init: RequestOptions,
  ): Promise<{ body: Record<string, unknown>; version: number | null }> {
    return answer(
      await reach(path, {
        method: init.method ?? 'GET',
        keepalive: init.keepalive,
        signal: init.signal,
        headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      }),
    );
  }

  /** What a JSON reply says, or the StoreClientError it amounts to. */
  async function answer(
    response: Response,
  ): Promise<{ body: Record<string, unknown>; version: number | null }> {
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
    // --- Images (docs/store-images.md) ----------------------------------------

    /** Adds an image, under the SHA-256 of its bytes. */
    async putImage(of: ImagesOf, hash: string, image: Blob): Promise<void> {
      await answer(
        await reach(`${imagesAt(of)}/${id(hash)}`, {
          method: 'PUT',
          headers: { 'content-type': image.type },
          body: image,
        }),
      );
    },

    async getImage(of: ImagesOf, hash: string): Promise<Blob> {
      const response = await reach(`${imagesAt(of)}/${id(hash)}`, {});
      if (!response.ok) await answer(response);
      try {
        return await response.blob();
      } catch (error) {
        throw new StoreClientError(`The image did not arrive: ${String(error)}`, 'offline');
      }
    },

    /** Adds a file of any kind, under the SHA-256 of its bytes. */
    async putFile(of: ImagesOf, hash: string, file: Blob): Promise<void> {
      await answer(
        await reach(`${filesAt(of)}/${id(hash)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        }),
      );
    },

    /** The file. Its type is what the store found it to be: an image, a video
     * or only bytes. */
    async getFile(of: ImagesOf, hash: string): Promise<Blob> {
      const response = await reach(`${filesAt(of)}/${id(hash)}`, {});
      if (!response.ok) await answer(response);
      try {
        return await response.blob();
      } catch (error) {
        throw new StoreClientError(`The file did not arrive: ${String(error)}`, 'offline');
      }
    },

    /** Copies one of either kind that the caller may read to where they may write, without it
     * passing through the browser. */
    async copyImage(of: ImagesOf, from: ImagesOf, hash: string): Promise<void> {
      await request(imagesAt(of), {
        method: 'POST',
        body: { from: typeof from === 'string' ? { docId: from } : from, hash },
      });
    },

    /** Where the store's API is: what a pipeline calls (see WorkspaceAutomation). */
    apiBase: base,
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

    /** `prefix` is what its ticket ids start with: no other workspace's. */
    async createWorkspace(name: string, prefix?: string): Promise<TrustedWorkspace> {
      const { body } = await request('/workspaces', {
        method: 'POST',
        body: { name, ...(prefix ? { prefix } : {}) },
      });
      return body.workspace as TrustedWorkspace;
    },

    async renameWorkspace(workspaceId: string, name: string): Promise<TrustedWorkspace> {
      const { body } = await request(`/workspaces/${id(workspaceId)}`, {
        method: 'PATCH',
        body: { name },
      });
      return body.workspace as TrustedWorkspace;
    },

    async getWorkspace(workspaceId: string): Promise<TrustedWorkspace> {
      const { body } = await request(`/workspaces/${id(workspaceId)}`);
      return body.workspace as TrustedWorkspace;
    },

    async setWorkspaceClassification(
      workspaceId: string,
      classification: string | null,
    ): Promise<TrustedWorkspace> {
      const { body } = await request(`/workspaces/${id(workspaceId)}`, {
        method: 'PATCH',
        body: { classification },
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

    /** Who is presenting a workspace's scrum, for anyone who may read the
     * workspace. Held as `presentation` is. */
    async scrum(
      workspaceId: string,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedScrum> {
      const query = options.waitSeconds
        ? `?since=${options.since ?? 0}&wait=${options.waitSeconds}`
        : '';
      const { body } = await request(`/workspaces/${id(workspaceId)}/scrum${query}`, {
        signal: options.signal,
      });
      return body.scrum as TrustedScrum;
    },

    /** Presents it, or moves. Editors only. */
    async presentScrum(workspaceId: string, position: ScrumPosition): Promise<TrustedScrum> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/scrum`, {
        method: 'PUT',
        body: position,
      });
      return body.scrum as TrustedScrum;
    },

    /** Stops presenting it. `keepalive` lets it be sent as the page closes. */
    async endScrum(
      workspaceId: string,
      options: { keepalive?: boolean } = {},
    ): Promise<TrustedScrum> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/scrum`, {
        method: 'DELETE',
        keepalive: options.keepalive,
      });
      return body.scrum as TrustedScrum;
    },

    /**
     * A planning poker session, for anyone who may read what it is for:
     * who is in it, which item is on the table, and who has voted - but
     * nobody else's vote until the round is revealed. With `waitSeconds`
     * the store holds the reply until the version passes `since`.
     */
    async poker(
      place: PokerPlace,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedPoker> {
      const query = options.waitSeconds
        ? `?since=${options.since ?? 0}&wait=${options.waitSeconds}`
        : '';
      const { body } = await request(`${pokerPath(place)}${query}`, {
        signal: options.signal,
      });
      return body.poker as TrustedPoker;
    },

    /** Joins, votes, reveals and so on. Editors only. `keepalive` lets a
     * "leave" be sent as the page closes. */
    async pokerAct(
      place: PokerPlace,
      action: TrustedPokerAction,
      options: { keepalive?: boolean } = {},
    ): Promise<TrustedPoker> {
      const { body } = await request(pokerPath(place), {
        method: 'PUT',
        body: action,
        keepalive: options.keepalive,
      });
      return body.poker as TrustedPoker;
    },

    /** Ends the session for everyone. Editors only. */
    async endPoker(place: PokerPlace): Promise<TrustedPoker> {
      const { body } = await request(pokerPath(place), { method: 'DELETE' });
      return body.poker as TrustedPoker;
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
      docId: CommentsOf,
      options: { since?: number; waitSeconds?: number; signal?: AbortSignal } = {},
    ): Promise<TrustedComments> {
      const query = new URLSearchParams();
      if (options.since !== undefined) query.set('since', String(options.since));
      if (options.since !== undefined && options.waitSeconds) {
        query.set('wait', String(options.waitSeconds));
      }
      const suffix = query.size > 0 ? `?${query.toString()}` : '';
      const { body } = await request(`${commentsAt(docId)}${suffix}`, {
        signal: options.signal,
      });
      return body.comments as TrustedComments;
    },

    /** Comments on an item, or replies to a thread. Anyone who may read
     * the document may. */
    async addComment(
      docId: CommentsOf,
      draft:
        | { itemId: string; text: string; kind?: string; mentions?: string[]; docId?: string }
        | { parentId: string; text: string; mentions?: string[]; docId?: string },
    ): Promise<TrustedComments> {
      const { body } = await request(`${commentsAt(docId)}`, {
        method: 'POST',
        body: draft,
      });
      return body.comments as TrustedComments;
    },

    /** Resolves or reopens a thread, or changes its kind: an editor, or
     * whoever started it. */
    async updateComment(
      docId: CommentsOf,
      commentId: string,
      change: { status: 'open' | 'resolved' } | { kind: 'comment' | 'needs-resolution' },
    ): Promise<TrustedComments> {
      const { body } = await request(`${commentsAt(docId)}/${id(commentId)}`, {
        method: 'PATCH',
        body: change,
      });
      return body.comments as TrustedComments;
    },

    /** Removes a comment; a thread goes with its replies. Editors. */
    async removeComment(docId: CommentsOf, commentId: string): Promise<TrustedComments> {
      const { body } = await request(`${commentsAt(docId)}/${id(commentId)}`, {
        method: 'DELETE',
      });
      return body.comments as TrustedComments;
    },

    /** Removes everything said about one item. Editors. */
    async removeItemComments(docId: CommentsOf, itemId: string): Promise<TrustedComments> {
      const { body } = await request(`${commentsAt(docId)}?itemId=${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      });
      return body.comments as TrustedComments;
    },

    /** Points everything said about one item at its new id. Editors. */
    async moveItemComments(
      docId: CommentsOf,
      fromItemId: string,
      toItemId: string,
    ): Promise<TrustedComments> {
      const { body } = await request(
        `${commentsAt(docId)}?itemId=${encodeURIComponent(fromItemId)}`,
        { method: 'PUT', body: { itemId: toItemId } },
      );
      return body.comments as TrustedComments;
    },

    /**
     * Moves what was said in a document about items now promoted to its
     * workspace into the workspace's comments, under the items' new ids.
     * Editors of both.
     */
    async moveCommentsToWorkspace(
      workspaceId: string,
      docId: string,
      moves: { from: string; to: string }[],
    ): Promise<{ moved: number; comments: TrustedComments }> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/work/comment-moves`, {
        method: 'POST',
        body: { docId, moves },
      });
      return { moved: body.moved as number, comments: body.comments as TrustedComments };
    },

    /** Who a comment there can mention: the people the document, or the
     * workspace, is shared with, as far as the store knows them. */
    async mentionablePeople(of: CommentsOf, signal?: AbortSignal): Promise<TrustedMentionable[]> {
      const at =
        typeof of === 'string'
          ? `/documents/${id(of)}/people`
          : `/workspaces/${id(of.workspaceId)}/work/people`;
      const { body } = await request(at, { signal });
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

    /**
     * The update log of a workspace's team: the members, their time off and
     * the working-day settings every document in the workspace shares. Read
     * and written like a document's log, by the same roles.
     */
    /** The update log of a workspace's own demos (workspaceDemos.ts). */
    workspaceDemosLog(workspaceId: string): DocumentLog {
      return logAt(`/workspaces/${id(workspaceId)}/demos`, 'demos');
    },

    /** The update log of a workspace's security record (workspaceSecurity.ts). */
    workspaceSecurityLog(workspaceId: string): DocumentLog {
      return logAt(`/workspaces/${id(workspaceId)}/security`, 'security');
    },

    /** What each of a workspace's scans found, packed (yjsSecurityStore.ts). */
    workspaceScanFindings(workspaceId: string): ScanFindingsLog {
      const at = (scanId: string) => `/workspaces/${id(workspaceId)}/security/scans/${id(scanId)}`;
      return {
        async read(scanId) {
          const { body } = await request(at(scanId));
          return fromBase64(body.bytes as string);
        },
        async write(scanId, bytes) {
          await request(at(scanId), { method: 'PUT', body: { bytes: toBase64(bytes) } });
        },
      };
    },

    workspaceTeamLog(workspaceId: string): DocumentLog {
      return logAt(`/workspaces/${id(workspaceId)}/team`, 'team');
    },

    /**
     * The update log of a workspace's work: the tickets and epics that
     * belong to the workspace and not to one document, and its schedule.
     */
    workspaceWorkLog(workspaceId: string): DocumentLog {
      return logAt(`/workspaces/${id(workspaceId)}/work`, 'work');
    },

    /** What the workspace's ids start with, and the next number. */
    /**
     * What happened to a workspace's items, as the store recorded it
     * (workHistory.ts follows it). A store that keeps no record answers 404.
     */
    workspaceWorkHistory(workspaceId: string): WorkHistoryApi {
      const at = `/workspaces/${id(workspaceId)}/work/history`;
      return {
        async read(options = {}) {
          const query = new URLSearchParams();
          if (options.since !== undefined) query.set('since', String(options.since));
          if (options.since !== undefined && options.waitSeconds) {
            query.set('wait', String(options.waitSeconds));
          }
          const suffix = query.size > 0 ? `?${query.toString()}` : '';
          const { body } = await request(`${at}${suffix}`, { signal: options.signal });
          return body.history as TrustedWorkHistory;
        },
        async setReason(entryId, reason) {
          const { body } = await request(`${at}/${id(entryId)}`, {
            method: 'PATCH',
            body: { reason },
          });
          return body.history as TrustedWorkHistory;
        },
      };
    },

    /** A workspace's service accounts. Its owners' to see; anyone else is refused. */
    async workspaceAutomation(workspaceId: string): Promise<WorkspaceAutomationState> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/automation`);
      return body.automation as WorkspaceAutomationState;
    },

    /** Makes a service account. Its token is in this answer and never again. */
    async createServiceAccount(
      workspaceId: string,
      name: string,
      actions: AutomationAction[],
    ): Promise<{ automation: WorkspaceAutomationState; account: ServiceAccount; token: string }> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/automation/accounts`, {
        method: 'POST',
        body: { name, actions },
      });
      return {
        automation: body.automation as WorkspaceAutomationState,
        account: body.account as ServiceAccount,
        token: body.token as string,
      };
    },

    async updateServiceAccount(
      workspaceId: string,
      accountId: string,
      patch: { name?: string; actions?: AutomationAction[] },
    ): Promise<WorkspaceAutomationState> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/automation/accounts/${id(accountId)}`,
        { method: 'PATCH', body: patch },
      );
      return body.automation as WorkspaceAutomationState;
    },

    /** Ends a service account's token at once. It cannot be brought back. */
    async revokeServiceAccount(
      workspaceId: string,
      accountId: string,
    ): Promise<WorkspaceAutomationState> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/automation/accounts/${id(accountId)}`,
        { method: 'DELETE' },
      );
      return body.automation as WorkspaceAutomationState;
    },

    /** The statuses a service account may set. */
    async setAutomationStatuses(
      workspaceId: string,
      statuses: string[],
    ): Promise<WorkspaceAutomationState> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/automation/statuses`, {
        method: 'PUT',
        body: { statuses },
      });
      return body.automation as WorkspaceAutomationState;
    },

    /** Whether the workspace is connected to GitLab, and for its owners, how. */
    async gitlab(workspaceId: string): Promise<WorkspaceGitlab> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab`);
      return body.gitlab as WorkspaceGitlab;
    },

    /** Saves the token the workspace asks GitLab with, once GitLab takes it. */
    async setGitlabToken(workspaceId: string, token: string): Promise<GitlabReply> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab/token`, {
        method: 'PUT',
        body: { token },
      });
      return body as unknown as GitlabReply;
    },

    async removeGitlabToken(workspaceId: string): Promise<GitlabReply> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab/token`, {
        method: 'DELETE',
      });
      return body as unknown as GitlabReply;
    },

    /** Tries the saved token. */
    async testGitlabToken(workspaceId: string): Promise<GitlabReply> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab/test`, {
        method: 'POST',
      });
      return body as unknown as GitlabReply;
    },

    /** Changes how GitLab changes tickets. With `preview`, only says what
     * would move. */
    async setGitlabSettings(
      workspaceId: string,
      settings: Partial<Pick<GitlabSettings, 'linkByTitle' | 'moveStatus' | 'statuses'>>,
      preview = false,
    ): Promise<GitlabSettingsReply> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab/settings`, {
        method: 'PUT',
        body: { ...settings, ...(preview ? { preview } : {}) },
      });
      return body as unknown as GitlabSettingsReply;
    },

    /** Saves the token GitLab signs its calls with; null removes it. */
    async setGitlabWebhook(workspaceId: string, token: string | null): Promise<GitlabReply> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/gitlab/webhook`,
        token === null ? { method: 'DELETE' } : { method: 'PUT', body: { token } },
      );
      return body as unknown as GitlabReply;
    },

    /** What GitLab last said about the workspace's merge requests, without
     * asking it. */
    async followMergeRequests(workspaceId: string, since?: number): Promise<MergeRequestsReply> {
      const { body } = await request(
        `/workspaces/${id(workspaceId)}/gitlab/merge-requests${since === undefined ? '' : `?since=${since}`}`,
      );
      return body as unknown as MergeRequestsReply;
    },

    /** Asks GitLab about the merge requests on these tickets, where what the
     * store knows is too old. */
    async mergeRequests(
      workspaceId: string,
      itemIds: readonly string[],
      check: MergeRequestsCheck = {},
    ): Promise<MergeRequestsReply> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/gitlab/merge-requests`, {
        method: 'POST',
        body: { itemIds, ...check },
      });
      return body as unknown as MergeRequestsReply;
    },

    async workIds(workspaceId: string): Promise<WorkIds> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/work/ids`);
      return body.ids as WorkIds;
    },

    /** Sets what the workspace's new ids start with. An owner's to do. */
    async setWorkIdPrefix(workspaceId: string, prefix: string): Promise<WorkIds> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/work/ids`, {
        method: 'PUT',
        body: { prefix },
      });
      return body.ids as WorkIds;
    },

    /**
     * Takes the next `count` ids for items about to be created in the
     * workspace. The store hands them out so that no two browsers ever give
     * two items the same one.
     */
    async takeWorkIds(workspaceId: string, count = 1): Promise<string[]> {
      const { body } = await request(`/workspaces/${id(workspaceId)}/work/ids`, {
        method: 'POST',
        body: { count },
      });
      return body.taken as string[];
    },
  };

  /** A log of updates at `path`, whose replies describe it under `key`. */
  function logAt(
    path: string,
    key: 'document' | 'team' | 'work' | 'demos' | 'security',
  ): DocumentLog {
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
