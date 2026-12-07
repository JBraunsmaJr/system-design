/**
 * Priority of work: how soon a ticket (or an epic) should be picked up.
 *
 * Separate from a requirement's own priority (must, should, could - see
 * requirementAttributes.ts), which says how much a requirement matters to
 * the system rather than what to work on next. An item keeps both fields if
 * it is converted between types, so the two never share one.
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
import type { RequirementItem, RequirementsDocument } from './requirementsTypes.ts';
import { isItemWorkable } from './requirementsRegistry.ts';
import { isEpicItem } from './requirementsHierarchy.ts';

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

/** Whether a priority means anything on `item`: work, and epics. */
export function hasWorkPriority(doc: RequirementsDocument, item: RequirementItem): boolean {
  return isItemWorkable(doc, item) || isEpicItem(doc, item);
}

/** The level an item is at, or undefined when it has none that exists. */
export function resolveWorkPriority(
  item: Pick<RequirementItem, 'workPriorityId'>,
  levels: readonly WorkPriorityLevel[],
): WorkPriorityLevel | undefined {
  if (!item.workPriorityId) return undefined;
  return levels.find((level) => level.id === item.workPriorityId);
}

/** Where an item sorts: its level's position, or after every level when it
 * has none. */
export function workPriorityRank(
  item: Pick<RequirementItem, 'workPriorityId'>,
  levels: readonly WorkPriorityLevel[],
): number {
  if (!item.workPriorityId) return levels.length;
  const index = levels.findIndex((level) => level.id === item.workPriorityId);
  return index === -1 ? levels.length : index;
}

/**
 * `items` with the most urgent first. Items at the same level, and items
 * with none, keep the order they came in (the sort is stable), so sorting
 * by priority refines the existing order rather than replacing it.
 */
export function sortByWorkPriority<T extends Pick<RequirementItem, 'workPriorityId'>>(
  items: readonly T[],
  levels: readonly WorkPriorityLevel[],
): T[] {
  const rankById = new Map(levels.map((level, index) => [level.id, index]));
  const rank = (item: T) =>
    (item.workPriorityId ? rankById.get(item.workPriorityId) : undefined) ?? levels.length;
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

/** `levels` with the one at `levelId` moved one place up or down. */
export function workPriorityOrderAfterMove(
  levels: readonly WorkPriorityLevel[],
  levelId: string,
  direction: 'up' | 'down',
): string[] {
  const ids = levels.map((l) => l.id);
  const from = ids.indexOf(levelId);
  const to = direction === 'up' ? from - 1 : from + 1;
  if (from === -1 || to < 0 || to >= ids.length) return ids;
  [ids[from], ids[to]] = [ids[to], ids[from]];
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
