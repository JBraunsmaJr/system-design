/**
 * Narrowing the planning board's cards to certain people (pure).
 *
 * Two questions a stand-up or a planning session asks of the board: "what
 * is on this person's plate?" (assignee) and "how is this person's feature
 * doing?" (champion). Each is a checklist; within one, any checked person
 * matches, and an item has to pass both.
 *
 * The matching itself is the Requirements view's (requirementsFilter.ts), so
 * the two views can never disagree about who an item belongs to: an item
 * assigned to someone no longer on the team counts as unassigned, and a
 * champion covers their epics and everything beneath them.
 *
 * Like the rest of the board's filter this is a view preference: never
 * written to the document, never synced, not undoable. It hides cards only.
 * Capacity, epic progress and release progress keep describing the whole
 * sprint - a capacity bar that shrank with a filter would mislead planning.
 */
import { resolveChampions } from '../requirements/champions';
import { itemMatchesFilter } from '../requirements/requirementsFilter';
import type { RequirementsDocument } from '../requirements/requirementsTypes';
import type { TeamDocument } from './teamTypes';

export interface BoardPeopleFilter {
  /** Team member ids, and/or UNASSIGNED_FILTER_VALUE. Empty means anyone. */
  assigneeIds: readonly string[];
  /** Team member ids. Empty means any champion, or none. */
  championIds: readonly string[];
  /** Tracked services (domain/security). Empty or absent means any, or none. */
  serviceIds?: readonly string[];
}

export type BoardPeopleFilterKey = keyof BoardPeopleFilter;

export const EVERYONE: BoardPeopleFilter = { assigneeIds: [], championIds: [] };

export function isPeopleFilterActive(filter: BoardPeopleFilter): boolean {
  return (
    filter.assigneeIds.length > 0 ||
    filter.championIds.length > 0 ||
    (filter.serviceIds?.length ?? 0) > 0
  );
}

function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const id of value) {
    if (typeof id === 'string' && id !== '' && !result.includes(id)) result.push(id);
  }
  return result;
}

/** Anything that is not a well-formed filter becomes "everyone". */
export function normalizeBoardPeopleFilter(value: unknown): BoardPeopleFilter {
  if (!value || typeof value !== 'object') return EVERYONE;
  const { assigneeIds, championIds, serviceIds } = value as Record<string, unknown>;
  const services = idList(serviceIds);
  const filter = {
    assigneeIds: idList(assigneeIds),
    championIds: idList(championIds),
    ...(services.length > 0 ? { serviceIds: services } : {}),
  };
  return isPeopleFilterActive(filter) ? filter : EVERYONE;
}

/** `filter` with `value` checked or unchecked in one of its lists. */
export function togglePeopleFilterValue(
  filter: BoardPeopleFilter,
  key: BoardPeopleFilterKey,
  value: string,
): BoardPeopleFilter {
  const current = filter[key] ?? [];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return { ...filter, [key]: next };
}

export function clearPeopleFilterKey(
  filter: BoardPeopleFilter,
  key: BoardPeopleFilterKey,
): BoardPeopleFilter {
  return { ...filter, [key]: [] };
}

/**
 * The ids of the items the filter leaves showing, or null when it leaves
 * everything (so callers can skip the work, and "no filter" has one
 * representation).
 */
export function peopleFilteredItemIds(
  filter: BoardPeopleFilter,
  doc: RequirementsDocument,
  team: TeamDocument | undefined,
): Set<string> | null {
  if (!isPeopleFilterActive(filter)) return null;
  const context = {
    doc,
    // Sprints play no part in this filter.
    existingSprintIds: new Set<string>(),
    existingMemberIds: new Set((team?.members ?? []).map((m) => m.id)),
    championsByItemId: filter.championIds.length > 0 ? resolveChampions(doc) : undefined,
  };
  const requirementsFilter = {
    assigneeIds: [...filter.assigneeIds],
    championIds: [...filter.championIds],
    serviceIds: [...(filter.serviceIds ?? [])],
  };
  return new Set(
    doc.items.filter((i) => itemMatchesFilter(i, requirementsFilter, context)).map((i) => i.id),
  );
}
