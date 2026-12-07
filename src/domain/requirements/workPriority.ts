/**
 * Priority: how much an item matters, and so what is picked up first.
 *
 * One set of levels for everything that has a priority - requirements and
 * the other things that are verified, work, and epics - so that a
 * requirement and the tickets that deliver it are ranked on the same scale.
 *
 * Requirements used to have a scale of their own (must, should, could, in
 * the `priority` field). An item that still has only that reads as the level
 * it corresponds to (LEGACY_PRIORITY_LEVEL_ID); the first time its priority
 * is set, the old field is cleared, so nothing has to be migrated and a
 * document someone else still has open is read the same way.
 *
 * The levels are a team setting (TeamSettings.priorities): an ordered list,
 * most urgent first, that the team can rename, recolor, reorder, add to and
 * remove from. The position in the list is the rank, so a team whose top
 * level is "Mission critical" sorts those items first. An item stores the
 * level's id, so renaming or reordering never touches an item.
 *
 * An item with no priority, or one whose level no longer exists (it was
 * removed, or the document moved to a workspace with different levels),
 * reads as not set and sorts last. The stored id is left alone, so the
 * priority comes back if the level does.
 *
 * Pure: no React, no store.
 */
import type {
  RequirementItem,
  RequirementPriority,
  RequirementsDocument,
} from './requirementsTypes.ts';
import { isItemWorkable } from './requirementsRegistry.ts';
import { isEpicItem } from './requirementsHierarchy.ts';
import { isVerifiable } from './verification.ts';

/** What carries an item's priority: the level's id, and the field
 * requirements used before they shared the team's levels. */
export type Prioritized = Pick<RequirementItem, 'workPriorityId' | 'priority'>;

/** The default level each of a requirement's old priorities reads as. */
export const LEGACY_PRIORITY_LEVEL_ID: Readonly<Record<RequirementPriority, string>> = {
  must: 'high',
  should: 'medium',
  could: 'low',
};

/** The id of the level an item is at, whichever field says so. */
export function priorityIdOf(item: Prioritized): string | undefined {
  if (item.workPriorityId) return item.workPriorityId;
  return item.priority ? LEGACY_PRIORITY_LEVEL_ID[item.priority] : undefined;
}

/** The change that puts an item at a level, or at none. The old field goes,
 * so that "not set" is not read back as what it used to say. */
export function priorityPatch(levelId: string | undefined): Partial<RequirementItem> {
  return { workPriorityId: levelId, priority: undefined };
}

export interface WorkPriorityLevel {
  id: string;
  label: string;
  color: string;
}

/** The levels a team starts with, most urgent first. The ids are fixed so a
 * document keeps its priorities when it moves between teams that both use
 * the defaults. */
export const DEFAULT_WORK_PRIORITIES: readonly WorkPriorityLevel[] = [
  { id: 'critical', label: 'Critical', color: '#E5484D' },
  { id: 'high', label: 'High', color: '#F2994A' },
  { id: 'medium', label: 'Medium', color: '#E2B93B' },
  { id: 'low', label: 'Low', color: '#38BDF8' },
  { id: 'lowest', label: 'Lowest', color: '#8b90a0' },
];

/** Colors offered for a new level, cycled through. */
export const WORK_PRIORITY_COLORS: readonly string[] = [
  '#E5484D',
  '#F2994A',
  '#E2B93B',
  '#0FA36B',
  '#38BDF8',
  '#5b7cfa',
  '#9061F9',
  '#F0578C',
  '#8b90a0',
];

export const MAX_WORK_PRIORITY_LABEL = 40;
export const MAX_WORK_PRIORITIES = 20;

/** The team's levels, or the defaults when it has not changed them. */
export function workPrioritiesOf(
  settings: { priorities?: readonly WorkPriorityLevel[] } | undefined,
): readonly WorkPriorityLevel[] {
  return settings?.priorities ?? DEFAULT_WORK_PRIORITIES;
}

/** Whether a priority means anything on `item`: work, epics, and
 * requirements and the other things that are verified. */
export function hasWorkPriority(doc: RequirementsDocument, item: RequirementItem): boolean {
  return isItemWorkable(doc, item) || isEpicItem(doc, item) || isVerifiable(doc, item);
}

/** The level an item is at, or undefined when it has none that exists. */
export function resolveWorkPriority(
  item: Prioritized,
  levels: readonly WorkPriorityLevel[],
): WorkPriorityLevel | undefined {
  const id = priorityIdOf(item);
  return id ? levels.find((level) => level.id === id) : undefined;
}

/** Where an item sorts: its level's position, or after every level when it
 * has none. */
