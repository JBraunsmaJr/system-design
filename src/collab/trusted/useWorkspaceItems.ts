/**
 * The open document's official work items: promoting its plan, and keeping
 * the items it has promoted in step with the workspace
 * (docs/workspace-plan.md).
 *
 * See documentItems.ts for what promotion does to a document and
 * workspaceItems.ts for how the workspace's items are followed. This hook
 * follows the workspace's items while the document is in a workspace; hands
 * the views an item store in which a change to an official item goes to the
 * workspace instead of staying in the document; brings the document's
 * copies up to the workspace's; and offers promotion.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import type { ToastType } from '../../common/components/toast/Toast';
import {
  buildPromotion,
  draftsOf,
  withDraftAncestors,
} from '../../domain/requirements/promotion.ts';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes.ts';
import { StoreClientError } from '../access/storeErrors.ts';
import type { RequirementsStore } from '../stores/requirementsStore.ts';
import {
  applyPromotion,
  copiedItemSeq,
  itemKeys,
  mirrorOfficialItems,
  onPromotionChange,
  promotionOf,
} from './documentItems.ts';
import { createOfficialItemSource, type OfficialItemSource } from './officialItemSource.ts';
import { routeOfficialItems } from './officialItemsStore.ts';
import { createTrustedStoreClient } from './trustedStoreClient.ts';
import {
  acquireWorkspaceItems,
  type WorkItemsApi,
  type WorkItemsRefusal,
  type WorkspaceItems,
} from './workspaceItems.ts';

export interface UseWorkspaceItemsOptions {
  /** Null when there is no trusted store. */
  storeUrl: string | null;
  docId: string;
  doc: Y.Doc;
  documentReady: Promise<void>;
  /** The item store the views would otherwise be given, ... */
  requirementsStore: RequirementsStore;
  /** ... what it holds, ... */
  requirements: RequirementsDocument;
  /** ... and the document's own, unwrapped: what this hook writes to the
   * document's copies is not a step in its undo history. */
  rawRequirementsStore: RequirementsStore;
  /** The workspace the store has confirmed the document is in, this
   * person's role there, and its name. */
  workspace: { workspaceId: string; name: string; role: string } | null;
  /** Whether the document's content from the store has arrived. */
  documentSynced: boolean;
  /** Whether the document plans against the workspace's cadence, which
   * promotion needs: an official item names the workspace's sprints. */
  cadenceAdopted: boolean;
  /** Takes an item's comments to its new id (useItemComments): those kept
   * in the document itself, which the store cannot move. */
  moveItemComments: (fromItemId: string, toItemId: string) => void;
  /** Told once the store has moved comments to the workspace, so that
   * whoever shows comments reads them again. Must be stable. */
  onCommentsAdopted?: () => void;
  /** Must be stable. */
  showToast: (message: string, type?: ToastType, description?: string) => void;
  /** Injected for tests. */
  api?: WorkItemsApi;
}

/** Why the plan cannot be promoted right now. */
export type PromotionBlock = 'view-only' | 'offline' | 'cadence' | 'key';

/** What the Plan tab shows about promotion. Null where there is none to
 * offer: no store, no workspace, or a store that predates it. */
export interface PlanPromotion {
  workspaceName: string;
  /** The KEY of the workspace's ids, or null before an owner chooses it. */
  key: string | null;
  /** Whether this person may choose it. */
  canSetKey: boolean;
  /** Whether the document has been promoted: some of its items are official. */
  promoted: boolean;
  /** The items a promotion would make official now. In a promoted document
   * these are its drafts. */
  drafts: RequirementItem[];
  /** Null when promotion can go ahead. */
  blocked: PromotionBlock | null;
  setKey(key: string): Promise<string | null>;
  /**
   * Promotes every draft, or only `itemIds` with the draft epics above
   * them. Resolves to how many became official, or null if it did not go
   * through (the person has been told why).
   */
  promote(itemIds?: string[]): Promise<number | null>;
}

/** What an item's draft marker needs, in a document that has been
 * promoted. Null in one that has not: nothing there is a draft yet. */
export interface ItemPromotion {
  canPromote: boolean;
  promote(itemIds: string[]): Promise<number | null>;
}

const ANNOUNCE_EVERY_MS = 6000;
const COPY_AFTER_MS = 800;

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
const zero = () => 0;

/**
 * Performance contract (see src/app/README.md): this hook runs inside App's
 * render and adds no component. Callers destructure the result and depend
 * on its members.
 */
