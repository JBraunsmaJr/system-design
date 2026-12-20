/**
 * A document's schedule meeting its workspace's.
 *
 * Program increments, sprints and markers belong to the workspace: every
 * document in it plans against the same ones (docs/workspace-ticketing.md).
 * A document made in a workspace uses them from the start. One that arrives
 * with a schedule of its own has to be brought across:
 *
 *  - The workspace has no program increments yet: the document's become the
 *    workspace's, ids unchanged, so nothing the document's tickets say about
 *    their sprints has to change.
 *  - The workspace has its own: they are the ones used. The document's
 *    scheduled tickets have to be placed in them. A document sprint with
 *    the same dates as a workspace sprint is that sprint; for the rest,
 *    someone chooses a sprint or leaves the tickets unscheduled.
 *
 * Markers are dated points, not containers, so the document's are simply
 * added to the workspace's.
 *
 * Pure: no React, no store.
 */
import type { RequirementItem } from '../requirements/requirementsTypes.ts';
import { computeSprintDateRanges, type ProgramIncrement } from './programIncrements.ts';

export interface SprintToPlace {
  sprintId: string;
  name: string;
  piName: string;
  startDate: string;
  endDate: string;
  /** The tickets in it. */
  itemIds: string[];
}

export interface ScheduleAdoption {
  /** The workspace has no program increments: the document's move in. */
  moveIn: boolean;
  /** Document sprint id -> the workspace sprint with the same dates. Only
   * for sprints that hold tickets and whose id differs. */
  matched: Record<string, string>;
  /** Sprints that hold tickets and match nothing in the workspace. */
  toPlace: SprintToPlace[];
}

interface DatedSprint {
  sprintId: string;
  name: string;
  piName: string;
  startDate: string;
  endDate: string;
}

function datedSprints(programIncrements: readonly ProgramIncrement[]): DatedSprint[] {
  const out: DatedSprint[] = [];
  for (const pi of programIncrements) {
    const ranges = computeSprintDateRanges(pi);
    for (const sprint of pi.sprints) {
      const range = ranges.find((r) => r.sprintId === sprint.id);
      if (!range) continue;
      out.push({
        sprintId: sprint.id,
        name: sprint.name || 'Untitled sprint',
        piName: pi.name || 'Untitled PI',
        startDate: range.startDate,
        endDate: range.endDate,
      });
    }
  }
  return out;
}

/**
 * What bringing a document's schedule into its workspace takes. Nothing at
 * all (`moveIn` false, nothing matched, nothing to place) when the document
 * has no scheduled tickets the workspace cannot already account for.
 */
export function planScheduleAdoption(
  documentPIs: readonly ProgramIncrement[],
  workspacePIs: readonly ProgramIncrement[],
  items: readonly Pick<RequirementItem, 'id' | 'sprintId'>[],
): ScheduleAdoption {
  if (workspacePIs.length === 0) {
    return { moveIn: documentPIs.length > 0, matched: {}, toPlace: [] };
  }
  const workspace = datedSprints(workspacePIs);
  const workspaceIds = new Set(workspacePIs.flatMap((pi) => pi.sprints.map((s) => s.id)));
  const itemsBySprint = new Map<string, string[]>();
  for (const item of items) {
    if (!item.sprintId) continue;
    const list = itemsBySprint.get(item.sprintId);
    if (list) list.push(item.id);
    else itemsBySprint.set(item.sprintId, [item.id]);
  }
  const matched: Record<string, string> = {};
  const toPlace: SprintToPlace[] = [];
  for (const sprint of datedSprints(documentPIs)) {
    const itemIds = itemsBySprint.get(sprint.sprintId);
    // Empty sprints need nothing; one the workspace has under the same id
    // (this document's schedule moved in earlier) is already right.
    if (!itemIds || workspaceIds.has(sprint.sprintId)) continue;
    const same = workspace.find(
      (candidate) =>
        candidate.startDate === sprint.startDate && candidate.endDate === sprint.endDate,
    );
    if (same) matched[sprint.sprintId] = same.sprintId;
    else toPlace.push({ ...sprint, itemIds });
  }
  return { moveIn: false, matched, toPlace };
}

/** Whether there is anything for a person to decide. */
export const needsPlacing = (adoption: ScheduleAdoption): boolean => adoption.toPlace.length > 0;

/**
 * The sprint a document sprint's tickets go to by default: the workspace
 * sprint that overlaps it most, or null (unscheduled) when none does.
 */
export function suggestedSprint(
  sprint: SprintToPlace,
  workspacePIs: readonly ProgramIncrement[],
): string | null {
  let best: { id: string; days: number } | null = null;
  for (const candidate of datedSprints(workspacePIs)) {
    const start = sprint.startDate > candidate.startDate ? sprint.startDate : candidate.startDate;
    const end = sprint.endDate < candidate.endDate ? sprint.endDate : candidate.endDate;
    if (end < start) continue;
    const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
    if (!best || days > best.days) best = { id: candidate.sprintId, days };
  }
  return best?.id ?? null;
}
