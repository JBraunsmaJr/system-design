/**
 * A workspace's own items, for the workspace view, where they are not
 * copies in a document but the items themselves.
 *
 * It is the store a document has (workspaceWork.ts) with what differs about
 * an item of the workspace's:
 *
 *  - Its id comes from the workspace's numbering, which the trusted store
 *    hands out (workRoutes.ts), not from counting what is here. Creating an
 *    item cannot wait for the store, so a few ids are taken ahead of time
 *    (IdPool); one taken and never used leaves a gap, which is allowed - a
 *    number is never given twice, and that is all that is promised.
 *  - Its id does not say its type, so converting it to another type keeps
 *    the id.
 *  - Only work, epics and objectives belong to a workspace (requirements,
 *    decisions, risks and the rest stay in documents), so those are the
 *    types offered.
 */
import { createdEntry } from '../../domain/requirements/itemHistory.ts';
import { PARENT_OF_RELATIONSHIP_TYPE_ID } from '../../domain/requirements/requirementsRegistry.ts';
import type {
  RequirementItem,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes.ts';
import { canBelongToWorkspace } from '../../domain/requirements/workspaceItems.ts';
import type { RequirementsStore } from './requirementsStore.ts';

export interface IdPool {
  /** An id to use now, or null when none is in hand yet. */
  take(): string | null;
  /** How many are in hand. */
  size(): number;
  /** Stops asking the store for more. */
  close(): void;
}

/**
 * Keeps `size` ids in hand, asking for more as they are used. An id is
 * asked for only by someone who may create, and only while the pool is
 * open.
 */
export function createIdPool(
  takeIds: (count: number) => Promise<string[]>,
  size = 3,
  retryMs = 5000,
): IdPool {
  const ids: string[] = [];
  let asking = false;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const fill = () => {
    if (asking || closed || ids.length >= size) return;
    asking = true;
    takeIds(size - ids.length).then(
      (taken) => {
        asking = false;
        if (closed) return;
        ids.push(...taken);
        fill();
      },
      () => {
        asking = false;
        if (closed) return;
        // Out of reach: asked again in a while, and whenever one is wanted.
        retry = setTimeout(() => {
          retry = null;
          fill();
        }, retryMs);
      },
    );
  };
  fill();
  return {
    take() {
      const id = ids.shift() ?? null;
      fill();
      return id;
    },
    size: () => ids.length,
    close() {
      closed = true;
      if (retry) clearTimeout(retry);
    },
  };
}

type Patch = Partial<Omit<RequirementItem, 'id' | 'typeId'>>;

/**
 * `store`, offering only the types a workspace's items can be, work first. A type something already here uses is kept whatever
 * it is.
 */
export function onlyWorkTypes(store: RequirementsStore): RequirementsStore {
  let seen: RequirementsDocument | null = null;
  let shown: RequirementsDocument | null = null;
  return {
    ...store,
    getSnapshot() {
      const doc = store.getSnapshot();
      if (shown && doc === seen) return shown;
      seen = doc;
      const used = new Set(doc.items.map((item) => item.typeId));
      const itemTypes = doc.itemTypes.filter(
        (type) => canBelongToWorkspace(type) || used.has(type.id),
      );
      // Work first: a ticket is what is made here most.
      itemTypes.sort((a, b) => Number(b.isWorkable) - Number(a.isWorkable));
      shown = { ...doc, itemTypes };
      return shown;
    },
  };
}

/**
 * `store` as the workspace view uses it. `onNoId` is told when something
 * could not be created because the store has not handed over an id yet.
 */
export function workspaceOwnItems(
  store: RequirementsStore,
  pool: IdPool,
  onNoId: () => void,
): RequirementsStore {
  const create = (typeId: string, title = '', body = ''): string | null => {
    const type = store.getSnapshot().itemTypes.find((t) => t.id === typeId);
    if (!type) return null;
    const id = pool.take();
    if (!id) {
      onNoId();
      return null;
    }
    store.importItems([
      {
        id,
        typeId,
        title,
        body,
        ...(type.isWorkable ? { status: 'todo' as const } : {}),
        history: [createdEntry()],
      },
    ]);
    return id;
  };
  const convert = (id: string, newTypeId: string, body?: string): string | undefined => {
    const snapshot = store.getSnapshot();
    const item = snapshot.items.find((i) => i.id === id);
    const type = snapshot.itemTypes.find((t) => t.id === newTypeId);
    if (!item || !type) return undefined;
    if (item.typeId === newTypeId) return id;
    const patch = type.isWorkable
      ? { typeId: newTypeId, status: item.status ?? 'todo' }
      : {
          typeId: newTypeId,
          status: undefined,
          points: undefined,
          assigneeId: undefined,
          sprintId: undefined,
        };
    store.updateItem(id, { ...patch, ...(body === undefined ? {} : { body }) } as Patch);
    return id;
  };

  return {
    ...onlyWorkTypes(store),
    addItem: (typeId, body) => create(typeId, '', body) ?? '',
    addChildItem(parentId, typeId, title, body) {
      if (!store.getSnapshot().items.some((item) => item.id === parentId)) return null;
      const id = create(typeId, title ?? '', body);
      if (id) store.addRelationship(PARENT_OF_RELATIONSHIP_TYPE_ID, parentId, id);
      return id;
    },
    convertItemType: convert,
    convertAllItemsOfType(fromTypeId, toTypeId) {
      const ids = store
        .getSnapshot()
        .items.filter((item) => item.typeId === fromTypeId)
        .map((item) => item.id);
      return ids.filter((id) => convert(id, toTypeId) !== undefined).length;
    },
  };
}
