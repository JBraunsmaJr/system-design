import { formatPlanDate } from './planDates';
import type {
  RequirementItem,
  RequirementRelationship,
  RelationshipType,
  RequirementItemType,
  RequirementsDocument,
} from '../requirements/requirementsTypes';
import { isOpen, type Workflow } from '../requirements/workflow';
import type { SprintInfo } from './programIncrements';
import { getBlockingEdges } from '../requirements/requirementsRegistry';

/**
 * The ids of item types that represent actual work.
 *
 * Every function in this file needs the same thing: a way to tell
 * whether a blocker is something a team can schedule and finish. A
 * non-workable item - a Requirement, Goal, Constraint, Assumption or
 * Risk - can never be assigned to a sprint and never reaches "done"
 * (defaultStatusForType assigns it no status at all), so asking "will
 * this blocker be finished before my sprint starts?" has no answer that
 * could ever become yes.
 *
 * This mirrors the rule computeDependencyGraph already applies, where an edge
 * only counts when both ends are workable. The two were meant to agree
 * and didn't: the dependency graph quietly ignored these edges while the
 * scheduling side treated them as hard blocks, which is why a ticket
 * could be locked out of every sprint by a blocker that was never
 * schedulable in the first place.
 */
function workableTypeIds(itemTypes: RequirementItemType[]): Set<string> {
  return new Set(itemTypes.filter((t) => t.isWorkable).map((t) => t.id));
}

/**
 * "blocked" - the blocker's own timing genuinely can't be sequenced ahead
 * of this item: it isn't scheduled at all, or it's scheduled in a
 * DIFFERENT sprint that doesn't finish before this item's sprint starts.
 * There's no shared window in which "do the blocker first" is something
 * the team can just decide to do - the schedules themselves conflict.
 *
 * "risk" - the blocker is scheduled in the exact SAME sprint as this
 * item. Both could genuinely be completed within that one sprint (e.g. a
 * 3-point item blocking a 5-point item, both well within a team's
 * capacity) - this isn't a scheduling contradiction, it's an ordering
 * dependency the team needs to actually respect *within* the sprint, so
 * it's surfaced rather than hidden, but it doesn't prevent the
 * assignment the way "blocked" does.
 */
export type ScheduleConflictSeverity = 'blocked' | 'risk';

export interface ScheduleConflict {
  id: string;
  item: RequirementItem;
  blocker: RequirementItem;
  relationshipId: string;
  itemRange: { startDate: string; endDate: string };
  /** Null when the blocker has no sprint assignment at all - always
   * "blocked" severity in that case, since there's no schedule to point
   * at yet, let alone confirm it's the same sprint. */
  blockerRange: { startDate: string; endDate: string } | null;
  severity: ScheduleConflictSeverity;
}

/**
 * Finds every case where a scheduled item is blocked by another item that
 * won't be finished in time - either because the blocker has no sprint
 * assignment at all, or because the blocker's sprint doesn't end before
 * the blocked item's sprint begins. A blocker in the exact SAME sprint is
 * reported too, but as "risk" rather than "blocked" - see
 * ScheduleConflictSeverity's own doc comment for why that distinction
 * matters. Same-sprint-ness is checked via the items' own sprintId
 * fields directly (not by comparing date ranges), since two different
 * sprints could theoretically share identical dates without being the
 * same sprint.
 *
 * Considers every relationship whose TYPE is marked blocking (see
 * RelationshipType.isBlocking), not just the literal built-in "Blocks"
 * id - a custom type a user marks blocking (e.g. "Depends on") is
 * honored here too, matching how cycle prevention already treats any
 * blocking-flagged type the same way.
 *
 * Only direct (one-hop) blocking relationships are considered - if a
 * conflict's blocker is itself blocked by something else, that's a
 * separate conflict entry for the blocker, not chased transitively here.
 *
 * `sprintRangesByItemId` should map an item's id to its own sprint's
 * computed date range - only items with sprintId set and a resolvable
 * sprint will have an entry; everything else naturally falls into the
 * "unscheduled" handling below without needing a separate check.
 */
