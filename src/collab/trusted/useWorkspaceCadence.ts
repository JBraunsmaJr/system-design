/**
 * Which cadence the open document plans against: its workspace's, once it
 * has adopted it, and otherwise its own.
 *
 * See workspaceCadence.ts for what a workspace's cadence is, and
 * documentCadence.ts for what adopting it means. This hook opens the
 * workspace's cadence while the document is in a workspace, decides which
 * of the two the editor reads and writes, moves a document onto the
 * workspace's the first time someone who may change it opens it there -
 * asking first when that would change what its items name - and keeps the
 * document's copy in step.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import type { ToastType } from '../../common/components/toast/Toast';
import {
  planCadenceAdoption,
  type CadenceAdoptionPlan,
} from '../../domain/timeline/cadenceAdoption.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { ProgramIncrementsStore } from '../stores/programIncrementsStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import type { DemosStore } from '../stores/yjsDemosStore.ts';
import {
  applyCadenceAdoption,
  composeMilestones,
  copiedCadenceSeq,
  hasAdoptedCadence,
  markCadenceAdopted,
  mirrorCadence,
  onCadenceAdoptionChange,
  readOnlyCadenceStore,
  recordCopiedCadenceSeq,
} from './documentCadence.ts';
import { createTrustedStoreClient } from './trustedStoreClient.ts';
import {
  acquireWorkspaceCadence,
  type CadenceApi,
  type CadenceRefusal,
  type WorkspaceCadence,
} from './workspaceCadence.ts';

export interface UseWorkspaceCadenceOptions {
  /** Null when there is no trusted store: the document's own cadence is used. */
  storeUrl: string | null;
  /** The open document, and the promise that its stored content has loaded. */
  doc: Y.Doc;
  documentReady: Promise<void>;
  /** The document's own increments and milestones as the editor uses them
   * (wrapped for undo), and what they hold. */
  documentProgramIncrementsStore: ProgramIncrementsStore;
  documentProgramIncrements: ProgramIncrement[];
  documentMilestonesStore: MilestonesStore;
  documentMilestones: Milestone[];
  /** The document's own stores, unwrapped: what this hook writes is not a
   * step in the document's undo history. */
  raw: {
    programIncrements: ProgramIncrementsStore;
    milestones: MilestonesStore;
    requirements: RequirementsStore;
    demos: DemosStore;
  };
  /** From useWorkspaceTeam: the workspace the document is taken to be in, ... */
  workspaceId: string | null;
  workspaceName: string | null;
  /** ... whether this person may only view it, ... */
  readOnly: boolean;
  /** ... the workspace the store has confirmed it is in, ... */
  confirmedWorkspaceId: string | null;
  /** ... and whether the document's content from the store has arrived. */
  documentSynced: boolean;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
  /** Injected for tests. */
  api?: CadenceApi;
}

/** Whose cadence the editor is showing, for the Plan pages to say. */
export interface CadenceScope {
  workspaceName: string;
  /** This person may see the cadence but not change it. */
  readOnly: boolean;
  /** The store cannot be reached, so nobody can change it from here. */
  offline: boolean;
}

/** A document that has a cadence of its own, waiting for someone to say it
 * may be moved onto its workspace's. */
export interface PendingCadenceAdoption {
  workspaceName: string;
  plan: CadenceAdoptionPlan;
  /** Moves it. Resolves to whether it was done. */
  adopt(): boolean;
}

/** A refused change is announced no more often than this. */
const ANNOUNCE_EVERY_MS = 6000;
/** How long the cadence is left to settle before the document's copy is
 * brought up to it: a name being typed is one copy, not one per letter. */
const COPY_AFTER_MS = 1000;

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
 * render, so it adds no component. Its subscriptions re-render App when the
 * cadence changes, exactly as the document's own did. Callers destructure
 * the result and depend on its members, never on the returned object.
 */
