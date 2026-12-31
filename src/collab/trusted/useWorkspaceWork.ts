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
import type { DocumentMetaStore } from '../stores/yjsDocumentMetaStore.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { ProgramIncrementsStore } from '../stores/programIncrementsStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { TeamStore } from '../stores/teamStore.ts';
import { defaultTemplateFor } from '../../domain/requirements/itemTemplates.ts';
import type { PlanOrigin } from '../stores/planSource.ts';
import type { WorkspaceItemsSource } from '../stores/workspaceItemsStore.ts';
import {
  createWorkspaceItem,
  type DocumentIdentity,
  moveWorkspaceLinks,
  promoteItems,
  referenceWorkspaceItems,
  refreshWorkspaceCopies,
} from '../stores/workspacePromotion.ts';
import type { Promotion } from '../../domain/requirements/workspaceItems.ts';
import { readOnlyStore, undoableStore, undoControllerFor } from '../stores/undoManager.ts';
import type { ToastType } from '../../common/components/toast/Toast';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { ScheduleAdoption } from '../../domain/timeline/scheduleAdoption.ts';
import { mediaHashesIn } from '../../domain/images/imageText.ts';
import { copyImagesToWorkspace } from './moveImages.ts';
import { StoreClientError } from '../access/storeErrors.ts';
import { useMergedMembers } from './useTeamAccounts.ts';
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
  /** The open document's id in the store. */
  docId: string;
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
  /** What the document is called, for links to its items. */
  documentMetaStore: Pick<DocumentMetaStore, 'getSnapshot'>;
  /** The team in use, for the text a new ticket starts with. */
  teamStore: TeamStore;
  /** Members of it who were merged into others. */
  mergedMembers: ReadonlyMap<string, string>;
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

/** What a document can do with its workspace's tickets, epics and objectives. */
export interface WorkspaceTickets {
  workspaceName: string;
  /** Whether they can be changed now: not by a viewer, nor out of reach
   * of the store. */
  editable: boolean;
  /** Everything the workspace has, to choose from. */
  items: RequirementsStore;
  /** Moves the document's items to the workspace. Old and new id of each. */
  promote(ids: string[]): Promise<Promotion[]>;
  /** Gives the document a copy of workspace items, to plan and link to. */
  reference(ids: string[]): string[];
  /** A new item of the workspace's, which the document then has a copy of. */
  create(typeId: string, title?: string): Promise<string | null>;
}