export function findScheduleConflicts(
  items: RequirementItem[],
  relationships: RequirementRelationship[],
  relationshipTypes: RelationshipType[],
  itemTypes: RequirementItemType[],
  sprintRangesByItemId: Map<string, { startDate: string; endDate: string }>,
): ScheduleConflict[] {
  const workableIds = workableTypeIds(itemTypes);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const conflicts: ScheduleConflict[] = [];

  for (const edge of getBlockingEdges(relationships, relationshipTypes)) {
    const rel = edge.relationship;
    const blockerId = edge.blockerId;
    const itemId = edge.blockedId;
    if (blockerId === itemId) continue;

    const item = itemById.get(itemId);
    const blocker = itemById.get(blockerId);
    if (!item || !blocker) continue;
    // Both ends must be workable, exactly as computeDependencyGraph requires.
    if (!workableIds.has(blocker.typeId) || !workableIds.has(item.typeId)) continue;

    const itemRange = sprintRangesByItemId.get(itemId);
    if (!itemRange) continue;

    const blockerRange = sprintRangesByItemId.get(blockerId) ?? null;

    let severity: ScheduleConflictSeverity;
    if (!blockerRange) {
      severity = 'blocked';
    } else if (item.sprintId && item.sprintId === blocker.sprintId) {
      severity = 'risk';
    } else if (blockerRange.endDate >= itemRange.startDate) {
      severity = 'blocked';
    } else {
      continue;
    }

    conflicts.push({
      id: rel.id,
      item,
      blocker,
      relationshipId: rel.id,
      itemRange,
      blockerRange,
      severity,
    });
  }

  return conflicts;
}

/**
 * The conflicts that stand in the way now: work planned for a sprint that an
 * unfinished blocker will not be finished by. One in the same sprint can
 * still be done first, and a finished or dropped blocker blocks nothing.
 */
export function openScheduleBlocks(
  doc: RequirementsDocument,
  sprints: ReadonlyMap<string, SprintInfo>,
  workflow: Workflow,
): ScheduleConflict[] {
  const ranges = new Map<string, { startDate: string; endDate: string }>();
  for (const item of doc.items) {
    const sprint = item.sprintId ? sprints.get(item.sprintId) : undefined;
    if (sprint) ranges.set(item.id, { startDate: sprint.startDate, endDate: sprint.endDate });
  }
  return findScheduleConflicts(
    doc.items,
    doc.relationships,
    doc.relationshipTypes,
    doc.itemTypes,
    ranges,
  ).filter((c) => c.severity === 'blocked' && isOpen(workflow, c.blocker));
}

export interface HypotheticalScheduleConflict {
  blocker: RequirementItem;
  /** Null when the blocker has no sprint assignment at all - same
   * distinction as ScheduleConflict.blockerRange. */
  blockerRange: { startDate: string; endDate: string } | null;
  severity: ScheduleConflictSeverity;
}

/**
 * Checks whether assigning `itemId` to `targetSprintId` (with
 * `targetRange`) would create a scheduling conflict against its
 * blockers - the same rule findScheduleConflicts uses for items already
 * scheduled, evaluated hypothetically BEFORE committing a new
 * assignment.
 *
 * Returns the MOST SEVERE conflict found, not just the first one
 * encountered - a "blocked" result is returned immediately (nothing can
 * be more severe), while a "risk" result is remembered and only returned
 * if no "blocked" ever turns up among the item's other blockers. This
 * matters because a caller showing a live preview (e.g. while dragging,
 * before a drop even happens) wants to know about a same-sprint "risk"
 * too, not just hard blocks - but a genuine "blocked" conflict must never
 * be silently masked just because a "risk" blocker happened to be listed
 * first in the relationships array. Verified this holds regardless of
 * relationship iteration order before relying on it.
 *
 * Callers that need to REJECT an assignment (rather than just preview
 * it) should only reject when the returned conflict's severity is
 * "blocked" - a "risk" is meant to be allowed through; see
 * ScheduleConflictSeverity's own doc comment for why.
 *
 * Only checks relationships where `itemId` is the BLOCKED side - the to
 * item of a "Blocks", the from item of a "Depends on" (see blockerSideOf).
 * An item it blocks, rather than one that blocks it, has no bearing on
 * whether this item itself can be scheduled here.
 */
