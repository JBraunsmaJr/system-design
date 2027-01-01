/**
 * A workspace's own work, opened for the workspace view: its tickets and
 * epics, its schedule and its team, with no document involved
 * (docs/workspace-ticketing.md).
 *
 * The same work and team a document in the workspace uses
 * (workspaceWork.ts, workspaceTeam.ts), shared with any that is open, so a
 * change made here shows there at once. It can be changed by an editor once
 * the store has answered, and by nobody before.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ToastType } from '../../common/components/toast/Toast';
import { EMPTY_TEAM_DOCUMENT, type TeamDocument } from '../../domain/timeline/teamTypes.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { ProgramIncrementsStore } from '../stores/programIncrementsStore.ts';
import type { ScrumStore } from '../stores/scrumStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { TeamStore } from '../stores/teamStore.ts';
import {
  combineUndo,
  readOnlyStore,
  type UndoButtons,
  undoableStore,
  undoControllerFor,
} from '../stores/undoManager.ts';
import {
  createIdPool,
  type IdPool,
  onlyWorkTypes,
  workspaceOwnItems,
} from '../stores/workspaceOwnStore.ts';
import { withItemTemplates } from '../stores/withItemTemplates.ts';
import { createTrustedStoreClient, type TrustedStoreClient } from './trustedStoreClient.ts';
import {
  type TeamAccountsSource,
  useAccountLinks,
  useMergedMembers,
  useMyMemberId,
  useWorkspacePeople,
} from './useTeamAccounts.ts';
import {
  acquireWorkspaceTeam,
  enrollWorkspacePeople,
  type WorkspaceTeam,
} from './workspaceTeam.ts';
import { acquireWorkspaceWork, type WorkspaceWork } from './workspaceWork.ts';
import { openWorkspaceDemos, type WorkspaceDemos } from './workspaceDemos.ts';
import type { DemosStore } from '../stores/yjsDemosStore.ts';
import type { SecurityStore } from '../stores/yjsSecurityStore.ts';
import { useWorkspaceSecurity } from './useWorkspaceSecurity.ts';

export interface UseWorkspacePageOptions {
  storeUrl: string;
  workspaceId: string;
  /** May see the workspace and not change it: a viewer, or it is archived. */
  readOnly: boolean;
  /** May say which member of the team an account is. */
  isOwner: boolean;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
  client?: TrustedStoreClient;
}

export interface WorkspacePageWork {
  /** `opening` until the store has answered; `unavailable` when it has no
   * work to give (an older store, or no longer a member). */
  status: 'opening' | 'ready' | 'unavailable';
  editable: boolean;
  requirements: RequirementsStore | null;
  programIncrements: ProgramIncrementsStore | null;
  milestones: MilestonesStore | null;
  /** Its scrums (scrumStore.ts), to change only while `editable`. */
  scrum: ScrumStore | null;
  team: TeamDocument;
  /**
   * The workspace's team to change: its members, their time off and its
   * settings, the same one every document in the workspace uses. Null
   * until it is open, or where the store keeps none.
   */
  teamStore: TeamStore | null;
  /** Which member of the team is the person signed in here, if any. */
  myMemberId: string | null;
  /** Who signs in as which member, for the Team page. */
  accounts: TeamAccountsSource | null;
  /**
   * The workspace's own demos (workspaceDemos.ts). Null until the store
   * has answered, or where it keeps none.
   */
  demosStore: DemosStore | null;
  /** The services it tracks, their scans and what was decided
   * (workspaceSecurity.ts). Null like the demos. */
  securityStore: SecurityStore | null;
  /** The store is too old to keep a security record. */
  isSecurityUnavailable: boolean;
  /** Members of the team who turned out to be someone else, and who. */
  mergedMembers: ReadonlyMap<string, string>;
  undo: UndoButtons | null;
  client: TrustedStoreClient;
}

const neverChanges = () => () => {};
const no = () => false;
const noTeam = () => EMPTY_TEAM_DOCUMENT;

