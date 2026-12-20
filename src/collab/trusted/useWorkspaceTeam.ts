/**
 * Which team the open document uses: its workspace's, when it is in one,
 * and otherwise its own.
 *
 * See workspaceTeam.ts for what a workspace's team is. This hook decides
 * which of the two the editor reads and writes, opens the workspace's when
 * that is the one, refuses changes from someone who may only view the
 * workspace, and moves the team a document was carrying into its
 * workspace's the first time an editor opens it there.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import { readOnlyTeamStore, type TeamStore } from '../stores/teamStore.ts';
import { undoableStore, undoControllerFor } from '../stores/undoManager.ts';
import type { ToastType } from '../../common/components/toast/Toast';
import {
  createTrustedStoreClient,
  type TrustedStoreClient,
  type WorkspaceRole,
} from './trustedStoreClient.ts';
import {
  acquireWorkspaceTeam,
  adoptDocumentTeam,
  enrollWorkspacePeople,
  workspacePersonMember,
  type WorkspacePerson,
  type WorkspaceTeam,
} from './workspaceTeam.ts';

/** The workspace a document was last known to be in, kept in this browser
 * so its team is the right one before the store has answered, and while it
 * cannot be asked at all. */
interface RememberedWorkspace {
  workspaceId: string;
  name: string;
  role: WorkspaceRole;
}

const rememberKey = (docId: string) => `system-design:doc-workspace:${docId}`;