const ANNOUNCE_EVERY_MS = 6000;
/** How long after a change the document's copies are brought up to date. */
const COPY_REFRESH_MS = 1500;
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
    docId,
    workspace,
    doc,
    documentReady,
    documentSynced,
    documentProgramIncrementsStore,
    documentMilestonesStore,
    rawDocumentRequirementsStore,
    documentMetaStore,
    teamStore,
    mergedMembers,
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
      history: client.workspaceWorkHistory(workspaceId),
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
  // The workspace's work can be changed - its items whether or not this
  // document plans against its schedule yet.
  const workEditable = work !== null && !readOnly && synced;
  const workUndo = useMemo(
    () => (work && workEditable ? undoControllerFor(work.doc) : null),
    [work, workEditable],
  );
  useMergedMembers(mergedMembers, work?.requirements ?? null, workEditable);
  const scheduleUndo = editable ? workUndo : null;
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

  // --- The workspace's own tickets and epics --------------------------------
  const refusedItem = useCallback(
    () =>
      sparingly(() =>
        readOnly
          ? showToast(
              'This ticket is view only',
              'info',
              `It belongs to ${workspaceName ?? 'the workspace'}, where you can view but not change things. An owner of the workspace can make you an editor.`,
            )
          : showToast(
              'This ticket cannot be changed right now',
              'info',
              `It belongs to ${workspaceName ?? 'the workspace'}, whose store cannot be reached. What you see is what this document last knew of it.`,
            ),
      ),
    [sparingly, readOnly, workspaceName, showToast],
  );
  const documentIdentity = useMemo<DocumentIdentity>(
    () => ({ docId, title: () => documentMetaStore.getSnapshot().title }),
    [docId, documentMetaStore],
  );
  const workspaceItems = useMemo<WorkspaceItemsSource>(
    () => ({
      store: work
        ? workUndo
          ? undoableStore(work.requirements, workUndo)
          : work.requirements
        : null,
      document: documentIdentity,
      current: synced,
      editable: workEditable,
      onRefused: refusedItem,
    }),
    [work, workUndo, documentIdentity, synced, workEditable, refusedItem],
  );

  // The document's copies are kept to what the workspace says, so that
  // what it shows without the store is what was last known. A moment after
  // a change, and only where a copy is behind. Links between two workspace
  // items that the document still holds go to the workspace.
  useEffect(() => {
    if (!work || !workEditable || !documentSynced) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer !== null) return;
      timer = setTimeout(
        () => {
          timer = null;
          refreshWorkspaceCopies(rawDocumentRequirementsStore, work.requirements);
          moveWorkspaceLinks(rawDocumentRequirementsStore, work.requirements);
        },
        COPY_REFRESH_MS + Math.random() * COPY_REFRESH_MS,
      );
    };
    soon();
    const stop = work.requirements.subscribe(soon);
    return () => {
      stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [work, workEditable, documentSynced, rawDocumentRequirementsStore]);

  const takeIds = useCallback(
    (count: number) => {
      if (!client || !workspaceId) return Promise.reject(new Error('No workspace.'));
      return client.takeWorkIds(workspaceId, count);
    },
    [client, workspaceId],
  );
  const workspaceTickets = useMemo<WorkspaceTickets | null>(() => {
    if (!work || !client || !workspaceId || !workspaceName) return null;
    const failed = (what: string, error: unknown) => {
      // One that answered was reached: what it said is what helps.
      const refused =
        error instanceof StoreClientError && (error.status ?? 0) >= 400 && error.status! < 500;
      showToast(
        what,
        'error',
        refused
          ? `The store of ${workspaceName} refused: ${error.message} Nothing was changed.`
          : `The store of ${workspaceName} could not be reached. Nothing was changed; try again.`,
      );
    };
    return {
      workspaceName,
      editable: workEditable,
      items: work.requirements,
      async promote(ids) {
        if (!workEditable) {
          refusedItem();
          return [];
        }
        try {
          const promoted = await promoteItems({
            ids,
            document: rawDocumentRequirementsStore,
            work: work.requirements,
            source: documentIdentity,
            takeIds,
            // What was said about them goes first: if it cannot, they stay.
            beforeCommit: async (planned) => {
              const moving = new Set(planned.map((p) => p.from));
              const { items } = rawDocumentRequirementsStore.getSnapshot();
              const { items: comments } = await client.comments(docId);
              await copyImagesToWorkspace(
                client,
                doc,
                docId,
                workspaceId,
                mediaHashesIn(
                  JSON.stringify([
                    items.filter((item) => moving.has(item.id)),
                    (comments ?? []).filter((comment) =>
                      moving.has(String((comment as { itemId?: unknown }).itemId)),
                    ),
                  ]),
                ),
              );
              await client.moveCommentsToWorkspace(workspaceId, docId, [...planned]);
            },
          });
          // Comments kept in the document itself follow the copy.
          for (const { from, to } of promoted) rawDocumentRequirementsStore.moveComments(from, to);
          if (promoted.length === 1) {
            showToast(
              `${promoted[0].from} is now ${promoted[0].to}`,
              'success',
              `It belongs to ${workspaceName}, and any document there can plan it.`,
            );
          } else if (promoted.length > 1) {
            showToast(
              `${promoted.length} items moved to ${workspaceName}`,
              'success',
              `They have new ids, ${promoted[0].to} to ${promoted[promoted.length - 1].to}. Their old ids still find them.`,
            );
          }
          return promoted;
        } catch (error) {
          failed('Nothing was moved to the workspace', error);
          return [];
        }
      },
      reference(ids) {
        return referenceWorkspaceItems(ids, rawDocumentRequirementsStore, work.requirements);
      },
      async create(typeId, title) {
        if (!workEditable) {
          refusedItem();
          return null;
        }
        try {
          const id = await createWorkspaceItem({
            work: work.requirements,
            typeId,
            title,
            body: defaultTemplateFor(
              teamStore.getSnapshot().settings.itemTemplates ?? [],
              work.requirements.getSnapshot().itemTypes.find((type) => type.id === typeId),
            )?.body,
            takeIds,
          });
          if (id) referenceWorkspaceItems([id], rawDocumentRequirementsStore, work.requirements);
          return id;
        } catch (error) {
          failed('The ticket was not created', error);
          return null;
        }
      },
    };
  }, [
    work,
    client,
    workspaceId,
    workspaceName,
    workEditable,
    doc,
    docId,
    documentIdentity,
    rawDocumentRequirementsStore,
    teamStore,
    takeIds,
    refusedItem,
    showToast,
  ]);

  const scheduleOrigin: PlanOrigin = usesWorkspace ? 'workspace' : 'document';
  return {
    /** The workspace's own items, to lay over the document's copies. */
    workspaceItems,
    /** Promoting, adding and creating workspace items; null outside a
     * workspace. */
    workspaceTickets,
    /** Undo for anything changed in the workspace's work. */
    workUndo,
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