export function useWorkspaceItems(options: UseWorkspaceItemsOptions) {
  const {
    storeUrl,
    docId,
    doc,
    documentReady,
    requirementsStore,
    requirements,
    rawRequirementsStore,
    workspace,
    documentSynced,
    cadenceAdopted,
    moveItemComments,
    onCommentsAdopted,
    showToast,
  } = options;
  const workspaceId = workspace?.workspaceId ?? null;
  const workspaceName = workspace?.name ?? null;
  const readOnly = !workspace || workspace.role === 'viewer';
  const isOwner = workspace?.role === 'owner';
  const [api] = useState<WorkItemsApi | null>(
    () => options.api ?? (storeUrl ? createTrustedStoreClient({ baseUrl: storeUrl }) : null),
  );

  const [sparingly] = useState(() => atMostEvery(ANNOUNCE_EVERY_MS));
  const onRefused = useCallback(
    (why: WorkItemsRefusal, message?: string) =>
      sparingly(() => {
        const where = workspaceName ?? 'this workspace';
        if (why === 'view-only') {
          showToast(
            'Official items are view only for you',
            'info',
            `You can see the work items of ${where} but not change them. An owner of the workspace can make you an editor.`,
          );
        } else if (why === 'offline') {
          showToast(
            'That needs a connection',
            'info',
            `An official work item belongs to ${where}, and can be changed only while its store can be reached.`,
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
  // The latest of the above, behind one function that never changes: the
  // workspace's items are opened once, not again whenever its name arrives.
  const [refusal] = useState(() => {
    const holder = { told: onRefused };
    return {
      set: (next: typeof onRefused) => void (holder.told = next),
      tell: (why: WorkItemsRefusal, message?: string) => holder.told(why, message),
    };
  });
  useEffect(() => refusal.set(onRefused), [refusal, onRefused]);

  // The workspace's items, while the document is in one.
  const [opened, setOpened] = useState<WorkspaceItems | null>(null);
  useEffect(() => {
    if (!api || !workspaceId) return;
    const held = acquireWorkspaceItems({
      workspaceId,
      api,
      readOnly,
      onRefused: refusal.tell,
    });
    let canceled = false;
    void Promise.resolve().then(() => {
      if (!canceled) setOpened(held.items);
    });
    return () => {
      canceled = true;
      setOpened(null);
      held.release();
    };
  }, [api, workspaceId, readOnly, refusal]);

  const unavailable = useSyncExternalStore(
    opened ? opened.subscribe : neverChanges,
    opened ? opened.isUnavailable : no,
  );
  const items = unavailable ? null : opened;
  const synced = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isSynced : no,
  );
  const online = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isOnline : no,
  );
  const settled = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.isSettled : no,
  );
  const refusals = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.refusals : zero,
  );
  const held = useSyncExternalStore(
    items ? items.subscribe : neverChanges,
    items ? items.getSnapshot : () => null,
  );

  // Whether the document has been promoted into this workspace.
  const subscribePromotion = useCallback(
    (listener: () => void) => onPromotionChange(doc, listener),
    [doc],
  );
  const promotedTo = useSyncExternalStore(
    subscribePromotion,
    () => promotionOf(doc)?.workspaceId ?? null,
  );
  const hasCopies = useMemo(
    () => requirements.items.some((item) => item.officialNumber !== undefined),
    [requirements.items],
  );
  /** Changes to official items go to the workspace: the document is in the
   * one it was promoted into, and that workspace's items can be followed. */
  const routing = items !== null && hasCopies && promotedTo === workspaceId;

  // --- The store the views are given ---------------------------------------
  const store = useMemo<RequirementsStore>(() => {
    if (!routing || !items) return requirementsStore;
    return routeOfficialItems({
      requirementsStore,
      raw: rawRequirementsStore,
      items,
      readOnly,
      workspaceName,
      onRefused: refusal.tell,
      say: (message, description) => showToast(message, 'info', description),
    });
  }, [
    routing,
    items,
    requirementsStore,
    rawRequirementsStore,
    readOnly,
    workspaceName,
    showToast,
    refusal,
  ]);

  // --- The document's copies -----------------------------------------------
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

  useEffect(() => {
    if (!routing || !items || !held || readOnly) return;
    if (!synced || !settled || !documentSynced || !loaded || held.key === null) return;
    const timer = setTimeout(() => {
      // What the store holds, not a change still on its way to it; and not
      // if someone else has already brought the copies further than this.
      if (!items.isSettled()) return;
      const now = items.getSnapshot();
      if (now.key === null || now.seq < copiedItemSeq(doc)) return;
      mirrorOfficialItems(doc, docId, rawRequirementsStore, { ...now, key: now.key });
    }, COPY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [
    routing,
    items,
    held,
    readOnly,
    synced,
    settled,
    documentSynced,
    loaded,
    // A refused change: the copies go back to what the store holds.
    refusals,
    // The copies themselves: put right again if something else changed them.
    requirements.items,
    requirements.relationships,
    doc,
    docId,
    rawRequirementsStore,
  ]);

  // --- Promotion -----------------------------------------------------------
  const drafts = useMemo(() => draftsOf(requirements), [requirements]);
  const key = held?.key ?? null;
  const blocked: PromotionBlock | null = readOnly
    ? 'view-only'
    : !synced || !online || !documentSynced
      ? 'offline'
      : !cadenceAdopted
        ? 'cadence'
        : key === null
          ? 'key'
          : null;

  const setKey = useCallback(
    async (wanted: string): Promise<string | null> => {
      if (!items) return null;
      try {
        return await items.setKey(wanted);
      } catch (error) {
        showToast(
          'The key was not set',
          'error',
          error instanceof Error ? error.message : undefined,
        );
        return null;
      }
    },
    [items, showToast],
  );

  // Asked twice at once, the store answers the same both times: an item is
  // promoted once, whoever asks.
  const promote = useCallback(
    async (itemIds?: string[]): Promise<number | null> => {
      if (!items || !workspaceId) return null;
      const snapshot = rawRequirementsStore.getSnapshot();
      const ids = itemIds
        ? withDraftAncestors(snapshot, itemIds)
        : draftsOf(snapshot).map((item) => item.id);
      if (ids.length === 0) return 0;
      const keys = itemKeys(doc);
      const payload = buildPromotion(snapshot, ids, (id) => keys.get(id), docId);
      try {
        const result = await items.promote(payload);
        // What was said about these items goes to the workspace with them,
        // filed under the ids they have had until now. Not being able to
        // is no reason to undo a promotion: comments left behind stay with
        // the document, under the item's new id, and are still shown.
        const idOf = new Map([...keys].map(([id, storageKey]) => [storageKey, id]));
        const moves = Object.entries(result.numbers).flatMap(([storageKey, number]) => {
          const itemId = idOf.get(storageKey);
          return itemId ? [{ itemId, number }] : [];
        });
        if (api?.adoptItemComments && moves.length > 0) {
          await api
            .adoptItemComments(workspaceId, docId, moves)
            .then((adopted) => {
              if (adopted > 0) onCommentsAdopted?.();
            })
            .catch(() => {});
        }
        const renamed = applyPromotion(doc, {
          workspaceId,
          key: result.key,
          numbers: result.numbers,
          seq: result.seq,
        });
        for (const { from, to } of renamed) moveItemComments(from, to);
        return payload.items.length;
      } catch (error) {
        const offline = error instanceof StoreClientError && error.reason === 'offline';
        showToast(
          offline ? 'Promoting needs a connection' : 'The plan was not promoted',
          offline ? 'info' : 'error',
          offline
            ? 'Nothing was changed. Try again when the workspace can be reached.'
            : error instanceof Error
              ? error.message
              : undefined,
        );
        return null;
      }
    },
    [
      items,
      api,
      workspaceId,
      rawRequirementsStore,
      doc,
      docId,
      moveItemComments,
      onCommentsAdopted,
      showToast,
    ],
  );

  const offered = items !== null && workspaceName !== null && (synced || hasCopies);
  const planPromotion = useMemo<PlanPromotion | null>(
    () =>
      offered
        ? {
            workspaceName: workspaceName!,
            key,
            canSetKey: isOwner,
            promoted: hasCopies,
            drafts,
            blocked,
            setKey,
            promote,
          }
        : null,
    [offered, workspaceName, key, isOwner, hasCopies, drafts, blocked, setKey, promote],
  );

  // What each item's own marker needs. Narrower than the above, so that it
  // does not change with every edit to the document.
  const itemPromotion = useMemo<ItemPromotion | null>(
    () => (offered && hasCopies ? { canPromote: blocked === null, promote } : null),
    [offered, hasCopies, blocked, promote],
  );

  // An official item's history, for whoever opens one.
  const officialItemSource = useMemo<OfficialItemSource | null>(() => {
    if (!routing || !items || !api || !workspaceId) return null;
    const { workItemHistory, mentionablePlanPeople, listDocuments } = api;
    if (!workItemHistory || !mentionablePlanPeople || !listDocuments) return null;
    return createOfficialItemSource({
      api: {
        workItemHistory: (...args) => workItemHistory(...args),
        mentionablePlanPeople: (...args) => mentionablePlanPeople(...args),
        listDocuments: (...args) => listDocuments(...args),
      },
      workspaceId,
      snapshot: items.getSnapshot,
      currentDocId: docId,
      documentUrl: (other) => other,
    });
  }, [routing, items, api, workspaceId, docId]);

  return { requirementsStore: store, planPromotion, itemPromotion, officialItemSource };
}
