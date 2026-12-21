/**
 * Scope: work a team has decided not to do for now.
 *
 * Priorities say what matters most; this says what has been set aside. An
 * item is marked deprioritized (`scope: 'deprioritized'`), with a line on
 * why, and that follows through to everything that hangs off it:
 *
 *  - everything beneath it in the hierarchy - an epic's tickets, and theirs;
 *  - everything that depends on it - work it blocks cannot be finished
 *    without it - and what depends on that in turn.
 *
 * Those are deprioritized by inheritance: nothing is written on them, so
 * taking the mark off the one item takes it off them all. Someone who knows
 * better can keep one of them in scope anyway (`scope: 'kept'`), which also
 * stops the mark passing through it to what lies beyond.
 *
 * It is not a status. A status says how far along work is, and a ticket
 * half built when its epic is set aside is still half built; the two are
 * said separately so neither is lost. Work that is already done or dropped
 * inherits nothing: there is nothing left of it to set aside.
 *
 * Pure: no React, no store.
 */
import { buildHierarchyIndex, isEpicItem } from './requirementsHierarchy.ts';
import { getBlockingEdges, isItemWorkable } from './requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';
import { isOpen, type Workflow } from './workflow.ts';

/** What an item says of its own scope. Unset, it follows what it hangs off. */
export type ItemScope = 'deprioritized' | 'kept';

export const MAX_SCOPE_NOTE = 200;

export function isItemScope(value: unknown): value is ItemScope {
  return value === 'deprioritized' || value === 'kept';
}

export interface Deprioritized {
  /** `marked`: said of this item. `inherited`: follows from another. */
  how: 'marked' | 'inherited';
  /** The marked items it follows from, nearest first; itself when marked. */
  sourceIds: string[];
  /** Inherited only: how the nearest of them reaches it - from above in
   * the hierarchy, or as something it depends on. */
  via?: 'parent' | 'dependency';
  /** Why: its own note, or the note of the nearest item it follows from. */
  note?: string;
}

/** Whether scope means anything on `item`: work, and the epics over it. */
export function hasScope(doc: RequirementsDocument, item: RequirementItem): boolean {
  return isItemWorkable(doc, item) || isEpicItem(doc, item);
}

/**
 * Every item that is deprioritized, and why. An item that is not in the
 * map is in scope.
 */
export function computeDeprioritized(
  doc: RequirementsDocument,
  workflow: Workflow,
): Map<string, Deprioritized> {
  const result = new Map<string, Deprioritized>();
  const byId = new Map(doc.items.map((item) => [item.id, item]));
  const marked = doc.items.filter((item) => item.scope === 'deprioritized' && hasScope(doc, item));
  if (marked.length === 0) return result;

  // What follows from an item: what is beneath it, and what depends on it.
  const next = new Map<string, { id: string; via: 'parent' | 'dependency' }[]>();
  const link = (from: string, id: string, via: 'parent' | 'dependency') => {
    const list = next.get(from) ?? [];
    list.push({ id, via });
    next.set(from, list);
  };
  for (const [parentId, children] of buildHierarchyIndex(doc).childrenByParentId) {
    for (const childId of children) link(parentId, childId, 'parent');
  }
  for (const edge of getBlockingEdges(doc.relationships, doc.relationshipTypes)) {
    link(edge.blockerId, edge.blockedId, 'dependency');
  }

  for (const source of marked) {
    const note = source.scopeNote?.trim() || undefined;
    result.set(source.id, { how: 'marked', sourceIds: [source.id], ...(note ? { note } : {}) });
  }
  for (const source of marked) {
    const note = source.scopeNote?.trim() || undefined;
    const seen = new Set<string>([source.id]);
    const queue = [...(next.get(source.id) ?? [])];
    while (queue.length > 0) {
      const { id, via } = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const item = byId.get(id);
      // One kept in scope stops it here; one marked itself is its own source.
      if (!item || item.scope === 'kept' || item.scope === 'deprioritized') continue;
      if (hasScope(doc, item) && (isEpicItem(doc, item) || isOpen(workflow, item))) {
        const known = result.get(id);
        if (known) known.sourceIds.push(source.id);
        else {
          result.set(id, {
            how: 'inherited',
            sourceIds: [source.id],
            via,
            ...(note ? { note } : {}),
          });
        }
      }
      queue.push(...(next.get(id) ?? []));
    }
  }
  return result;
}

/** The change that marks an item, keeps it in scope, or (with nothing)
 * lets it follow what it hangs off again. */
export function scopePatch(scope: ItemScope | undefined, note?: string): Partial<RequirementItem> {
  const clean = note?.trim().slice(0, MAX_SCOPE_NOTE);
  return { scope, scopeNote: scope === 'deprioritized' && clean ? clean : undefined };
}

/** "Deprioritized", or "Deprioritized with EPIC-3" for one that inherits. */
export function deprioritizedLabel(state: Deprioritized): string {
  if (state.how === 'marked') return 'Deprioritized';
  const [first, ...rest] = state.sourceIds;
  return `Deprioritized with ${first}${rest.length > 0 ? ` and ${rest.length} more` : ''}`;
}

/** The same, in a sentence that says how it follows. */
export function describeDeprioritized(
  state: Deprioritized,
  titleOf: (id: string) => string | undefined,
): string {
  const why = state.note ? ` Why: ${state.note}` : '';
  if (state.how === 'marked') return `Deprioritized: set aside for now.${why}`;
  const named = state.sourceIds
    .slice(0, 3)
    .map((id) => {
      const title = titleOf(id);
      return title ? `${id} ${title}` : id;
    })
    .join(', ');
  const more = state.sourceIds.length > 3 ? ` and ${state.sourceIds.length - 3} more` : '';
  return state.via === 'dependency'
    ? `Deprioritized because it depends on ${named}${more}, which is deprioritized.${why}`
    : `Deprioritized because it is under ${named}${more}, which is deprioritized.${why}`;
}

const cache = new WeakMap<
  RequirementsDocument,
  { workflow: Workflow; found: Map<string, Deprioritized> }
>();

/**
 * computeDeprioritized, worked out once for a document as it stands: every
 * card on a board asks, and the answer is the same until the document
 * changes (a changed document is a new object).
 */
export function deprioritizedIn(
  doc: RequirementsDocument,
  workflow: Workflow,
): Map<string, Deprioritized> {
  const known = cache.get(doc);
  if (known && known.workflow === workflow) return known.found;
  const found = computeDeprioritized(doc, workflow);
  cache.set(doc, { workflow, found });
  return found;
}