export function useWorkspaceCadence(options: UseWorkspaceCadenceOptions) {
  const {
    storeUrl,
    doc,
    documentReady,
    documentProgramIncrementsStore,
    documentProgramIncrements,
    documentMilestonesStore,
    documentMilestones,
    raw,
    workspaceId,
    workspaceName,
    readOnly,
    confirmedWorkspaceId,
    documentSynced,
    showToast,
  } = options;
  const [api] = useState<CadenceApi | null>(
    () => options.api ?? (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
  );

  const [sparingly] = useState(() => atMostEvery(ANNOUNCE_EVERY_MS));
  const onRefused = useCallback(
    (why: CadenceRefusal, message?: string) =>
      sparingly(() => {
        const where = workspaceName ?? 'this workspace';
        if (why === 'view-only') {
          showToast(
            'This plan is view only',
            'info',
            `You can see the sprints and milestones of ${where} but not change them. An owner of the workspace can make you an editor.`,
          );
        } else if (why === 'offline') {
          showToast(
            'That needs a connection',
            'info',
            `The sprints and milestones belong to ${where}, and can be changed only while its store can be reached.`,
          );
        } else {
          showToast(
            'That change was not kept',
            'error',
            message ?? `The store of ${where} did not accept it.`,
          );
        }
      }),
    [workspaceName, showToast, sparingly],
  );
  // Read at the time of a refusal, so that a new name does not reopen the
  // cadence.
  const onRefusedRef = useRef(onRefused);
  useEffect(() => {
    onRefusedRef.current = onRefused;
  }, [onRefused]);

  // The workspace's cadence, while the document is in one.
  const [opened, setOpened] = useState<WorkspaceCadence | null>(null);
  useEffect(() => {
    if (!api || !workspaceId) return;
    const held = acquireWorkspaceCadence({
      workspaceId,
      api,
      readOnly,
      onRefused: (why, message) => onRefusedRef.current(why, message),
    });
    // A task later rather than here, so that opening the cadence is not a
    // second render inside the one that asked for it.
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened(held.cadence);
    });
    return () => {
      canceled = true;
      setOpened(null);
      held.release();
    };
  }, [api, workspaceId, readOnly]);

  // A store with no cadence to give leaves the document with its own,
  // exactly as if it were in no workspace.
  const unavailable = useSyncExternalStore(
    opened ? opened.subscribe : neverChanges,
    opened ? opened.isUnavailable : no,
  );
  const cadence = unavailable ? null : opened;
  const synced = useSyncExternalStore(
    cadence ? cadence.subscribe : neverChanges,
    cadence ? cadence.isSynced : no,
  );
  const online = useSyncExternalStore(
    cadence ? cadence.subscribe : neverChanges,
    cadence ? cadence.isOnline : no,
  );
  const workspaceIncrements = useSyncExternalStore(
    cadence ? cadence.programIncrements.subscribe : neverChanges,
    cadence ? cadence.programIncrements.getSnapshot : () => null,
  );
  const workspaceMilestones = useSyncExternalStore(
    cadence ? cadence.milestones.subscribe : neverChanges,
    cadence ? cadence.milestones.getSnapshot : () => null,
  );

  // Whether the document has adopted the cadence of the workspace it is in.
  const subscribeAdoption = useCallback(
    (listener: () => void) => onCadenceAdoptionChange(doc, listener),
    [doc],
  );
  const adopted = useSyncExternalStore(subscribeAdoption, () =>
    workspaceId ? hasAdoptedCadence(doc, workspaceId) : false,
  );

  const shared = cadence !== null && adopted;
  // Something to show: the store has answered, or this browser remembers
  // what it said. Until then the document's copy is shown, to read.
  const hasContent = shared && (synced || cadence.hasContent());

  const refuseOffline = useCallback(() => onRefused('offline'), [onRefused]);
  const programIncrementsStore = useMemo<ProgramIncrementsStore>(() => {
    if (!shared) return documentProgramIncrementsStore;
    if (!hasContent) return readOnlyCadenceStore(raw.programIncrements, refuseOffline);
    return cadence.programIncrements;
  }, [shared, hasContent, cadence, documentProgramIncrementsStore, raw, refuseOffline]);
  const milestonesStore = useMemo<MilestonesStore>(() => {
    if (!shared) return documentMilestonesStore;
    if (!hasContent) return readOnlyCadenceStore(raw.milestones, refuseOffline);
    return composeMilestones(cadence.milestones, documentMilestonesStore, doc);
  }, [shared, hasContent, cadence, documentMilestonesStore, raw, doc, refuseOffline]);
  const programIncrementsSnapshot = useSyncExternalStore(
    programIncrementsStore.subscribe,
    programIncrementsStore.getSnapshot,
  );
  const milestonesSnapshot = useSyncExternalStore(
    milestonesStore.subscribe,
    milestonesStore.getSnapshot,
  );

  // --- Adopting ------------------------------------------------------------
  // Only once both sides are known to be current, only for the workspace
  // the store has confirmed, and only by someone who may change both.
  const mayAdopt =
    cadence !== null &&
    !readOnly &&
    synced &&
    online &&
    documentSynced &&
    cadence.workspaceId === confirmedWorkspaceId &&
    !adopted;
  const [documentLoaded, setDocumentLoaded] = useState<Y.Doc | null>(null);
  useEffect(() => {
    let canceled = false;
    void documentReady.then(() => {
      if (!canceled) setDocumentLoaded(doc);
    });
    return () => {
      canceled = true;
    };
  }, [doc, documentReady]);
  const loaded = documentLoaded === doc;

  const plan = useMemo(() => {
    if (!mayAdopt || !loaded || !workspaceIncrements || !workspaceMilestones) return null;
    return planCadenceAdoption(
      {
        increments: documentProgramIncrements,
        milestones: documentMilestones,
        items: raw.requirements.getSnapshot().items,
      },
      { increments: workspaceIncrements, milestones: workspaceMilestones },
    );
  }, [
    mayAdopt,
    loaded,
    workspaceIncrements,
    workspaceMilestones,
    documentProgramIncrements,
    documentMilestones,
    raw,
  ]);

  const seeding = useRef(false);
  useEffect(() => {
    if (!plan || !cadence) return;
    const workspaceIsEmpty =
      (workspaceIncrements?.length ?? 0) === 0 && (workspaceMilestones?.length ?? 0) === 0;
    const documentIsEmpty =
      documentProgramIncrements.length === 0 && documentMilestones.length === 0;
    if (workspaceIsEmpty && !documentIsEmpty) {
      // The first document here: its cadence becomes the workspace's, under
      // the ids it has, so nothing its items name changes.
      if (seeding.current) return;
      seeding.current = true;
      void cadence
        .seed({ increments: documentProgramIncrements, milestones: documentMilestones })
        .then((seeded) => {
          // Someone else's document got there first: the cadence now holds
          // theirs, and this effect runs again against it.
          if (!seeded) return;
          markCadenceAdopted(doc, cadence.workspaceId);
          showToast(
            'Sprints and milestones moved to the workspace',
            'info',
            `This document's program increments and milestones are now the ones every document in ${workspaceName ?? 'the workspace'} plans against.`,
          );
        })
        .catch(() => {
          // Unreachable: asked again the next time this runs.
        })
        .finally(() => {
          seeding.current = false;
        });
      return;
    }
    // Nothing the document names would change: no one needs asking.
    if (plan.trivial) markCadenceAdopted(doc, cadence.workspaceId);
  }, [
    plan,
    cadence,
    workspaceIncrements,
    workspaceMilestones,
    documentProgramIncrements,
    documentMilestones,
    doc,
    workspaceName,
    showToast,
  ]);

  const adopt = useCallback((): boolean => {
    if (!cadence || !cadence.isOnline() || hasAdoptedCadence(doc, cadence.workspaceId)) {
      if (cadence && !cadence.isOnline()) onRefusedRef.current('offline');
      return false;
    }
    // Planned again now, from what both hold at this moment.
    const current = planCadenceAdoption(
      {
        increments: raw.programIncrements.getSnapshot(),
        milestones: raw.milestones.getSnapshot(),
        items: raw.requirements.getSnapshot().items,
      },
      {
        increments: cadence.programIncrements.getSnapshot(),
        milestones: cadence.milestones.getSnapshot(),
      },
    );
    cadence.addMilestonesKeepingIds(current.milestonesToAdd);
    applyCadenceAdoption({
      doc,
      plan: current,
      workspaceMilestones: cadence.milestones.getSnapshot(),
      requirements: raw.requirements,
      milestones: raw.milestones,
      demos: raw.demos,
    });
    markCadenceAdopted(doc, cadence.workspaceId);
    return true;
  }, [cadence, doc, raw]);

  const pendingAdoption = useMemo<PendingCadenceAdoption | null>(() => {
    if (!plan || plan.trivial || !workspaceIncrements || !workspaceMilestones) return null;
    // An empty workspace is seeded, not asked about.
    if (workspaceIncrements.length === 0 && workspaceMilestones.length === 0) return null;
    return { workspaceName: workspaceName ?? 'the workspace', plan, adopt };
  }, [plan, workspaceIncrements, workspaceMilestones, workspaceName, adopt]);

  // --- The document's copy -------------------------------------------------
  useEffect(() => {
    if (!shared || !cadence || readOnly || !synced || !documentSynced || !loaded) return;
    if (cadence.workspaceId !== confirmedWorkspaceId) return;
    if (!workspaceIncrements || !workspaceMilestones) return;
    const timer = setTimeout(() => {
      // What the store holds, not a change still on its way to it; and not
      // if someone else has already brought the copy further than this.
      if (!cadence.isSettled()) return;
      const seq = cadence.seq();
      if (seq < copiedCadenceSeq(doc, cadence.workspaceId)) return;
      doc.transact(() => {
        mirrorCadence(
          doc,
          { programIncrements: raw.programIncrements, milestones: raw.milestones },
          {
            increments: cadence.programIncrements.getSnapshot(),
            milestones: cadence.milestones.getSnapshot(),
          },
        );
        recordCopiedCadenceSeq(doc, cadence.workspaceId, seq);
      });
    }, COPY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [
    shared,
    cadence,
    readOnly,
    synced,
    documentSynced,
    loaded,
    confirmedWorkspaceId,
    workspaceIncrements,
    workspaceMilestones,
    // The copy itself: put right again if something else changed it.
    documentProgramIncrements,
    documentMilestones,
    doc,
    raw,
  ]);

  const cadenceScope = useMemo<CadenceScope | null>(
    () =>
      shared && workspaceName !== null
        ? { workspaceName, readOnly, offline: !readOnly && !online }
        : null,
    [shared, workspaceName, readOnly, online],
  );

  return {
    programIncrementsStore,
    programIncrementsSnapshot,
    milestonesStore,
    milestonesSnapshot,
    cadenceScope,
    pendingAdoption,
  };
}
