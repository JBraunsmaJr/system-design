/**
 * A workspace's work: the schedule every document in it plans against, and
 * the tickets and epics that belong to the workspace and not to one
 * document (docs/workspace-ticketing.md).
 *
 * Held once by the workspace (store/src/v2/workRoutes.ts) as a CRDT
 * document with the same collections a document keeps its own plan in, so
 * the stores over it are the ones a document has: two people editing one
 * sprint or one ticket merge, and what happens to a ticket is recorded in
 * its history exactly as it is in a document.
 *
 * Unlike the team, it is not for working on while the store is out of
 * reach. This browser keeps a copy so the plan shows at once, but the copy
 * is only to read until the store has answered (isSynced): the caller hands
 * out read-only stores before then.
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import { createDocumentSync, type DocumentLog } from '../sync/documentSync.ts';
import {
  attachPersistence,
  createNullPersistence,
  type DocPersistence,
} from '../sync/persistence.ts';
import type { MilestonesStore } from '../stores/milestonesStore.ts';
import type { ProgramIncrementsStore } from '../stores/programIncrementsStore.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import { createYjsScrumStore, type ScrumStore } from '../stores/scrumStore.ts';
import { openWorkHistory, type WorkHistoryApi, withStoreHistory } from './workHistory.ts';
import { createYjsMilestonesStore, seedYjsMilestonesDoc } from '../stores/yjsMilestonesStore.ts';
import {
  createYjsProgramIncrementsStore,
  seedYjsProgramIncrementsDoc,
} from '../stores/yjsProgramIncrementsStore.ts';
import {
  createYjsRequirementsStore,
  seedBuiltInTypesIfEmpty,
  topUpBuiltInTypes,
  topUpSecurityType,
} from '../stores/yjsRequirementsStore.ts';
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { RequirementItem } from '../../domain/requirements/requirementsTypes.ts';
import {
  planScheduleAdoption,
  type ScheduleAdoption,
} from '../../domain/timeline/scheduleAdoption.ts';

/** Where this browser keeps its copy of a workspace's work. */
export function workspaceWorkStorageKey(workspaceId: string): string {
  return `system-design:workspace-work:${workspaceId}`;
}

export interface WorkspaceWork {
  workspaceId: string;
  doc: Y.Doc;
  programIncrements: ProgramIncrementsStore;
  milestones: MilestonesStore;
  /** The workspace's own tickets and epics. */
  requirements: RequirementsStore;
  /** Who has gone in today's scrum, and the team's notes. */
  scrum: ScrumStore;
  /** Whether the store has answered: only then may it be changed. */
  isSynced(): boolean;
  /** The store has no work for this workspace to give: it predates
   * workspace work, or this person is no longer in the workspace. The
   * document then plans against its own schedule. */
  isUnavailable(): boolean;
  subscribe(listener: () => void): () => void;
  flushOnExit(): void;
  close(): Promise<void>;
}

export interface OpenWorkspaceWorkOptions {
  workspaceId: string;
  log: DocumentLog;
  /** The store's record of what happens to the items. Left out, the
   * editor records it in the items, as it does in a document. */
  history?: WorkHistoryApi;
  readOnly: boolean;
  /** Off for tests. */
  persist?: boolean;
  createPersistence?: (doc: Y.Doc, key: string) => DocPersistence;
  retryMs?: number;
  pollMs?: number;
  debounceMs?: number;
  longPollSeconds?: number;
}

export function openWorkspaceWork(options: OpenWorkspaceWorkOptions): WorkspaceWork {
  const { workspaceId, log, readOnly } = options;
  const retryMs = options.retryMs ?? 5000;
  const doc = new Y.Doc();
  const persistence =
    options.persist === false
      ? createNullPersistence(doc)
      : (options.createPersistence ?? ((d, k) => attachPersistence(d, k)))(
          doc,
          workspaceWorkStorageKey(workspaceId),
        );
  const programIncrements = createYjsProgramIncrementsStore(doc);
  const milestones = createYjsMilestonesStore(doc);
  const scrum = createYjsScrumStore(doc);
  const history = options.history
    ? openWorkHistory(options.history, {
        waitSeconds: options.longPollSeconds,
        retryMs,
      })
    : null;
  const items = createYjsRequirementsStore(doc, {
    // Where the store keeps the record, this browser does not write one.
    recordsHistory: () => !history?.recorded(),
  });
  const requirements = history ? withStoreHistory(items, history) : items;
  const sync = createDocumentSync({
    log,
    doc,
    readOnly,
    pollMs: options.pollMs,
    debounceMs: options.debounceMs ?? 250,
    sendOutstandingOnStart: true,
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
      await persistence.whenSynced;
      await sync.start();
      // Known before anything can be changed: who records the history.
      await history?.start();
    } catch (error) {
      if (closed) return;
      if (error instanceof StoreClientError && error.status === 404) {
        unavailable = true;
        for (const listener of listeners) listener();
        return;
      }
      retry = setTimeout(() => void start(), retryMs);
      return;
    }
    if (closed) {
      sync.stop();
      return;
    }
    // Only now, with what the store holds in hand, and only by someone who
    // may write: the item types a ticket or an epic needs to exist.
    if (!readOnly) seedBuiltInTypesIfEmpty(doc);
    // A workspace made before a built-in type existed (Bug) gains it here.
    // Synced by now, so an empty replica is never written to.
    if (!readOnly) {
      topUpBuiltInTypes(doc);
      topUpSecurityType(doc);
    }
    synced = true;
    for (const listener of listeners) listener();
  };
  void start();

  return {
    workspaceId,
    doc,
    programIncrements,
    milestones,
    requirements,
    scrum,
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
      if (synced) sync.flushOnExit();
      sync.stop();
      programIncrements.destroy();
      milestones.destroy();
      scrum.destroy();
      history?.close();
      requirements.destroy();
      await persistence.destroy();
    },
  };
}