function readRemembered(docId: string): RememberedWorkspace | null {
  try {
    const raw = localStorage.getItem(rememberKey(docId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<RememberedWorkspace>;
    return typeof value.workspaceId === 'string' &&
      typeof value.name === 'string' &&
      (value.role === 'viewer' || value.role === 'editor' || value.role === 'owner')
      ? { workspaceId: value.workspaceId, name: value.name, role: value.role }
      : null;
  } catch {
    return null;
  }
}

function writeRemembered(docId: string, workspace: RememberedWorkspace | null): void {
  try {
    if (workspace) localStorage.setItem(rememberKey(docId), JSON.stringify(workspace));
    else localStorage.removeItem(rememberKey(docId));
  } catch {
    // A convenience. Without it the document's own team shows until the
    // store has answered.
  }
}

export interface UseWorkspaceTeamOptions {
  /** Null when there is no trusted store: the document's own team is used. */
  storeUrl: string | null;
  docId: string;
  /** The open document, and the promise that its stored content has loaded. */
  doc: Y.Doc;
  documentReady: Promise<void>;
  /** The document's own team: as the editor uses it, and unwrapped. */
  documentTeamStore: TeamStore;
  rawDocumentTeamStore: TeamStore;
  /** From useTrustedWorkspaceSync: the workspace the document is in, ... */
  workspace: RememberedWorkspace | null;
  /** ... whether the store has answered that, ... */
  workspaceChecked: boolean;
  /** ... and whether the document's content from the store has arrived. */
  documentSynced: boolean;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
  client?: TrustedStoreClient;
}

/** Whose team the editor is showing, for the Team page to say. */
export interface TeamScope {
  workspaceName: string;
  /** This person may see the team but not change it. */
  readOnly: boolean;
}

/** A refused change is announced no more often than this. */
const ANNOUNCE_EVERY_MS = 6000;

/** Runs what it is given, unless it ran something less than `ms` ago. */
function atMostEvery(ms: number): (run: () => void) => void {
  let last = 0;
  return (run) => {
    const now = Date.now();
    if (now - last < ms) return;
    last = now;
    run();
  };
}

const neverChanges = () => () => {};
const no = () => false;

/**
 * Performance contract (see src/app/README.md): this hook runs inside App's
 * render, so it adds no component. Its one subscription re-renders App when
 * the team changes, exactly as the document's own team did. Callers
 * destructure the result and depend on its members, never on the returned
 * object.
 */
export function useWorkspaceTeam(options: UseWorkspaceTeamOptions) {
  const {
    storeUrl,
    docId,
    doc,
    documentReady,
    documentTeamStore,
    rawDocumentTeamStore,
    workspace,
    workspaceChecked,
    documentSynced,
    showToast,
  } = options;
  const [client] = useState<TrustedStoreClient | null>(
    () => options.client ?? (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
  );

  // What was known last time, read once. Used only until the store answers.
  const [remembered] = useState(() => (storeUrl ? readRemembered(docId) : null));
  useEffect(() => {
    if (workspace) writeRemembered(docId, workspace);
    else if (workspaceChecked) writeRemembered(docId, null);
  }, [docId, workspace, workspaceChecked]);

  const current = workspace ?? (workspaceChecked ? null : remembered);
  const workspaceId = current?.workspaceId ?? null;
  const workspaceName = current?.name ?? null;
  const readOnly = current?.role === 'viewer';

  // The workspace's team, while the document is in one.
  const [openedTeam, setTeam] = useState<WorkspaceTeam | null>(null);
  useEffect(() => {
    if (!client || !workspaceId) return;
    const held = acquireWorkspaceTeam({
      workspaceId,
      log: client.workspaceTeamLog(workspaceId),
      readOnly,
    });
    // A task later rather than here, so that opening the team is not a
    // second render inside the one that asked for it.
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setTeam(held.team);
    });
    return () => {
      canceled = true;
      setTeam(null);
      held.release();
    };
  }, [client, workspaceId, readOnly]);

  // A store with no team to give (see WorkspaceTeam.isUnavailable) leaves
  // the document with its own, exactly as if it were in no workspace.
  const teamUnavailable = useSyncExternalStore(
    openedTeam ? openedTeam.subscribe : neverChanges,
    openedTeam ? openedTeam.isUnavailable : no,
  );
  const team = teamUnavailable ? null : openedTeam;
  const teamSynced = useSyncExternalStore(
    team ? team.subscribe : neverChanges,
    team ? team.isSynced : no,
  );

  // A page going away sends what is outstanding, as the document does.
  useEffect(() => {
    if (!team) return;
    const leaving = () => team.flushOnExit();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leaving();
    };
    globalThis.addEventListener?.('pagehide', leaving);
    document.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      globalThis.removeEventListener?.('pagehide', leaving);
      document.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [team]);

  const [sparingly] = useState(() => atMostEvery(ANNOUNCE_EVERY_MS));
  // Undo for the workspace's team: its own history, since it is its own
  // document. The toolbar's buttons go through both (combineUndo). What
  // this hook itself writes - the document's team and the workspace's
  // people moving in - goes through the unwrapped store and is not a step.
  const teamUndo = useMemo(
    () => (team && !readOnly ? undoControllerFor(team.doc) : null),
    [team, readOnly],
  );
  const teamStore = useMemo<TeamStore>(() => {
    if (!team) return documentTeamStore;
    if (teamUndo) return undoableStore(team.store, teamUndo);
    return readOnlyTeamStore(team.store, () =>
      sparingly(() =>
        showToast(
          'This team is view only',
          'info',
          `You can see the team of ${workspaceName ?? 'this workspace'} but not change it. An owner of the workspace can make you an editor.`,
        ),
      ),
    );
  }, [team, teamUndo, documentTeamStore, workspaceName, showToast, sparingly]);
  const teamSnapshot = useSyncExternalStore(teamStore.subscribe, teamStore.getSnapshot);

  // The team this document was carrying, moved into the workspace's. Only
  // once both are known to be current, and only for the workspace the store
  // has confirmed - never for one that is merely remembered.
  const documentTeamSnapshot = useSyncExternalStore(
    rawDocumentTeamStore.subscribe,
    rawDocumentTeamStore.getSnapshot,
  );
  const confirmedWorkspaceId = workspace?.workspaceId ?? null;
  const confirmedWorkspaceName = workspace?.name ?? null;
  const [enrolledTimes, setEnrolledTimes] = useState(0);

  // The people who can change this workspace's documents: whoever is signed
  // in here, and everyone added to the workspace by name as an editor or
  // owner. People who have their role through a group are not listed by the
  // store, so each of them joins the team when they first open a document.
  const [people, setPeople] = useState<{
    workspaceId: string;
    myUserId: string;
    list: WorkspacePerson[];
  } | null>(null);
  useEffect(() => {
    if (!client || !confirmedWorkspaceId || readOnly) return;
    let canceled = false;
    void Promise.all([
      client.me(),
      client.listMembers(confirmedWorkspaceId).catch(() => ({ members: [] })),
    ])
      .then(([me, { members }]) => {
        if (canceled) return;
        const list: WorkspacePerson[] = [me.user];
        for (const member of members) {
          if (member.role !== 'viewer' && member.userId !== me.user.userId) list.push(member);
        }
        setPeople({ workspaceId: confirmedWorkspaceId, myUserId: me.user.userId, list });
      })
      .catch(() => {
        // Unreachable: they join the team the next time it is opened.
      });
    return () => {
      canceled = true;
    };
  }, [client, confirmedWorkspaceId, readOnly]);
  useEffect(() => {
    if (!team || readOnly || !teamSynced || !documentSynced) return;
    if (team.workspaceId !== confirmedWorkspaceId) return;
    let canceled = false;
    void documentReady.then(() => {
      if (canceled) return;
      const adopted = adoptDocumentTeam(
        doc,
        rawDocumentTeamStore.getSnapshot(),
        team.workspaceId,
        team.store,
      );
      // After the document's team, so that someone it already lists by
      // name is recognized and not added a second time.
      if (people && people.workspaceId === team.workspaceId) {
        enrollWorkspacePeople(team.doc, team.store, people.list);
        setEnrolledTimes((times) => times + 1);
      }
      if (adopted && adopted.members > 0) {
        showToast(
          `${adopted.members} team ${adopted.members === 1 ? 'member' : 'members'} moved to the workspace`,
          'info',
          `This document's team is now part of the team every document in ${confirmedWorkspaceName ?? 'the workspace'} shares.`,
        );
      }
    });
    return () => {
      canceled = true;
    };
  }, [
    team,
    readOnly,
    teamSynced,
    documentSynced,
    confirmedWorkspaceId,
    confirmedWorkspaceName,
    documentReady,
    doc,
    rawDocumentTeamStore,
    // A file loaded into the document brings a team of its own.
    documentTeamSnapshot,
    people,
    showToast,
  ]);

  const teamScope = useMemo<TeamScope | null>(
    () => (team && workspaceName !== null ? { workspaceName, readOnly } : null),
    [team, workspaceName, readOnly],
  );

  // Which member of the team is the person signed in here, if any.
  const myMemberId = useMemo(
    () =>
      team && people && people.workspaceId === team.workspaceId
        ? workspacePersonMember(team.doc, teamSnapshot, people.myUserId)
        : null,
    // enrolledTimes: being matched to a member already there changes the
    // answer without changing the team.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [team, people, teamSnapshot, enrolledTimes],
  );

  // The workspace the document is taken to be in, for what else the
  // workspace shares (useWorkspaceWork). `confirmed` once the store has said
  // so, rather than this browser remembering it.
  const teamWorkspace = useMemo(
    () =>
      workspaceId && workspaceName !== null
        ? {
            workspaceId,
            name: workspaceName,
            readOnly,
            confirmed: confirmedWorkspaceId === workspaceId,
          }
        : null,
    [workspaceId, workspaceName, readOnly, confirmedWorkspaceId],
  );

  return { teamStore, teamSnapshot, teamScope, teamUndo, myMemberId, teamWorkspace };
}