export function useWorkspacePage(options: UseWorkspacePageOptions): WorkspacePageWork {
  const { storeUrl, workspaceId, readOnly, isOwner, showToast } = options;
  const [client] = useState<TrustedStoreClient>(
    () => options.client ?? createTrustedStoreClient({ baseUrl: storeUrl }),
  );

  const [opened, setOpened] = useState<{ work: WorkspaceWork; team: WorkspaceTeam } | null>(null);
  useEffect(() => {
    const work = acquireWorkspaceWork({
      workspaceId,
      log: client.workspaceWorkLog(workspaceId),
      history: client.workspaceWorkHistory(workspaceId),
      readOnly,
    });
    const team = acquireWorkspaceTeam({
      workspaceId,
      log: client.workspaceTeamLog(workspaceId),
      readOnly,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened({ work: work.work, team: team.team });
    });
    return () => {
      canceled = true;
      setOpened(null);
      work.release();
      team.release();
    };
  }, [client, workspaceId, readOnly]);

  const work = opened?.work ?? null;
  const unavailable = useSyncExternalStore(
    work ? work.subscribe : neverChanges,
    work ? work.isUnavailable : no,
  );
  const synced = useSyncExternalStore(
    work ? work.subscribe : neverChanges,
    work ? work.isSynced : no,
  );
  const team = useSyncExternalStore(
    opened ? opened.team.store.subscribe : neverChanges,
    opened ? opened.team.store.getSnapshot : noTeam,
  );

  useEffect(() => {
    if (!work) return;
    const leaving = () => work.flushOnExit();
    globalThis.addEventListener?.('pagehide', leaving);
    return () => globalThis.removeEventListener?.('pagehide', leaving);
  }, [work]);

  const editable = work !== null && !unavailable && synced && !readOnly;

  // Ids for what is created here, taken a few ahead (workspaceOwnStore.ts).
  const [pool, setPool] = useState<IdPool | null>(null);
  useEffect(() => {
    if (!editable) return;
    const made = createIdPool((count) => client.takeWorkIds(workspaceId, count));
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setPool(made);
    });
    return () => {
      canceled = true;
      setPool(null);
      made.close();
    };
  }, [editable, client, workspaceId]);

  const refused = useCallback(
    () =>
      readOnly
        ? showToast(
            'This workspace is view only for you',
            'info',
            'You can see its tickets and plan but not change them. An owner can make you an editor.',
          )
        : showToast(
            'Nothing can be changed right now',
            'info',
            "The workspace's store has not answered yet. It can be changed once it has.",
          ),
    [readOnly, showToast],
  );
  const noId = useCallback(
    () =>
      showToast(
        'Not created yet',
        'info',
        'The store has not handed over the next ticket id. Try again in a moment.',
      ),
    [showToast],
  );

  const undo = useMemo(
    () => (work && editable ? undoControllerFor(work.doc) : null),
    [work, editable],
  );

  // The team is a document of its own (workspaceTeam.ts), so it has its own
  // history, and can be changed only once what the store holds has arrived.
  const openedTeam = opened?.team ?? null;
  const teamSynced = useSyncExternalStore(
    openedTeam ? openedTeam.subscribe : neverChanges,
    openedTeam ? openedTeam.isSynced : no,
  );
  const teamUnavailable = useSyncExternalStore(
    openedTeam ? openedTeam.subscribe : neverChanges,
    openedTeam ? openedTeam.isUnavailable : no,
  );
  useEffect(() => {
    if (!openedTeam) return;
    const leaving = () => openedTeam.flushOnExit();
    globalThis.addEventListener?.('pagehide', leaving);
    return () => globalThis.removeEventListener?.('pagehide', leaving);
  }, [openedTeam]);
  const teamUndo = useMemo(
    () =>
      openedTeam && teamSynced && !teamUnavailable && !readOnly
        ? undoControllerFor(openedTeam.doc)
        : null,
    [openedTeam, teamSynced, teamUnavailable, readOnly],
  );
  const teamStore = useMemo<TeamStore | null>(() => {
    if (!openedTeam || teamUnavailable) return null;
    return teamUndo
      ? undoableStore(openedTeam.store, teamUndo)
      : readOnlyStore(openedTeam.store, refused);
  }, [openedTeam, teamUnavailable, teamUndo, refused]);

  // Whoever opens the workspace is put on its team, as they are when they
  // open one of its documents (useWorkspaceTeam.ts).
  const people = useWorkspacePeople(client, workspaceId);
  const links = useAccountLinks(openedTeam);
  const teamReady = teamSynced && !teamUnavailable;
  useEffect(() => {
    if (!openedTeam || !teamReady || readOnly || !people) return;
    if (openedTeam.workspaceId !== people.workspaceId) return;
    enrollWorkspacePeople(openedTeam.doc, openedTeam.store, people.list);
  }, [openedTeam, teamReady, readOnly, people]);
  const myMemberId = useMyMemberId(links, team, people);
  useMergedMembers(links.merged, work?.requirements ?? null, editable);
  const accounts = useMemo<TeamAccountsSource | null>(
    () =>
      openedTeam && teamReady ? { client, team: openedTeam, canLink: isOwner && !readOnly } : null,
    [client, openedTeam, teamReady, isOwner, readOnly],
  );

  // The workspace's demos: another document of its own, shown once the
  // store has answered.
  const [openedDemos, setOpenedDemos] = useState<WorkspaceDemos | null>(null);
  useEffect(() => {
    const demos = openWorkspaceDemos({
      workspaceId,
      log: client.workspaceDemosLog(workspaceId),
      readOnly,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpenedDemos(demos);
    });
    const leaving = () => demos.flushOnExit();
    globalThis.addEventListener?.('pagehide', leaving);
    return () => {
      canceled = true;
      globalThis.removeEventListener?.('pagehide', leaving);
      setOpenedDemos(null);
      demos.close();
    };
  }, [client, workspaceId, readOnly]);
  const demosSynced = useSyncExternalStore(
    openedDemos ? openedDemos.subscribe : neverChanges,
    openedDemos ? openedDemos.isSynced : no,
  );
  const demosUndo = useMemo(
    () => (openedDemos && demosSynced && !readOnly ? undoControllerFor(openedDemos.doc) : null),
    [openedDemos, demosSynced, readOnly],
  );
  const demosStore = useMemo<DemosStore | null>(() => {
    if (!openedDemos || !demosSynced) return null;
    return demosUndo
      ? undoableStore(openedDemos.store, demosUndo)
      : readOnlyStore(openedDemos.store, refused);
  }, [openedDemos, demosSynced, demosUndo, refused]);

  const security = useWorkspaceSecurity({ client, workspaceId, readOnly, onRefused: refused });

  const buttons = useMemo<UndoButtons | null>(() => {
    const [first, ...others] = [undo, teamUndo, demosUndo, security.undo].filter(
      (controller) => controller !== null,
    );
    return first ? combineUndo(first, ...others) : null;
  }, [undo, teamUndo, demosUndo, security.undo]);
  const stores = useMemo(() => {
    if (!work || unavailable) return null;
    if (!undo || !pool) {
      return {
        requirements: readOnlyStore(onlyWorkTypes(work.requirements), refused),
        programIncrements: readOnlyStore(work.programIncrements, refused),
        milestones: readOnlyStore(work.milestones, refused),
      };
    }
    return {
      requirements: withItemTemplates(
        undoableStore(workspaceOwnItems(work.requirements, pool, noId), undo),
        () => openedTeam?.store.getSnapshot().settings.itemTemplates,
      ),
      programIncrements: undoableStore(work.programIncrements, undo),
      milestones: undoableStore(work.milestones, undo),
    };
  }, [work, unavailable, undo, pool, refused, noId, openedTeam]);

  return {
    status: unavailable ? 'unavailable' : work && synced ? 'ready' : 'opening',
    editable: editable && pool !== null,
    requirements: stores?.requirements ?? null,
    programIncrements: stores?.programIncrements ?? null,
    milestones: stores?.milestones ?? null,
    scrum: work && !unavailable ? work.scrum : null,
    team,
    teamStore,
    myMemberId,
    accounts,
    demosStore,
    securityStore: security.store,
    isSecurityUnavailable: security.isUnavailable,
    mergedMembers: links.merged,
    undo: buttons,
    client,
  };
}