interface LiveWork {
  work: WorkspaceWork;
  holders: number;
}

const live = new Map<string, LiveWork>();

/** openWorkspaceWork, shared: see acquireWorkspaceTeam for why. */
export function acquireWorkspaceWork(options: OpenWorkspaceWorkOptions): {
  work: WorkspaceWork;
  release(): void;
} {
  const key = `${options.workspaceId}|${options.readOnly ? 'read' : 'write'}`;
  let entry = live.get(key);
  if (!entry) {
    entry = { work: openWorkspaceWork(options), holders: 0 };
    live.set(key, entry);
  }
  entry.holders += 1;
  const held = entry;
  let released = false;
  return {
    work: held.work,
    release() {
      if (released) return;
      released = true;
      held.holders -= 1;
      setTimeout(() => {
        if (held.holders > 0 || live.get(key) !== held) return;
        live.delete(key);
        void held.work.close();
      }, 0);
    },
  };
}

/**
 * In the document: the workspaces whose schedule this document now plans
 * against, so that bringing its own schedule across happens once, and is
 * the same answer for everyone who opens it.
 */
export const WORKSPACE_SCHEDULE_ADOPTED_MAP = 'workspaceScheduleAdopted';

export const hasAdoptedSchedule = (doc: Y.Doc, workspaceId: string): boolean =>
  doc.getMap<boolean>(WORKSPACE_SCHEDULE_ADOPTED_MAP).get(workspaceId) === true;

export interface DocumentSchedule {
  programIncrements: ProgramIncrement[];
  milestones: Milestone[];
  items: readonly Pick<RequirementItem, 'id' | 'sprintId'>[];
}

export type ScheduleAdoptionResult =
  /** Already done, on an earlier visit or by someone else. */
  | { outcome: 'already' }
  /** Done now. What came across, and how many tickets changed sprint id. */
  | { outcome: 'adopted'; programIncrements: number; milestones: number; rematched: number }
  /** Someone has to say where tickets go (finishScheduleAdoption). Until
   * then the document plans against its own schedule. */
  | { outcome: 'needs-placing'; adoption: ScheduleAdoption };

/**
 * Brings the schedule a document was carrying into its workspace's, the
 * first time the document is opened there by someone who may change it
 * (scheduleAdoption.ts says what that takes).
 *
 * The caller must know both sides are current: the document's own content
 * has loaded and the workspace's work has arrived from the store. The
 * document keeps its own schedule; it is what it falls back to outside a
 * workspace.
 */
export function adoptDocumentSchedule(
  doc: Y.Doc,
  schedule: DocumentSchedule,
  work: WorkspaceWork,
  remapSprints: (map: Record<string, string | null>) => void,
): ScheduleAdoptionResult {
  if (hasAdoptedSchedule(doc, work.workspaceId)) return { outcome: 'already' };
  const adoption = planScheduleAdoption(
    schedule.programIncrements,
    work.programIncrements.getSnapshot(),
    schedule.items,
  );
  if (adoption.toPlace.length > 0) return { outcome: 'needs-placing', adoption };
  return finishScheduleAdoption(doc, schedule, work, adoption, {}, remapSprints);
}

/**
 * Carries an adoption out: the document's program increments move in when
 * the workspace had none, its markers are added, and its tickets' sprints
 * take the workspace's ids - the ones matched by date, and the ones
 * `placed` gives for the rest (null leaves those tickets unscheduled).
 */
export function finishScheduleAdoption(
  doc: Y.Doc,
  schedule: DocumentSchedule,
  work: WorkspaceWork,
  adoption: ScheduleAdoption,
  placed: Readonly<Record<string, string | null>>,
  remapSprints: (map: Record<string, string | null>) => void,
): ScheduleAdoptionResult {
  const before = {
    programIncrements: work.programIncrements.getSnapshot().length,
    milestones: work.milestones.getSnapshot().length,
  };
  if (adoption.moveIn) seedYjsProgramIncrementsDoc(work.doc, schedule.programIncrements);
  seedYjsMilestonesDoc(work.doc, schedule.milestones);
  const map: Record<string, string | null> = { ...adoption.matched };
  for (const sprint of adoption.toPlace) map[sprint.sprintId] = placed[sprint.sprintId] ?? null;
  const rematched = schedule.items.filter(
    (item) => item.sprintId !== undefined && item.sprintId in map,
  ).length;
  if (rematched > 0) remapSprints(map);
  doc.getMap<boolean>(WORKSPACE_SCHEDULE_ADOPTED_MAP).set(work.workspaceId, true);
  return {
    outcome: 'adopted',
    programIncrements: work.programIncrements.getSnapshot().length - before.programIncrements,
    milestones: work.milestones.getSnapshot().length - before.milestones,
    rematched,
  };
}
