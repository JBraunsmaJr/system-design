/**
 * An official work item's history, in words (pure).
 *
 * The store keeps every change to an item as a field, what it was and what
 * it became (docs/workspace-plan.md). Most of those values are ids - a
 * sprint, a person, a milestone - so they are put into names here, by
 * whatever the caller can look up. A name that cannot be found is shown as
 * "something else" rather than as an id nobody recognizes.
 */

export interface ItemChange {
  at: string;
  userId: string | null;
  field: string;
  from?: unknown;
  to?: unknown;
}

/** How ids are named. Each resolves to undefined when it does not know. */
export interface HistoryNames {
  sprint?(id: string): string | undefined;
  member?(id: string): string | undefined;
  milestone?(id: string): string | undefined;
  priority?(id: string): string | undefined;
  type?(id: string): string | undefined;
  /** The id of the item with this number: `ENG-412`. */
  item?(number: number): string | undefined;
}

const STATUS: Record<string, string> = {
  todo: 'To do',
  'in-progress': 'In progress',
  done: 'Done',
  canceled: 'Canceled',
};
const FEATURE_STATUS: Record<string, string> = {
  'on-track': 'On track',
  'at-risk': 'At risk',
  'off-track': 'Off track',
  done: 'Done',
};

const LABEL: Record<string, string> = {
  title: 'Title',
  status: 'Status',
  typeId: 'Type',
  sprintId: 'Sprint',
  assigneeId: 'Assignee',
  priorityId: 'Priority',
  milestoneId: 'Milestone',
  points: 'Points',
  tags: 'Tags',
  championIds: 'Champions',
  featureStatus: 'Stated status',
  featureStatusNote: 'Status note',
};

const empty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

function named(field: string, value: unknown, names: HistoryNames): string {
  if (empty(value)) return 'none';
  const one = (lookup: ((id: string) => string | undefined) | undefined, id: unknown) =>
    (typeof id === 'string' && lookup?.(id)) || 'something else';
  switch (field) {
    case 'status':
      return STATUS[String(value)] ?? String(value);
    case 'featureStatus':
      return FEATURE_STATUS[String(value)] ?? String(value);
    case 'sprintId':
      return one(names.sprint, value);
    case 'assigneeId':
      return one(names.member, value);
    case 'milestoneId':
      return one(names.milestone, value);
    case 'priorityId':
      return one(names.priority, value);
    case 'typeId':
      return one(names.type, value);
    case 'championIds':
      return (value as unknown[]).map((id) => one(names.member, id)).join(', ');
    case 'tags':
      return (value as unknown[]).map(String).join(', ');
    default:
      return String(value);
  }
}

/** One change, as a sentence without its subject: "Status: To do → Done". */
export function describeChange(change: ItemChange, names: HistoryNames = {}): string {
  const { field, from, to } = change;
  if (field === 'created') return 'Made official';
  if (field === 'body') return 'Description changed';
  if (field === 'featureStatusSetAt') return '';
  if (field === 'refs') return 'Links to its document changed';
  if (field === 'parent-of' || field === 'blocks') {
    const added = !empty(to);
    const other = names.item?.(Number(added ? to : from)) ?? `item ${String(added ? to : from)}`;
    if (field === 'parent-of')
      return added ? `Became the parent of ${other}` : `No longer the parent of ${other}`;
    return added ? `Now blocks ${other}` : `No longer blocks ${other}`;
  }
  const label = LABEL[field] ?? field;
  if (field === 'featureStatusNote')
    return empty(to) ? `${label} removed` : `${label}: ${String(to)}`;
  return `${label}: ${named(field, from, names)} → ${named(field, to, names)}`;
}

/** The changes worth showing, newest first. */
export function readableHistory<T extends ItemChange>(
  changes: readonly T[],
  names: HistoryNames = {},
): Array<{ change: T; text: string }> {
  return changes
    .map((change) => ({ change, text: describeChange(change, names) }))
    .filter((entry) => entry.text !== '')
    .reverse();
}
