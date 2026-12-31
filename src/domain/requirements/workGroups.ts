/**
 * Items under a heading for each status, sprint or person: how a team looks
 * at its work, rather than at what a document says.
 *
 * Only work has any of the three. Everything else - an epic, a requirement -
 * is at the end under a heading of its own, so that no item goes missing by
 * choosing how to group them.
 *
 * Pure: no React, no store.
 */
import {
  computeSprintDateRanges,
  type ProgramIncrement,
  todayISO,
} from '../timeline/programIncrements';
import type { TeamDocument } from '../timeline/teamTypes';
import { isItemWorkable } from './requirementsRegistry';
import { memberOptions, sprintOptions, statusOptions } from './requirementsFilterOptions';
import type { RequirementItem, RequirementsDocument } from './requirementsTypes';
import { resolveStatus, type Workflow } from './workflow';

export interface ItemGroup {
  key: string;
  label: string;
  color: string;
  items: RequirementItem[];
}

const WORK_GROUPINGS = ['status', 'sprint', 'assignee'] as const;
export type WorkGrouping = (typeof WORK_GROUPINGS)[number];
export const isWorkGrouping = (value: string): value is WorkGrouping =>
  WORK_GROUPINGS.includes(value as WorkGrouping);

export interface WorkGroupContext {
  doc: RequirementsDocument;
  workflow: Workflow;
  programIncrements: readonly ProgramIncrement[];
  team?: TeamDocument;
  /** YYYY-MM-DD: which sprint is running, and which are over. */
  today?: string;
}

const NO_COLOR = 'var(--chrome-text-dim)';
const NONE_KEY = '__none__';
const NOT_WORK_KEY = '__not-work__';

/** The headings, in order: the team's own statuses, its people, or the plan's
 * sprints. Those start with the one that is running and what comes after it;
 * the ones that are over follow, the latest first. A sprint says which PI it
 * is in where another has its name. */
function headings(by: WorkGrouping, context: WorkGroupContext): Omit<ItemGroup, 'items'>[] {
  if (by === 'status') {
    return statusOptions(context.workflow).map(({ value, label, color = NO_COLOR }) => ({
      key: value,
      label,
      color,
    }));
  }
  if (by === 'assignee') {
    return memberOptions(context.team).map(({ value, label, color = NO_COLOR }) => ({
      key: value,
      label,
      color,
    }));
  }
  const today = context.today ?? todayISO();
  const ranges = new Map(
    context.programIncrements.flatMap(computeSprintDateRanges).map((r) => [r.sprintId, r]),
  );
  const startOf = (id: string) => ranges.get(id)?.startDate ?? '';
  const isOver = (id: string) => (ranges.get(id)?.endDate ?? '') < today;
  const isRunning = (id: string) => startOf(id) <= today && !isOver(id);
  const all = sprintOptions(context.programIncrements);
  const byStart = [...all].sort((a, b) => startOf(a.value).localeCompare(startOf(b.value)));
  return [
    ...byStart.filter(({ value }) => !isOver(value)),
    ...byStart.filter(({ value }) => isOver(value)).reverse(),
  ].map(({ value, label, detail }) => {
    const name =
      all.filter((other) => other.label === label).length > 1 ? `${detail}: ${label}` : label;
    return {
      key: value,
      label: isRunning(value) ? `${name} (current)` : name,
      color: 'var(--accent)',
    };
  });
}

/** `items` under those headings, without the ones that have none. */
export function groupWork(
  by: WorkGrouping,
  items: readonly RequirementItem[],
  context: WorkGroupContext,
): ItemGroup[] {
  const groups: ItemGroup[] = [
    ...headings(by, context),
    { key: NONE_KEY, label: by === 'sprint' ? 'Backlog' : 'Unassigned', color: NO_COLOR },
    { key: NOT_WORK_KEY, label: 'Everything else', color: NO_COLOR },
  ].map((heading) => ({ ...heading, items: [] }));
  const byKey = new Map(groups.map((group) => [group.key, group]));
  const keyOf = (item: RequirementItem): string | undefined => {
    if (!isItemWorkable(context.doc, item)) return NOT_WORK_KEY;
    if (by === 'status') return resolveStatus(context.workflow, item.status).id;
    return by === 'sprint' ? item.sprintId : item.assigneeId;
  };
  // One in a sprint, or with someone, that is no longer there has none.
  for (const item of items) (byKey.get(keyOf(item) ?? '') ?? byKey.get(NONE_KEY)!).items.push(item);
  return groups.filter((group) => group.items.length > 0);
}
