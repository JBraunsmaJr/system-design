/**
 * A workspace's team: the members, their time off and the working-day
 * settings that every document in the workspace shares.
 *
 * A team used to be part of each document, so a workspace's documents each
 * had a roster of their own to keep in step. It is now held once, by the
 * workspace (store/src/v2/teamRoutes.ts), and every document there reads
 * and changes the same one.
 *
 * It is a CRDT document like any other, with only the team's collections in
 * it: the same Yjs-backed TeamStore a document has, kept in step with the
 * store by the same documentSync, and kept in this browser by the same
 * persistence. So two people changing the roster at once merge, changes
 * made while the store is unreachable go up when it returns, and a document
 * opened offline still has the team it had last time.
 *
 * A document that is not in a workspace keeps its own team, as before.
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import { createDocumentSync, type DocumentLog } from '../sync/documentSync.ts';
import {
  attachPersistence,
  createNullPersistence,
  type DocPersistence,
} from '../sync/persistence.ts';
import { createYjsTeamStore } from '../stores/yjsTeamStore.ts';
import {
  adoptTeam,
  WORKSPACE_TEAM_ADOPTED_MAP,
  type AdoptedTeam,
  type TeamStore,
} from '../stores/teamStore.ts';
import type { TeamDocument, TeamMember } from '../../domain/timeline/teamTypes.ts';

/** Where this browser keeps its replica of a workspace's team. */
export function workspaceTeamStorageKey(workspaceId: string): string {
  return `system-design:workspace-team:${workspaceId}`;
}

export interface WorkspaceTeam {
  workspaceId: string;
  doc: Y.Doc;
  /**
   * The team, from the first moment: what this browser last held, then
   * what the store holds once that has arrived. Not wrapped for undo or
   * for view-only; the caller does that.
   */
  store: TeamStore;
  /** Whether what the store holds has arrived, so `store` is known to be
   * current rather than only what this browser remembers. */
  isSynced(): boolean;
  /**
   * The store has no team for this workspace to give: it predates
   * workspace teams, or this person is no longer in the workspace. The
   * caller then uses the document's own team, as it would with no
   * workspace at all. Asked again each time the team is opened.
   */
  isUnavailable(): boolean;
  /** Told when isSynced or isUnavailable changes. */
  subscribe(listener: () => void): () => void;
  /** For a page that is going away: see DocumentSync.flushOnExit. */
  flushOnExit(): void;
  /** Stops following the store and releases the replica. Deletes nothing. */
  close(): Promise<void>;
}

export interface OpenWorkspaceTeamOptions {
  workspaceId: string;
  /** The team's update log in the store (trustedStoreClient.ts). */
  log: DocumentLog;
  /** Follow the store without sending to it, for a viewer. */
  readOnly: boolean;
  /** Off for tests, which want a clean team every run. */
  persist?: boolean;
  /** Injectable so tests can supply a provider without a real database. */
  createPersistence?: (doc: Y.Doc, key: string) => DocPersistence;
  /** How long to wait before asking an unreachable store again. */
  retryMs?: number;
  pollMs?: number;
  debounceMs?: number;
  /** See DocumentSyncOptions.longPollSeconds. */
  longPollSeconds?: number;
}

