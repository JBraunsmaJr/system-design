/**
 * Which schedule the open document plans against: its workspace's, when it
 * is in one, and otherwise its own.
 *
 * See workspaceWork.ts for what a workspace's work is. This hook opens it
 * while the document is in a workspace, brings the schedule the document
 * was carrying into it the first time an editor opens the document there,
 * and hands back the program increment and marker stores the editor should
 * use: the workspace's once the document plans against them, the
 * document's own until then and anywhere else.
 *
 * The workspace's schedule cannot be changed by someone who may only view
 * the workspace, or before the store has answered: it is not worked on out
 * of reach of the store.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { ProgramIncrementsStore } from '../stores/programIncrementsStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { PlanOrigin } from '../stores/planSource.ts';
import { readOnlyStore, undoableStore, undoControllerFor } from '../stores/undoManager.ts';
import type { ToastType } from '../../common/components/toast/Toast';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { ScheduleAdoption } from '../../domain/timeline/scheduleAdoption.ts';
import { createTrustedStoreClient, type TrustedStoreClient } from './trustedStoreClient.ts';
import {
  acquireWorkspaceWork,
  adoptDocumentSchedule,
  finishScheduleAdoption,
  WORKSPACE_SCHEDULE_ADOPTED_MAP,
  type ScheduleAdoptionResult,
  type WorkspaceWork,
} from './workspaceWork.ts';

export interface UseWorkspaceWorkOptions {
  /** Null when there is no trusted store: the document's own schedule. */
  storeUrl: string | null;
  /** From useWorkspaceTeam: the workspace the document is taken to be in. */
  workspace: { workspaceId: string; name: string; readOnly: boolean; confirmed: boolean } | null;
  doc: Y.Doc;
  documentReady: Promise<void>;
  /** Whether the document's content from the store has arrived. */
  documentSynced: boolean;
  /** The document's own schedule, as the editor uses it. */
  documentProgramIncrementsStore: ProgramIncrementsStore;
  documentMilestonesStore: MilestonesStore;
  /** The document's items, unwrapped: giving their sprints the workspace's
   * ids is not an undo step. */
  rawDocumentRequirementsStore: RequirementsStore;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
  client?: TrustedStoreClient;
}

/** A document's sprints waiting for someone to say where their tickets go. */
export interface SchedulePlacing {
  workspaceName: string;
  adoption: ScheduleAdoption;
  /** The workspace's program increments, to choose among. */
  programIncrements: ProgramIncrement[];
  /** Document sprint id -> workspace sprint id, or null for unscheduled. */
  finish(placed: Record<string, string | null>): void;
}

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

