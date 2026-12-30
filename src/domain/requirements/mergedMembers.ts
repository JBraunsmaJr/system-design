/**
 * Giving one team member's work to another, when the two turned out to be
 * the same person (pure). See linkAccount in workspaceTeam.ts.
 */
import { normalizeChampionIds } from './champions.ts';
import type { RequirementItem } from './requirementsTypes.ts';

/** Who `memberId` is after every merge. */
export function memberAfterMerges(memberId: string, merged: ReadonlyMap<string, string>): string {
  let id = memberId;
  // No more steps than there are merges, so a loop in the data ends.
  for (let step = 0; step < merged.size; step++) id = merged.get(id) ?? id;
  return id;
}

/** The changes that leave no item naming a member who was merged away. */
export function mergedMemberUpdates(
  items: readonly RequirementItem[],
  merged: ReadonlyMap<string, string>,
): { id: string; patch: Partial<RequirementItem> }[] {
  if (merged.size === 0) return [];
  return items.flatMap((item) => {
    const patch: Partial<RequirementItem> = {};
    if (item.assigneeId && merged.has(item.assigneeId)) {
      patch.assigneeId = memberAfterMerges(item.assigneeId, merged);
    }
    if (item.ownerId && merged.has(item.ownerId)) {
      patch.ownerId = memberAfterMerges(item.ownerId, merged);
    }
    if (item.championIds?.some((id) => merged.has(id))) {
      patch.championIds = normalizeChampionIds(
        item.championIds.map((id) => memberAfterMerges(id, merged)),
      );
    }
    return Object.keys(patch).length > 0 ? [{ id: item.id, patch }] : [];
  });
}