export function openWorkspaceTeam(options: OpenWorkspaceTeamOptions): WorkspaceTeam {
  const { workspaceId, log, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const doc = new Y.Doc();
  const persistence =
    options.persist === false
      ? createNullPersistence(doc)
      : (options.createPersistence ?? ((d, k) => attachPersistence(d, k)))(
          doc,
          workspaceTeamStorageKey(workspaceId),
        );
  // No defaults written: what the store holds has not arrived yet, and
  // defaults written now could win over it (see YjsTeamStoreOptions).
  const store = createYjsTeamStore(doc, { writeDefaults: false });
  const sync = createDocumentSync({
    log,
    doc,
    readOnly,
    pollMs: options.pollMs,
    // A roster change is one small edit, not typing: send it promptly.
    debounceMs: options.debounceMs ?? 250,
    // Changes made while the store was unreachable, on an earlier visit.
    sendOutstandingOnStart: true,
    // Other people's changes as they are made, not every few seconds.
    longPollSeconds: options.longPollSeconds ?? 20,
  });

  let synced = false;
  let unavailable = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  const start = async () => {
    retry = null;
    if (closed) return;
    try {
      // What this browser holds first, so that it is part of what is
      // compared with the store when deciding whether there is work to send.
      await persistence.whenSynced;
      await sync.start();
    } catch (error) {
      if (closed) return;
      if (error instanceof StoreClientError && error.status === 404) {
        // Not "try again later": the store has no such thing.
        unavailable = true;
        for (const listener of listeners) listener();
        return;
      }
      // Unreachable, or nobody is signed in. The team this browser holds
      // stays usable; ask again in a while.
      retry = setTimeout(() => void start(), retryMs);
      return;
    }
    if (closed) {
      // Closed while starting: start() has just attached what close()
      // already detached.
      sync.stop();
      return;
    }
    synced = true;
    for (const listener of listeners) listener();
  };
  void start();

  return {
    workspaceId,
    doc,
    store,
    isSynced: () => synced,
    isUnavailable: () => unavailable,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flushOnExit: () => sync.flushOnExit(),
    async close() {
      if (closed) return;
      closed = true;
      if (retry) clearTimeout(retry);
      listeners.clear();
      // What is outstanding, in a request that may outlive this.
      if (synced) sync.flushOnExit();
      sync.stop();
      store.destroy();
      await persistence.destroy();
    },
  };
}

/** Someone with access to a workspace, as the store names them. */
export interface WorkspacePerson {
  userId: string;
  displayName: string | null;
}

/** In the team's own document: the people already put on the team from
 * the workspace's list, so that each is put there once. */
export const WORKSPACE_PEOPLE_MAP = 'workspacePeople';

/** In the team's own document: members who turned out to be someone already
 * on the team, and who that is. What was theirs is given to that member
 * wherever it is still found (mergedMembers.ts). */
export const MERGED_MEMBERS_MAP = 'mergedMembers';

/** Recorded for someone an owner has said is nobody on the team, so that
 * they are not put on it again. No member has this id. */
const NOBODY = 'none';

const PERSON_COLORS = ['#5b7cfa', '#9061f9', '#0fa36b', '#f0578c', '#f59e0b', '#06b6d4'];

/** The team member a workspace person becomes. The same for everyone, so
 * two browsers adding the same person at once add one member, not two. */
export const workspacePersonMemberId = (userId: string) => `user:${userId}`;

/**
 * Puts the people who can change a workspace's documents on its team.
 *
 * Who is in a workspace (its settings window) and who is on its team used to
 * be unrelated lists, so a person saw themselves in one and not the other.
 * Each person is added once, recorded in the team's document: taking them
 * off the team afterwards is not undone the next time someone opens it.
 * Someone the team already lists by the same name is taken to be that
 * person and is not added a second time.
 *
 * The caller passes only people who may edit; someone who can only view is
 * not doing the work the team's capacity counts. Returns how many were added.
 */
export function enrollWorkspacePeople(
  teamDoc: Y.Doc,
  team: TeamStore,
  people: readonly WorkspacePerson[],
): number {
  // Who has been put on the team, and as which member. `true` is what an
  // earlier version wrote, before the member was recorded.
  const enrolled = teamDoc.getMap<string | boolean>(WORKSPACE_PEOPLE_MAP);
  const members = team.getSnapshot().members;
  const ids = new Set(members.map((m) => m.id));
  // Members someone typed in by hand and nobody has been matched to yet, by
  // name. A member who already stands for one person is never taken for
  // another, so two people with the same name are both on the team.
  const taken = new Set<string>();
  for (const value of enrolled.values()) if (typeof value === 'string') taken.add(value);
  const unclaimed = new Map<string, string>();
  for (const member of members) {
    if (member.id.startsWith('user:') || taken.has(member.id)) continue;
    const key = member.name.trim().toLowerCase();
    if (!unclaimed.has(key)) unclaimed.set(key, member.id);
  }
  let added = 0;
  for (const person of people) {
    if (enrolled.get(person.userId)) continue;
    const name = (person.displayName ?? '').trim() || person.userId;
    let memberId = workspacePersonMemberId(person.userId);
    const sameName = unclaimed.get(name.toLowerCase());
    if (ids.has(memberId)) {
      // Another browser added them a moment ago.
    } else if (sameName) {
      memberId = sameName;
      unclaimed.delete(name.toLowerCase());
    } else {
      let hash = 0;
      for (const char of person.userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      team.addMember({
        id: memberId,
        name,
        avatarColor: PERSON_COLORS[hash % PERSON_COLORS.length],
        ptoSpans: [],
      });
      ids.add(memberId);
      added++;
    }
    enrolled.set(person.userId, memberId);
  }
  return added;
}

/** Which member each account is, as recorded: the member may since have been
 * taken off the team. */
function recordedMembers(teamDoc: Y.Doc): Map<string, string> {
  const recorded = new Map<string, string>();
  for (const [userId, value] of teamDoc.getMap<string | boolean>(WORKSPACE_PEOPLE_MAP)) {
    if (value) recorded.set(userId, value === true ? workspacePersonMemberId(userId) : value);
  }
  return recorded;
}

/**
 * The team member who is this person, or null: they were never put on the
 * team, or have been taken off it. What "assign to me" and "my work" use.
 */
export function workspacePersonMember(
  teamDoc: Y.Doc,
  team: TeamDocument,
  userId: string,
): string | null {
  const memberId = recordedMembers(teamDoc).get(userId);
  return memberId !== undefined && team.members.some((m) => m.id === memberId) ? memberId : null;
}

/**
 * The member who was only added because the store's name for this person
 * matched nobody on the team, and is left over once they are known to be
 * `memberId`. Null when there is none.
 */
export function duplicateMemberOf(
  teamDoc: Y.Doc,
  team: TeamDocument,
  userId: string,
  memberId: string,
): TeamMember | null {
  const own = workspacePersonMemberId(userId);
  if (own === memberId || recordedMembers(teamDoc).get(userId) !== own) return null;
  return team.members.find((m) => m.id === own) ?? null;
}

/**
 * Says which member of the team signs in with an account, or with null that
 * none does. A member has one account: whoever it was before is then
 * nobody. The member the account had been given of its own is merged into
 * this one: their time off moves over here, and their work where it is.
 */
export function linkAccount(
  teamDoc: Y.Doc,
  team: TeamStore,
  userId: string,
  memberId: string | null,
): void {
  const people = teamDoc.getMap<string | boolean>(WORKSPACE_PEOPLE_MAP);
  const recorded = recordedMembers(teamDoc);
  teamDoc.transact(() => {
    if (memberId !== null) {
      for (const [other, theirs] of recorded) {
        if (other !== userId && theirs === memberId) people.set(other, NOBODY);
      }
      const own = workspacePersonMemberId(userId);
      if (own !== memberId && recorded.get(userId) === own) {
        const duplicate = duplicateMemberOf(teamDoc, team.getSnapshot(), userId, memberId);
        for (const span of duplicate?.ptoSpans ?? []) team.addPtoSpan(memberId, span);
        if (duplicate) team.deleteMember(own);
        // Also when they had been taken off the team already: tickets may
        // still name them.
        teamDoc.getMap<string>(MERGED_MEMBERS_MAP).set(own, memberId);
      }
    }
    people.set(userId, memberId ?? NOBODY);
  });
}

/** What a team's document says about accounts. */
export interface AccountLinks {
  /** Account -> the member recorded for it, who may be gone from the team. */
  memberOf: ReadonlyMap<string, string>;
  /** Member merged into another -> that member. */
  merged: ReadonlyMap<string, string>;
}

export const NO_ACCOUNT_LINKS: AccountLinks = { memberOf: new Map(), merged: new Map() };

/** To follow a team's account links with useSyncExternalStore. */
export function accountLinks(teamDoc: Y.Doc) {
  const maps = [WORKSPACE_PEOPLE_MAP, MERGED_MEMBERS_MAP].map((name) => teamDoc.getMap(name));
  let snapshot: AccountLinks | null = null;
  return {
    subscribe(listener: () => void) {
      const changed = () => {
        snapshot = null;
        listener();
      };
      // What changed between the first look and now.
      snapshot = null;
      for (const map of maps) map.observe(changed);
      return () => {
        for (const map of maps) map.unobserve(changed);
      };
    },
    getSnapshot(): AccountLinks {
      snapshot ??= {
        memberOf: recordedMembers(teamDoc),
        merged: new Map(teamDoc.getMap<string>(MERGED_MEMBERS_MAP).entries()),
      };
      return snapshot;
    },
  };
}

interface LiveTeam {
  team: WorkspaceTeam;
  holders: number;
}

const live = new Map<string, LiveTeam>();

/**
 * openWorkspaceTeam, but one live team per workspace and mode, shared by
 * everything that asks for it and closed a moment after the last holder
 * lets go.
 *
 * React StrictMode (development) runs an effect, its cleanup and the effect
 * again at mount. Opening in the effect and closing in the cleanup would
 * put two replicas on the same database for a moment, which is the thing
 * acquireDocument exists to prevent for documents; holding the close back
 * by a task lets the second run find the first one's team still open.
 */
export function acquireWorkspaceTeam(options: OpenWorkspaceTeamOptions): {
  team: WorkspaceTeam;
  release(): void;
} {
  const key = `${options.workspaceId}|${options.readOnly ? 'read' : 'write'}`;
  let entry = live.get(key);
  if (!entry) {
    entry = { team: openWorkspaceTeam(options), holders: 0 };
    live.set(key, entry);
  }
  entry.holders += 1;
  const held = entry;
  let released = false;
  return {
    team: held.team,
    release() {
      if (released) return;
      released = true;
      held.holders -= 1;
      setTimeout(() => {
        if (held.holders > 0 || live.get(key) !== held) return;
        live.delete(key);
        void held.team.close();
      }, 0);
    },
  };
}

/**
 * Moves the team a document was carrying into its workspace's, the first
 * time the document is opened there by someone who may change it.
 *
 * Once only, recorded in the document itself (WORKSPACE_TEAM_ADOPTED_MAP),
 * so that it is the same answer for everyone who opens it. Without that
 * record, a person removed from the workspace's team would be added back by
 * every document that still listed them. The record is per workspace, so a
 * document moved to another workspace brings its people to that one too.
 *
 * The document keeps its own copy. It is what the document falls back to
 * if it is ever opened outside a workspace.
 *
 * Returns null when there was nothing to do; otherwise what came across.
 *
 * The caller must know both sides are current: the document's own content
 * has loaded, and the workspace's team has arrived from the store. Run
 * against a document that has not loaded yet, this would record an empty
 * team as moved and never look again.
 */
export function adoptDocumentTeam(
  doc: Y.Doc,
  documentTeam: TeamDocument,
  workspaceId: string,
  workspaceTeam: TeamStore,
  /** Members the workspace merged into others, who are not brought back. */
  merged: ReadonlyMap<string, string> = NO_ACCOUNT_LINKS.merged,
): AdoptedTeam | null {
  const adoptedInto = doc.getMap<boolean>(WORKSPACE_TEAM_ADOPTED_MAP);
  if (adoptedInto.get(workspaceId)) return null;
  const adopted = adoptTeam(workspaceTeam, {
    ...documentTeam,
    members: documentTeam.members.filter((member) => !merged.has(member.id)),
  });
  adoptedInto.set(workspaceId, true);
  return adopted;
}