export function useWorkspaceWork(options: UseWorkspaceWorkOptions) {
  const {
    storeUrl,
    workspace,
    doc,
    documentReady,
    documentSynced,
    documentProgramIncrementsStore,
    documentMilestonesStore,
    rawDocumentRequirementsStore,
    showToast,
  } = options;
  const [client] = useState<TrustedStoreClient | null>(
    () => options.client ?? (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
  );
  const workspaceId = workspace?.workspaceId ?? null;
  const workspaceName = workspace?.name ?? null;
  const readOnly = workspace?.readOnly ?? false;
  const confirmed = workspace?.confirmed ?? false;

  const [opened, setOpened] = useState<WorkspaceWork | null>(null);
  useEffect(() => {
    if (!client || !workspaceId) return;
    const held = acquireWorkspaceWork({
      workspaceId,
      log: client.workspaceWorkLog(workspaceId),
      readOnly,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened(held.work);
    });
    return () => {
      canceled = true;
      setOpened(null);
      held.release();
    };
  }, [client, workspaceId, readOnly]);

  const unavailable = useSyncExternalStore(
    opened ? opened.subscribe : neverChanges,
    opened ? opened.isUnavailable : no,
  );
  const work = unavailable ? null : opened;
  const synced = useSyncExternalStore(
    work ? work.subscribe : neverChanges,
    work ? work.isSynced : no,
  );

  useEffect(() => {
    if (!work) return;
    const leaving = () => work.flushOnExit();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') leaving();
    };
    globalThis.addEventListener?.('pagehide', leaving);
    document.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      globalThis.removeEventListener?.('pagehide', leaving);
      document.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [work]);

  // Whether this document plans against the workspace's schedule: recorded
  // in the document, so it is the same for everyone who opens it.
  const subscribeAdopted = useCallback(
    (listener: () => void) => {
      const map = doc.getMap<boolean>(WORKSPACE_SCHEDULE_ADOPTED_MAP);
      map.observe(listener);
      return () => map.unobserve(listener);
    },
    [doc],
  );
  const adopted = useSyncExternalStore(subscribeAdopted, () =>
    workspaceId
      ? doc.getMap<boolean>(WORKSPACE_SCHEDULE_ADOPTED_MAP).get(workspaceId) === true
      : false,
  );

  const [placing, setPlacing] = useState<{
    work: WorkspaceWork;
    adoption: ScheduleAdoption;
  } | null>(null);

  const announce = useCallback(
    (result: ScheduleAdoptionResult, name: string) => {
      if (result.outcome !== 'adopted') return;
      if (result.programIncrements > 0) {
        showToast(
          'Schedule moved to the workspace',
          'info',
          `This document's program increments and sprints are now the ones every document in ${name} plans against.`,
        );
      } else if (result.rematched > 0) {
        showToast(
          `${result.rematched} ${result.rematched === 1 ? 'ticket' : 'tickets'} placed in the workspace's sprints`,
          'info',
          `This document now plans against the schedule of ${name}.`,
        );
      }
    },
    [showToast],
  );

  const documentSchedule = useCallback(
    () => ({
      programIncrements: documentProgramIncrementsStore.getSnapshot(),
      milestones: documentMilestonesStore.getSnapshot(),
      items: rawDocumentRequirementsStore.getSnapshot().items,
    }),
    [documentProgramIncrementsStore, documentMilestonesStore, rawDocumentRequirementsStore],
  );

  // The schedule this document was carrying, brought into the workspace's.
  // Only once both are known to be current, and only for the workspace the
  // store has confirmed.
  useEffect(() => {
    if (!work || readOnly || !synced || !documentSynced || !confirmed || adopted) return;
    let canceled = false;
    void documentReady.then(() => {
      if (canceled) return;
      const result = adoptDocumentSchedule(
        doc,
        documentSchedule(),
        work,
        rawDocumentRequirementsStore.remapSprints,
      );
      if (result.outcome === 'needs-placing') setPlacing({ work, adoption: result.adoption });
      else announce(result, workspaceName ?? 'the workspace');
    });
    return () => {
      canceled = true;
    };
  }, [
    work,
    readOnly,
    synced,
    documentSynced,
    confirmed,
    adopted,
    documentReady,
    doc,
    documentSchedule,
    rawDocumentRequirementsStore,
    announce,
    workspaceName,
  ]);

  const usesWorkspace = work !== null && adopted;
  const editable = usesWorkspace && !readOnly && synced;
  const scheduleUndo = useMemo(
    () => (work && editable ? undoControllerFor(work.doc) : null),
    [work, editable],
  );
  const [sparingly] = useState(() => atMostEvery(ANNOUNCE_EVERY_MS));
  const refused = useCallback(
    () =>
      sparingly(() =>
        readOnly
          ? showToast(
              'This schedule is view only',
              'info',
              `You can see the schedule of ${workspaceName ?? 'this workspace'} but not change it. An owner of the workspace can make you an editor.`,
            )
          : showToast(
              'The schedule cannot be changed right now',
              'info',
              `It belongs to ${workspaceName ?? 'the workspace'}, whose store has not answered yet. It can be changed once it has.`,
            ),
      ),
    [sparingly, readOnly, workspaceName, showToast],
  );

  const programIncrementsStore = useMemo<ProgramIncrementsStore>(() => {
    if (!work || !usesWorkspace) return documentProgramIncrementsStore;
    return scheduleUndo
      ? undoableStore(work.programIncrements, scheduleUndo)
      : readOnlyStore(work.programIncrements, refused);
  }, [work, usesWorkspace, scheduleUndo, documentProgramIncrementsStore, refused]);
  const milestonesStore = useMemo<MilestonesStore>(() => {
    if (!work || !usesWorkspace) return documentMilestonesStore;
    return scheduleUndo
      ? undoableStore(work.milestones, scheduleUndo)
      : readOnlyStore(work.milestones, refused);
  }, [work, usesWorkspace, scheduleUndo, documentMilestonesStore, refused]);

  const workspaceProgramIncrements = useSyncExternalStore(
    work ? work.programIncrements.subscribe : neverChanges,
    work ? work.programIncrements.getSnapshot : () => NONE,
  );
  const schedulePlacing = useMemo<SchedulePlacing | null>(() => {
    if (!placing || placing.work !== work || adopted || !workspaceName) return null;
    return {
      workspaceName,
      adoption: placing.adoption,
      programIncrements: workspaceProgramIncrements,
      finish(placed) {
        const result = finishScheduleAdoption(
          doc,
          documentSchedule(),
          placing.work,
          placing.adoption,
          placed,
          rawDocumentRequirementsStore.remapSprints,
        );
        setPlacing(null);
        announce(result, workspaceName);
      },
    };
  }, [
    placing,
    work,
    adopted,
    workspaceName,
    workspaceProgramIncrements,
    doc,
    documentSchedule,
    rawDocumentRequirementsStore,
    announce,
  ]);

  const scheduleOrigin: PlanOrigin = usesWorkspace ? 'workspace' : 'document';
  return {
    programIncrementsStore,
    milestonesStore,
    scheduleOrigin,
    scheduleUndo,
    schedulePlacing,
    /** The workspace's work, once it can be changed; null otherwise. */
    workspaceWork: work && synced ? work : null,
  };
}

const NONE: ProgramIncrement[] = [];