export function checkScheduleConflict(
  itemId: string,
  targetSprintId: string,
  targetRange: { startDate: string; endDate: string },
  items: RequirementItem[],
  relationships: RequirementRelationship[],
  relationshipTypes: RelationshipType[],
  itemTypes: RequirementItemType[],
  sprintRangesByItemId: Map<string, { startDate: string; endDate: string }>,
): HypotheticalScheduleConflict | null {
  const workableIds = workableTypeIds(itemTypes);
  const itemById = new Map(items.map((i) => [i.id, i]));

  let bestRiskSoFar: HypotheticalScheduleConflict | null = null;

  for (const edge of getBlockingEdges(relationships, relationshipTypes)) {
    if (edge.blockedId !== itemId) continue;
    const blockerId = edge.blockerId;
    if (blockerId === itemId) continue;
    const blocker = itemById.get(blockerId);
    if (!blocker) continue;
    // A non-workable blocker can never be scheduled or completed, so it
    // would otherwise report "blocked - isn't scheduled yet" forever and
    // lock this item out of every sprint permanently.
    if (!workableIds.has(blocker.typeId)) continue;

    const blockerRange = sprintRangesByItemId.get(blockerId) ?? null;

    let severity: ScheduleConflictSeverity;
    if (!blockerRange) {
      severity = 'blocked';
    } else if (blocker.sprintId === targetSprintId) {
      severity = 'risk';
    } else if (blockerRange.endDate >= targetRange.startDate) {
      severity = 'blocked';
    } else {
      continue;
    }

    if (severity === 'blocked') {
      return { blocker, blockerRange, severity };
    }
    if (!bestRiskSoFar) {
      bestRiskSoFar = { blocker, blockerRange, severity };
    }
  }
  return bestRiskSoFar;
}

/**
 * Finds all item IDs that directly or transitively block the given item.
 * Follows relationships whose type is marked blocking (isBlocking: true)
 * from the blocked item to its blocker, each in its own direction.
 *
 * Non-workable blockers are skipped, and traversal does not continue
 * THROUGH them: this drives the drag-time highlight of "things that must
 * come first", and an item that can never be scheduled can never come
 * first in any sprint order. Passing through one would also drag in
 * whatever blocks a Requirement or Goal, which is documentation lineage
 * rather than schedule ordering.
 */
export function findBlockingItemIds(
  itemId: string,
  relationships: RequirementRelationship[],
  relationshipTypes: RelationshipType[],
  itemTypes: RequirementItemType[],
  items: RequirementItem[],
): Set<string> {
  const edges = getBlockingEdges(relationships, relationshipTypes);
  const workableIds = workableTypeIds(itemTypes);
  const typeByItemId = new Map(items.map((i) => [i.id, i.typeId]));
  const blockers = new Set<string>();
  const queue = [itemId];
  const visited = new Set<string>([itemId]);

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const edge of edges) {
      if (edge.blockedId === currentId) {
        const blockerId = edge.blockerId;
        if (!visited.has(blockerId)) {
          visited.add(blockerId);
          const blockerTypeId = typeByItemId.get(blockerId);
          if (blockerTypeId === undefined || !workableIds.has(blockerTypeId)) continue;
          blockers.add(blockerId);
          queue.push(blockerId);
        }
      }
    }
  }

  return blockers;
}

/**
 * One line saying what is wrong with a conflicted item, short enough to sit
 * under its title in a list (the Gantt's item column). The longer sentence,
 * with both titles and a suggestion, stays with whoever renders the full
 * list of conflicts.
 */
export function describeConflictBriefly(
  conflict: Pick<ScheduleConflict, 'severity' | 'blocker' | 'blockerRange'>,
): string {
  if (conflict.severity === 'risk') {
    return `At risk: same sprint as its blocker ${conflict.blocker.id}`;
  }
  return conflict.blockerRange
    ? `Blocked by ${conflict.blocker.id}, not finished until ${formatPlanDate(conflict.blockerRange.endDate)}`
    : `Blocked by ${conflict.blocker.id}, which is not scheduled`;
}
