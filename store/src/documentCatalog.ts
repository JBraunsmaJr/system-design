/**
 * Which workspace each document is in, and what it is called.
 *
 * The document service (documentService.ts) holds a document's content: an
 * append-only log of updates, its version, deletion and retention. It knows
 * nothing about workspaces or titles, and its blobs are opaque to it.
 *
 * The catalog is the other half: for each document, the workspace it
 * belongs to - which is what decides who may touch it - and its title, in
 * plain text so a workspace's documents can be listed without opening them.
 * A document that is not in the catalog is not reachable through the
 * workspace API at all.
 *
 * The in-memory catalog below and the PostgreSQL one in
 * postgresDocumentCatalog.ts have the same contract;
 * scripts/verify-workspaces-contract.ts runs one suite against both.
 */
import { randomBytes } from 'crypto';

export interface CatalogEntry {
  docId: string;
  workspaceId: string;
  title: string;
  /** Null once the creator's account is gone. */
  createdBy: string | null;
  createdAt: string;
}

export type CatalogErrorReason = 'not-found' | 'conflict' | 'invalid';

export class CatalogError extends Error {
  reason: CatalogErrorReason;
  constructor(message: string, reason: CatalogErrorReason) {
    super(message);
    this.name = 'CatalogError';
    this.reason = reason;
  }
}

export const MAX_TITLE_LENGTH = 200;
export const UNTITLED = 'Untitled';

/** A title as stored: trimmed, inner whitespace collapsed, never empty. */
export function normalizeTitle(title: unknown): string {
  if (title === undefined || title === null) return UNTITLED;
  if (typeof title !== 'string') {
    throw new CatalogError('A title must be text.', 'invalid');
  }
  const normalized = title.trim().replace(/\s+/g, ' ');
  if (normalized.length > MAX_TITLE_LENGTH) {
    throw new CatalogError(`A title can be at most ${MAX_TITLE_LENGTH} characters.`, 'invalid');
  }
  return normalized === '' ? UNTITLED : normalized;
}

/**
 * Document ids are chosen by the editor (it has one before a document is
 * ever saved to a store), so they are checked here: short, and from a set of
 * characters that is safe in a URL path and a log line.
 */
const DOC_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * The id the editor gives a browser's first, unsaved document - the same in
 * every browser. A workspace document under it would be taken by every
 * browser for its own first document, so it is never accepted.
 */
export const RESERVED_DOC_IDS: readonly string[] = ['local'];

/**
 * Where a workspace's team is kept in the document service: a log like a
 * document's, under an id no document may have (v2/teamRoutes.ts). It has no
 * catalog entry, which is what keeps it out of every list of documents.
 */
export const WORKSPACE_TEAM_LOG_PREFIX = 'workspace-team:';

