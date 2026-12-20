import { parseReleaseDemoNotes, parseShippedAt } from '../../domain/timeline/releases.ts';
import * as Y from 'yjs';
import { orderIdSet, pushIfAbsent } from '../sync/seedGuards.ts';
import type { Milestone } from '../../domain/timeline/milestones';
import { sanitizeRelatedItemIds } from '../../domain/timeline/milestones';
import type { MilestonesStore } from './milestonesStore';

let idCounter = 0;
function nextMilestoneId(prefix = 'milestone'): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}-${idCounter}`;
}

export function seedYjsMilestonesDoc(doc: Y.Doc, initial: Milestone[]): void {
  const milestoneOrder = doc.getArray<string>('milestoneOrder');
  const milestones = doc.getMap<Y.Map<unknown>>('milestones');
  const seen = orderIdSet(milestoneOrder);

  doc.transact(() => {
    for (const m of initial) {
      if (seen.has(m.id) || milestones.has(m.id)) continue;
      const mM = new Y.Map<unknown>();
      mM.set('type', m.type);
      mM.set('name', m.name);
      mM.set('scheduledAt', m.scheduledAt);
      if (m.version !== undefined) mM.set('version', m.version);
      if (parseShippedAt(m.shippedAt)) mM.set('shippedAt', m.shippedAt);
      if (parseReleaseDemoNotes(m.demoNotes))
        mM.set('demoNotes', parseReleaseDemoNotes(m.demoNotes));
      if (m.description !== undefined) mM.set('description', m.description);
      if (m.color !== undefined) mM.set('color', m.color);
      if (m.icon !== undefined) mM.set('icon', m.icon);
      const relArr = new Y.Array<string>();
      const ids = sanitizeRelatedItemIds(m.relatedItemIds ?? m.relatedWorkableItemIds);
      if (ids.length > 0) {
        relArr.push(ids);
      }
      mM.set('relatedItemIds', relArr);
      if (m.createdAt) mM.set('createdAt', m.createdAt);
      if (m.updatedAt) mM.set('updatedAt', m.updatedAt);

      milestones.set(m.id, mM);
      pushIfAbsent(milestoneOrder, seen, m.id);
    }
  });
}

export function createYjsMilestonesStore(doc: Y.Doc): MilestonesStore {
  const milestoneOrder = doc.getArray<string>('milestoneOrder');
  const milestones = doc.getMap<Y.Map<unknown>>('milestones');

  function milestoneMapToPlain(id: string, m: Y.Map<unknown>): Milestone {
    const relArr = (m.get('relatedItemIds') ?? m.get('relatedWorkableItemIds')) as
      Y.Array<string> | undefined;
    const ids = sanitizeRelatedItemIds(relArr ? relArr.toArray() : []);
    return {
      id,
      type: (m.get('type') as string) || 'release',
      name: (m.get('name') as string) || '',
      scheduledAt: (m.get('scheduledAt') as string) || '',
      version: m.get('version') as string | undefined,
      ...(parseShippedAt(m.get('shippedAt')) ? { shippedAt: m.get('shippedAt') as string } : {}),
      ...(parseReleaseDemoNotes(m.get('demoNotes'))
        ? { demoNotes: parseReleaseDemoNotes(m.get('demoNotes')) }
        : {}),
      description: m.get('description') as string | undefined,
      color: m.get('color') as string | undefined,
      icon: m.get('icon') as string | undefined,
      relatedItemIds: ids,
      relatedWorkableItemIds: ids,
      createdAt: m.get('createdAt') as string | undefined,
      updatedAt: m.get('updatedAt') as string | undefined,
    };
  }

  function buildSnapshot(): Milestone[] {
    return milestoneOrder
      .toArray()
      .map((id) => {
        const m = milestones.get(id);
        return m ? milestoneMapToPlain(id, m) : null;
      })
      .filter((m): m is Milestone => m !== null);
  }

  let cached = buildSnapshot();
  const listeners = new Set<() => void>();

  const recomputeAndNotify = () => {
    cached = buildSnapshot();
    for (const listener of listeners) listener();
  };

  /** Kept so destroy() can detach exactly what was attached - listing them
   * again by hand would drift the moment a collection is added. */
  const observed = [milestoneOrder, milestones];
  for (const target of observed) target.observeDeep(recomputeAndNotify);
  let destroyed = false;

  const store: MilestonesStore = {
    getSnapshot: () => cached,

    /** Detaches the observers registered above. Idempotent: a second call is a
     * no-op rather than an error, so teardown paths can be defensive. */
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const target of observed) target.unobserveDeep(recomputeAndNotify);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    addMilestone: (milestone) => {
      const now = new Date().toISOString();
      const id = nextMilestoneId(milestone.type || 'milestone');
      const name = milestone.name.trim();
      const sanitizedIds = sanitizeRelatedItemIds(
        milestone.relatedItemIds ?? milestone.relatedWorkableItemIds,
      );

      doc.transact(() => {
        const mM = new Y.Map<unknown>();
        mM.set('type', milestone.type || 'release');
        mM.set('name', name);
        mM.set('scheduledAt', milestone.scheduledAt);
        if (milestone.version !== undefined) mM.set('version', milestone.version);
        if (parseShippedAt(milestone.shippedAt)) mM.set('shippedAt', milestone.shippedAt);
        if (parseReleaseDemoNotes(milestone.demoNotes)) {
          mM.set('demoNotes', parseReleaseDemoNotes(milestone.demoNotes));
        }
        if (milestone.description !== undefined) mM.set('description', milestone.description);
        if (milestone.color !== undefined) mM.set('color', milestone.color);
        if (milestone.icon !== undefined) mM.set('icon', milestone.icon);
        const relArr = new Y.Array<string>();
        if (sanitizedIds.length > 0) {
          relArr.push(sanitizedIds);
        }
        mM.set('relatedItemIds', relArr);
        mM.set('createdAt', now);
        mM.set('updatedAt', now);

        milestones.set(id, mM);
        milestoneOrder.push([id]);
      });

      return id;
    },

    updateMilestone: (id, patch) => {
      const mM = milestones.get(id);
      if (!mM) return;
      const now = new Date().toISOString();

      doc.transact(() => {
        if (patch.name !== undefined) mM.set('name', patch.name.trim());
        if (patch.type !== undefined) mM.set('type', patch.type);
        if (patch.scheduledAt !== undefined) mM.set('scheduledAt', patch.scheduledAt);
        if (patch.version !== undefined) mM.set('version', patch.version);
        if ('demoNotes' in patch) {
          const notes = parseReleaseDemoNotes(patch.demoNotes);
          if (notes) mM.set('demoNotes', notes);
          else mM.delete('demoNotes');
        }
        // Named in the patch at all: undefined says it has not shipped after all.
        if ('shippedAt' in patch) {
          if (parseShippedAt(patch.shippedAt)) mM.set('shippedAt', patch.shippedAt);
          else mM.delete('shippedAt');
        }
        if (patch.description !== undefined) mM.set('description', patch.description);
        if (patch.color !== undefined) mM.set('color', patch.color);
        if (patch.icon !== undefined) mM.set('icon', patch.icon);

        if (patch.relatedItemIds !== undefined || patch.relatedWorkableItemIds !== undefined) {
          const sanitized = sanitizeRelatedItemIds(
            patch.relatedItemIds ?? patch.relatedWorkableItemIds,
          );
          let relArr = (mM.get('relatedItemIds') ?? mM.get('relatedWorkableItemIds')) as
            Y.Array<string> | undefined;
          if (!relArr) {
            relArr = new Y.Array<string>();
            mM.set('relatedItemIds', relArr);
          }
          relArr.delete(0, relArr.length);
          if (sanitized.length > 0) {
            relArr.push(sanitized);
          }
        }
        mM.set('updatedAt', now);
      });
    },

    deleteMilestone: (id) => {
      doc.transact(() => {
        milestones.delete(id);
        const idx = milestoneOrder.toArray().indexOf(id);
        if (idx !== -1) milestoneOrder.delete(idx, 1);
      });
    },

    addRelatedItem: (milestoneId, itemId) => {
      const mM = milestones.get(milestoneId);
      if (!mM) return;

      doc.transact(() => {
        let relArr = (mM.get('relatedItemIds') ?? mM.get('relatedWorkableItemIds')) as
          Y.Array<string> | undefined;
        if (!relArr) {
          relArr = new Y.Array<string>();
          mM.set('relatedItemIds', relArr);
        }
        if (!relArr.toArray().includes(itemId)) {
          relArr.push([itemId]);
          mM.set('updatedAt', new Date().toISOString());
        }
      });
    },

    removeRelatedItem: (milestoneId, itemId) => {
      const mM = milestones.get(milestoneId);
      if (!mM) return;

      doc.transact(() => {
        const relArr = (mM.get('relatedItemIds') ?? mM.get('relatedWorkableItemIds')) as
          Y.Array<string> | undefined;
        if (!relArr) return;
        const idx = relArr.toArray().indexOf(itemId);
        if (idx !== -1) {
          relArr.delete(idx, 1);
          mM.set('updatedAt', new Date().toISOString());
        }
      });
    },

    setRelatedItems: (milestoneId, itemIds) => {
      const mM = milestones.get(milestoneId);
      if (!mM) return;
      const sanitized = sanitizeRelatedItemIds(itemIds);

      doc.transact(() => {
        let relArr = (mM.get('relatedItemIds') ?? mM.get('relatedWorkableItemIds')) as
          Y.Array<string> | undefined;
        if (!relArr) {
          relArr = new Y.Array<string>();
          mM.set('relatedItemIds', relArr);
        }
        relArr.delete(0, relArr.length);
        if (sanitized.length > 0) {
          relArr.push(sanitized);
        }
        mM.set('updatedAt', new Date().toISOString());
      });
    },

    addRelatedWorkableItem: (milestoneId, workableItemId) => {
      store.addRelatedItem(milestoneId, workableItemId);
    },

    removeRelatedWorkableItem: (milestoneId, workableItemId) => {
      store.removeRelatedItem(milestoneId, workableItemId);
    },

    setRelatedWorkableItems: (milestoneId, workableItemIds) => {
      store.setRelatedItems(milestoneId, workableItemIds);
    },
  };

  return store;
}
