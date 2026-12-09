/**
 * Feature champions (pure).
 *
 * A champion is the team's go-to person for a feature: not necessarily who
 * does the work (that is the assignee), but who oversees it and can say
 * where it stands. Champions are set on an epic, and everything beneath that
 * epic - sub-epics, tickets, their children - is covered by them through the
 * "Parent of" relationship, without being given champions of its own.
 *
 * Having a champion is optional: an epic without one is not a problem to
 * report.
 */
import { buildHierarchyIndex, type HierarchyIndex, isEpicItem } from './requirementsHierarchy.ts';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';

/** How many champions an epic may have until the team says otherwise. */
export const DEFAULT_MAX_CHAMPIONS = 3;
/** The most a team can allow: past this nobody is the go-to person. */
export const MAX_CHAMPIONS_LIMIT = 10;

/** The team's limit, from its settings. Anything unusable reads as the
 * default: settings come from files and peers. */
export function maxChampionsOf(settings: { maxChampions?: unknown } | undefined): number {
  const value = settings?.maxChampions;
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_CHAMPIONS;
  return Math.min(MAX_CHAMPIONS_LIMIT, Math.max(1, Math.round(value)));
}

/**
 * A stored or incoming list of champions made safe to use: member ids only,
 * no duplicates, in the order given (the first is the primary). Undefined
 * when that leaves nobody.
 *
 * Not cut to the team's limit: lowering the limit must not silently drop
 * someone who is already a champion. The limit is applied when adding.
 */
export function normalizeChampionIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for (const id of value) {
    if (typeof id !== 'string' || id === '' || result.includes(id)) continue;
    result.push(id);
  }
  return result.length > 0 ? result : undefined;
}

/** Whether champions are set on this item itself: only on an epic. */
export function canHaveChampions(
  doc: Pick<RequirementsDocument, 'itemTypes'>,
  item: RequirementItem,
): boolean {
  return isEpicItem(doc, item);
}

/** Whether another champion fits within the team's limit. */
export function canAddChampion(championIds: readonly string[] | undefined, max: number): boolean {
  return (championIds?.length ?? 0) < max;
}

/** The list with `memberId` added at the end, ready to pass as a patch.
 * Unchanged when they are already a champion or the limit is reached. */
export function withChampionAdded(
  championIds: readonly string[] | undefined,
  memberId: string,
  max: number,
): string[] | undefined {
  const current = normalizeChampionIds(championIds) ?? [];
  if (current.includes(memberId) || !canAddChampion(current, max)) {
    return current.length > 0 ? current : undefined;
  }
  return [...current, memberId];
}

export function withChampionRemoved(
  championIds: readonly string[] | undefined,
  memberId: string,
): string[] | undefined {
  return normalizeChampionIds((championIds ?? []).filter((id) => id !== memberId));
}

/** A status a champion can state for a feature, made safe to use:
 * anything else (from a file or a peer) reads as none stated. */
export function statedFeatureStatus(
  value: unknown,
): NonNullable<RequirementItem['featureStatus']> | undefined {
  return value === 'on-track' || value === 'at-risk' || value === 'off-track' ? value : undefined;
}

/** Who champions an item, and through which epic. */
export interface ItemChampions {
  /** Member ids, the primary first. */
  championIds: string[];
  /** The epics the champions are set on: the item itself, or the nearest
   * championed epics above it. */
  fromEpicIds: string[];
  /** True when they come from an epic above rather than the item itself. */
  inherited: boolean;
}

/**
 * Who champions every item that has a champion, by item id.
 *
 * An epic with champions of its own has those. Anything else has the
 * champions of the nearest championed epic above it; when two such epics are
 * equally near (an item under two epics), it has both sets. Items with no
 * championed epic anywhere above them are simply absent.
 */
export function resolveChampions(
  doc: Pick<RequirementsDocument, 'items' | 'itemTypes' | 'relationships'>,
  index: HierarchyIndex = buildHierarchyIndex(doc),
): Map<string, ItemChampions> {
  const itemById = new Map(doc.items.map((i) => [i.id, i]));
  const own = new Map<string, string[]>();
  for (const item of doc.items) {
    if (!canHaveChampions(doc, item)) continue;
    const ids = normalizeChampionIds(item.championIds);
    if (ids) own.set(item.id, ids);
  }
  const result = new Map<string, ItemChampions>();
  if (own.size === 0) return result;

  for (const item of doc.items) {
    const mine = own.get(item.id);
    if (mine) {
      result.set(item.id, { championIds: mine, fromEpicIds: [item.id], inherited: false });
      continue;
    }
    // Upward, a level at a time, stopping at the first level with a
    // championed epic. `seen` also ends a loop left by an old document.
    const seen = new Set<string>([item.id]);
    let level = index.parentsByChildId.get(item.id) ?? [];
    while (level.length > 0) {
      const found = level.filter((id) => own.has(id));
      if (found.length > 0) {
        const championIds: string[] = [];
        for (const epicId of found) {
          for (const id of own.get(epicId)!) if (!championIds.includes(id)) championIds.push(id);
        }
        result.set(item.id, { championIds, fromEpicIds: found, inherited: true });
        break;
      }
      const next: string[] = [];
      for (const id of level) {
        if (seen.has(id) || !itemById.has(id)) continue;
        seen.add(id);
        for (const parent of index.parentsByChildId.get(id) ?? []) {
          if (!seen.has(parent) && !next.includes(parent)) next.push(parent);
        }
      }
      level = next;
    }
  }
  return result;
}

/** Everything beneath an item, at any depth, in the order met. The item
 * itself is not included. */
export function descendantIdsOf(itemId: string, index: HierarchyIndex): string[] {
  const seen = new Set<string>([itemId]);
  const result: string[] = [];
  const stack = [...(index.childrenByParentId.get(itemId) ?? [])].reverse();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    stack.push(...[...(index.childrenByParentId.get(id) ?? [])].reverse());
  }
  return result;
}