export function workspaceTeamLogId(workspaceId: string): string {
  return `${WORKSPACE_TEAM_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where a workspace's own work is kept - the tickets and epics that belong
 * to the workspace and not to one document, and its schedule - and beside
 * it, the numbers its items are given (v2/workRoutes.ts). Logs like the
 * team's, under ids no document may have.
 */
export const WORKSPACE_WORK_LOG_PREFIX = 'workspace-work:';
export const WORKSPACE_WORK_IDS_LOG_PREFIX = 'workspace-work-ids:';

export function workspaceWorkLogId(workspaceId: string): string {
  return `${WORKSPACE_WORK_LOG_PREFIX}${workspaceId}`;
}

export function workspaceWorkIdsLogId(workspaceId: string): string {
  return `${WORKSPACE_WORK_IDS_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where a workspace's own demos are kept (v2/demoRoutes.ts): a log like the
 * team's.
 */
export const WORKSPACE_DEMOS_LOG_PREFIX = 'workspace-demos:';

export function workspaceDemosLogId(workspaceId: string): string {
  return `${WORKSPACE_DEMOS_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where a workspace's security record is kept (v2/securityRoutes.ts): a log
 * like the team's.
 */
export const WORKSPACE_SECURITY_LOG_PREFIX = 'workspace-security:';

export function workspaceSecurityLogId(workspaceId: string): string {
  return `${WORKSPACE_SECURITY_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where what one scan found is kept: a log for each scan, written once. All
 * of a workspace's scans together would outgrow what a log compacts to.
 */
export const WORKSPACE_SECURITY_SCAN_LOG_PREFIX = 'workspace-security-scan:';

export function workspaceSecurityScanLogId(workspaceId: string, scanId: string): string {
  return `${WORKSPACE_SECURITY_SCAN_LOG_PREFIX}${workspaceId}:${scanId}`;
}

/**
 * Where a workspace's service accounts are kept (v2/automationRoutes.ts).
 */
export const WORKSPACE_AUTOMATION_LOG_PREFIX = 'workspace-automation:';

export function workspaceAutomationLogId(workspaceId: string): string {
  return `${WORKSPACE_AUTOMATION_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where a workspace's GitLab token is kept, encrypted (v2/gitlabRoutes.ts).
 */
export const WORKSPACE_GITLAB_LOG_PREFIX = 'workspace-gitlab:';

export function workspaceGitlabLogId(workspaceId: string): string {
  return `${WORKSPACE_GITLAB_LOG_PREFIX}${workspaceId}`;
}

/**
 * Where the store records what happened to a workspace's items
 * (v2/workHistory.ts): a log beside the work's own.
 */
export const WORK_HISTORY_LOG_PREFIX = 'work-history:';

export function workHistoryLogId(workspaceId: string): string {
  return `${WORK_HISTORY_LOG_PREFIX}${workspaceWorkLogId(workspaceId)}`;
}

/**
 * Where a document's live presentation is kept: who is presenting one of
 * its demos and which beat they are on. A log beside the document's own,
 * reached only through the document, so that following a presentation is
 * decided by the same roles as reading the document.
 */
export const PRESENTATION_LOG_PREFIX = 'presentation:';

export function presentationLogId(docId: string): string {
  return `${PRESENTATION_LOG_PREFIX}${docId}`;
}

/**
 * The same for a workspace's scrum: who is presenting it and whose turn it
 * is. Named under the same prefix, which no document id may start with, and
 * set apart from a document's by a second one.
 */
export function workspaceScrumLogId(workspaceId: string): string {
  return `${PRESENTATION_LOG_PREFIX}workspace-scrum:${workspaceId}`;
}

/**
 * Where a document's planning poker session is kept: who is in it, which
 * item they are estimating and what each has voted. A log beside the
 * document's own, reached only through the document, because the store
 * decides who is shown which votes (see v2/pokerRoutes.ts).
 */
export const POKER_LOG_PREFIX = 'poker:';

export function pokerLogId(docId: string): string {
  return `${POKER_LOG_PREFIX}${docId}`;
}

/**
 * The same for a workspace's own session, held from its board for the work
 * that belongs to it. Named under the same prefix, which no document id may
 * start with, and set apart from a document's by a second one.
 */
export function workspacePokerLogId(workspaceId: string): string {
  return `${POKER_LOG_PREFIX}workspace-poker:${workspaceId}`;
}

/**
 * Where the feedback left on a document's demos is kept. A log beside the
 * document's own, because people who may only read the document may add to
 * it; reached only through the document.
 */
export const FEEDBACK_LOG_PREFIX = 'feedback:';

export function feedbackLogId(docId: string): string {
  return `${FEEDBACK_LOG_PREFIX}${docId}`;
}

/**
 * Where the comments on a document's requirement items are kept. A log
 * beside the document's own for the same reason as its feedback.
 */
export const COMMENTS_LOG_PREFIX = 'comments:';

export function commentsLogId(docId: string): string {
  return `${COMMENTS_LOG_PREFIX}${docId}`;
}

/**
 * Where what was said to one person is kept: the times they were mentioned
 * in a comment, and whether they have read or dismissed each. A log of its
 * own, named for the person and reached only as that person.
 */
export const NOTIFICATIONS_LOG_PREFIX = 'notifications:';

export function notificationsLogId(userId: string): string {
  return `${NOTIFICATIONS_LOG_PREFIX}${userId}`;
}

export function requireDocId(docId: unknown): string {
  if (typeof docId === 'string' && docId.startsWith(NOTIFICATIONS_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${NOTIFICATIONS_LOG_PREFIX}": those name a person's notifications. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(WORKSPACE_DEMOS_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_DEMOS_LOG_PREFIX}": those name a workspace's demos. Give the document a new id.`,
      'invalid',
    );
  }
  if (
    typeof docId === 'string' &&
    (docId.startsWith(WORKSPACE_SECURITY_LOG_PREFIX) ||
      docId.startsWith(WORKSPACE_SECURITY_SCAN_LOG_PREFIX))
  ) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_SECURITY_LOG_PREFIX}" or "${WORKSPACE_SECURITY_SCAN_LOG_PREFIX}": those name a workspace's security record. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(WORKSPACE_GITLAB_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_GITLAB_LOG_PREFIX}": those name a workspace's connection to GitLab. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(WORKSPACE_AUTOMATION_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_AUTOMATION_LOG_PREFIX}": those name a workspace's service accounts. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(WORK_HISTORY_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${WORK_HISTORY_LOG_PREFIX}": those name the history of a workspace's work. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(COMMENTS_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${COMMENTS_LOG_PREFIX}": those name a document's comments. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(FEEDBACK_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${FEEDBACK_LOG_PREFIX}": those name a document's feedback. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(POKER_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${POKER_LOG_PREFIX}": those name a document's planning poker session. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(PRESENTATION_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${PRESENTATION_LOG_PREFIX}": those name a document's live presentation. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && docId.startsWith(WORKSPACE_TEAM_LOG_PREFIX)) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_TEAM_LOG_PREFIX}": those name a workspace's team. Give the document a new id.`,
      'invalid',
    );
  }
  if (
    typeof docId === 'string' &&
    (docId.startsWith(WORKSPACE_WORK_LOG_PREFIX) || docId.startsWith(WORKSPACE_WORK_IDS_LOG_PREFIX))
  ) {
    throw new CatalogError(
      `A document id cannot start with "${WORKSPACE_WORK_LOG_PREFIX}" or "${WORKSPACE_WORK_IDS_LOG_PREFIX}": those name a workspace's work. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId === 'string' && RESERVED_DOC_IDS.includes(docId)) {
    throw new CatalogError(
      `"${docId}" is the id every browser gives its own first document, so it cannot name a workspace document. Give the document a new id.`,
      'invalid',
    );
  }
  if (typeof docId !== 'string' || !DOC_ID_PATTERN.test(docId)) {
    throw new CatalogError(
      'A document id is 1 to 128 letters, digits, dots, underscores, colons or hyphens, starting with a letter or digit.',
      'invalid',
    );
  }
  return docId;
}

export interface DocumentCatalog {
  /** Refuses (`conflict`) an id that is already in any workspace. */
  add(input: {
    docId: string;
    workspaceId: string;
    title: string;
    createdBy: string | null;
  }): Promise<CatalogEntry>;
  get(docId: string): Promise<CatalogEntry | null>;
  /** In the order they were added; ties broken by id so the order is total. */
  listByWorkspace(workspaceId: string): Promise<CatalogEntry[]>;
  setTitle(docId: string, title: string): Promise<CatalogEntry>;
  /** Puts the document in another workspace. Its content is untouched. */
  move(docId: string, workspaceId: string): Promise<CatalogEntry>;
  /** False when it was not in the catalog. */
  remove(docId: string): Promise<boolean>;
  /**
   * The secret a document's live session is derived from, made the first
   * time it is asked for and the same ever after. Never part of a
   * CatalogEntry: an entry is what the API returns, and this is given only
   * to people who may edit the document (see v2/sessions.ts).
   */
  sessionSecret(docId: string): Promise<string>;
}

/** 32 random bytes, as text. */
export function newSessionSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** The order both catalogs list in. */
export function byCreation(a: CatalogEntry, b: CatalogEntry): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0;
}

export interface MemoryDocumentCatalogOptions {
  now?: () => Date;
  /**
   * Whether a workspace id names a real workspace. PostgreSQL enforces this
   * with a foreign key; in memory it is this function, so both catalogs
   * refuse an unknown workspace the same way. Defaults to accepting any id.
   */
  workspaceExists?: (workspaceId: string) => boolean | Promise<boolean>;
}

/** For tests and for a store run without PostgreSQL. */
export function createMemoryDocumentCatalog(
  options: MemoryDocumentCatalogOptions = {},
): DocumentCatalog {
  const now = options.now ?? (() => new Date());
  const entries = new Map<string, CatalogEntry>();
  const secrets = new Map<string, string>();

  async function assertWorkspace(workspaceId: string) {
    if (options.workspaceExists && !(await options.workspaceExists(workspaceId))) {
      throw new CatalogError(`No workspace ${workspaceId}.`, 'not-found');
    }
  }

  function existing(docId: string): CatalogEntry {
    const entry = entries.get(docId);
    if (!entry) throw new CatalogError(`No document ${docId}.`, 'not-found');
    return entry;
  }

  return {
    async add({ docId, workspaceId, title, createdBy }) {
      const id = requireDocId(docId);
      const normalized = normalizeTitle(title);
      await assertWorkspace(workspaceId);
      if (entries.has(id)) {
        throw new CatalogError(`There is already a document ${id}.`, 'conflict');
      }
      const entry: CatalogEntry = {
        docId: id,
        workspaceId,
        title: normalized,
        createdBy,
        createdAt: now().toISOString(),
      };
      entries.set(id, entry);
      return { ...entry };
    },

    async get(docId) {
      const entry = entries.get(docId);
      return entry ? { ...entry } : null;
    },

    async listByWorkspace(workspaceId) {
      return [...entries.values()]
        .filter((entry) => entry.workspaceId === workspaceId)
        .sort(byCreation)
        .map((entry) => ({ ...entry }));
    },

    async setTitle(docId, title) {
      const entry = existing(docId);
      entry.title = normalizeTitle(title);
      return { ...entry };
    },

    async move(docId, workspaceId) {
      const entry = existing(docId);
      await assertWorkspace(workspaceId);
      entry.workspaceId = workspaceId;
      return { ...entry };
    },

    async remove(docId) {
      secrets.delete(docId);
      return entries.delete(docId);
    },

    async sessionSecret(docId) {
      existing(docId);
      let secret = secrets.get(docId);
      if (!secret) {
        secret = newSessionSecret();
        secrets.set(docId, secret);
      }
      return secret;
    },
  };
}