export function workPriorityRank(item: Prioritized, levels: readonly WorkPriorityLevel[]): number {
  const id = priorityIdOf(item);
  if (!id) return levels.length;
  const index = levels.findIndex((level) => level.id === id);
  return index === -1 ? levels.length : index;
}

/**
 * `items` with the most urgent first. Items at the same level, and items
 * with none, keep the order they came in (the sort is stable), so sorting
 * by priority refines the existing order rather than replacing it.
 */
export function sortByWorkPriority<T extends Prioritized>(
  items: readonly T[],
  levels: readonly WorkPriorityLevel[],
): T[] {
  const rankById = new Map(levels.map((level, index) => [level.id, index]));
  const rank = (item: T) => {
    const id = priorityIdOf(item);
    return (id ? rankById.get(id) : undefined) ?? levels.length;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/** A label as it is kept: trimmed and bounded. */
export function cleanWorkPriorityLabel(label: string): string {
  return label.trim().slice(0, MAX_WORK_PRIORITY_LABEL);
}

/** An id for a new level that none of `levels` has. Built from the label so
 * two teams that add "Blocker" end up with the same id. */
export function newWorkPriorityId(label: string, levels: readonly WorkPriorityLevel[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'priority';
  const taken = new Set(levels.map((level) => level.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** The first offered color no level is using, or the first of all. */
export function nextWorkPriorityColor(levels: readonly WorkPriorityLevel[]): string {
  const used = new Set(levels.map((level) => level.color.toLowerCase()));
  return (
    WORK_PRIORITY_COLORS.find((color) => !used.has(color.toLowerCase())) ?? WORK_PRIORITY_COLORS[0]
  );
}

/*
 * The changes a team makes to its levels, as the list each leaves. Shared by
 * every TeamStore that keeps the list as one value.
 */

/** `level` added at the end, or its label and color changed where it is. */
export function withWorkPrioritySaved(
  levels: readonly WorkPriorityLevel[],
  level: WorkPriorityLevel,
): WorkPriorityLevel[] {
  return levels.some((l) => l.id === level.id)
    ? levels.map((l) => (l.id === level.id ? level : l))
    : [...levels, level];
}

export function withWorkPriorityRemoved(
  levels: readonly WorkPriorityLevel[],
  levelId: string,
): WorkPriorityLevel[] {
  return levels.filter((l) => l.id !== levelId);
}

/** The levels in the order `orderedIds` gives. Ids it does not name keep
 * their relative order after the ones it does; ids it names that do not
 * exist are ignored. */
export function withWorkPrioritiesReordered(
  levels: readonly WorkPriorityLevel[],
  orderedIds: readonly string[],
): WorkPriorityLevel[] {
  const byId = new Map(levels.map((l) => [l.id, l]));
  const out: WorkPriorityLevel[] = [];
  const placed = new Set<string>();
  for (const id of orderedIds) {
    const level = byId.get(id);
    if (level && !placed.has(id)) {
      out.push(level);
      placed.add(id);
    }
  }
  for (const level of levels) if (!placed.has(level.id)) out.push(level);
  return out;
}

/** The ids of `levels` with the one at index `from` moved so that it ends up
 * at index `to`: what dragging a level to a new place leaves. */
export function workPriorityOrderAfterMove(
  levels: readonly WorkPriorityLevel[],
  from: number,
  to: number,
): string[] {
  const ids = levels.map((l) => l.id);
  if (from < 0 || from >= ids.length || to < 0 || to >= ids.length || from === to) return ids;
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  return ids;
}

/**
 * Levels read from a file or a peer: entries that are not a level dropped,
 * duplicates by id dropped, labels and count bounded. Undefined when `raw`
 * is not a list at all, which means the team has not changed the defaults.
 */
export function parseWorkPriorities(raw: unknown): WorkPriorityLevel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WorkPriorityLevel[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, label, color } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    if (typeof label !== 'string' || cleanWorkPriorityLabel(label) === '') continue;
    seen.add(id);
    out.push({
      id,
      label: cleanWorkPriorityLabel(label),
      color: typeof color === 'string' && color !== '' ? color : WORK_PRIORITY_COLORS[8],
    });
    if (out.length >= MAX_WORK_PRIORITIES) break;
  }
  return out;
}

/** Whether two lists are the same levels in the same order. */
export function sameWorkPriorities(
  a: readonly WorkPriorityLevel[],
  b: readonly WorkPriorityLevel[],
): boolean {
  return (
    a.length === b.length &&
    a.every((l, i) => l.id === b[i].id && l.label === b[i].label && l.color === b[i].color)
  );
}
