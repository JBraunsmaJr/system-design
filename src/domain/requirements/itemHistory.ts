/**
 * What happened to a piece of work, and when: created, moved between
 * statuses, put into and taken out of sprints, re-estimated, deprioritized.
 *
 * A board shows how things stand. A retrospective asks how they got there -
 * what was added to the sprint after it started, where a ticket spent its
 * time, what was carried over - and none of that can be read from how things
 * stand. So every change to an item's status, sprint or points appends an
 * entry here, in the same edit as the change itself (the stores do it, see
 * withHistory), which also means undoing the change takes its entry back.
 *
 * The history is kept on the item (RequirementItem.history), so it goes
 * where the item goes: through a rename, into a saved file, to a
 * collaborator.
 *
 * It is recorded by the editor, in the document. That makes it exactly as
 * trustworthy as the document's editors - anyone who can change a ticket
 * could change what is written about it - and it is for a team to learn
 * from, not evidence about anyone. It says when, never who.
 *
 * Nothing is known about what happened before recording began: an item with
 * no entry for its sprint has simply been in it for as long as anyone can
 * say (see retrospective.ts).
 *
 * Pure: no React, no store.
 */
import type { RequirementItem } from './requirementsTypes.ts';

/** `promoted`: the item moved from a document to its workspace, `from` its
 * old id `to` its new one. What precedes it was recorded by the editor, in
 * the document. */
export type HistoryField = 'created' | 'status' | 'sprint' | 'points' | 'scope' | 'promoted';

/** Why work was added to a sprint that had already started. */
export type LateReason = 'bug' | 'dependency' | 'new-request' | 'carried-over' | 'other';

export const LATE_REASONS: readonly { id: LateReason; label: string; description: string }[] = [
  { id: 'bug', label: 'Bug', description: 'Something broke and could not wait.' },
  {
    id: 'dependency',
    label: 'Dependency',
    description: 'Other work in the sprint turned out to need it.',
  },
  { id: 'new-request', label: 'New request', description: 'Asked for after the sprint began.' },
  {
    id: 'carried-over',
    label: 'Carried over',
    description: 'Unfinished in an earlier sprint and moved here.',
  },
  { id: 'other', label: 'Other', description: 'Something else.' },
];

export const lateReasonLabel = (reason: LateReason | undefined): string =>
  LATE_REASONS.find((entry) => entry.id === reason)?.label ?? 'No reason given';

export function isLateReason(value: unknown): value is LateReason {
  return typeof value === 'string' && LATE_REASONS.some((entry) => entry.id === value);
}

export interface ItemHistoryEntry {
  /** Unique within the item. */
  id: string;
  /** When, as an ISO instant. */
  at: string;
  field: HistoryField;
  /** What it was. Absent when it was nothing: no sprint, no estimate. */
  from?: string | number;
  /** What it became. Absent when it became nothing. */
  to?: string | number;
  /** For a sprint entry: why, when it was added after the sprint began.
   * Asked for, never required. */
  reason?: LateReason;
  /**
   * Who made the change, on an entry the trusted store recorded for a
   * workspace's item. An entry without one was recorded by the editor, in
   * the document.
   */
  by?: { id?: string; name: string };
}

type Recorded = 'status' | 'sprint' | 'points' | 'scope';
type RecordedKey = 'status' | 'sprintId' | 'points' | 'scope';
const RECORDED: readonly { field: Recorded; key: RecordedKey }[] = [
  { field: 'status', key: 'status' },
  { field: 'sprint', key: 'sprintId' },
  { field: 'points', key: 'points' },
  // Deprioritized, kept in scope, or neither (scope.ts).
  { field: 'scope', key: 'scope' },
];

/** The most entries kept for one item. Past it the oldest go, the creation
 * entry excepted: an item that has changed this often has a recent history
 * worth far more than an old one. */
export const MAX_HISTORY_ENTRIES = 200;

let clock = (): string => new Date().toISOString();
let counter = 0;

/** The time entries are stamped with. */
export const historyNow = (): string => clock();

/** For tests: stamps entries with what `now` returns. Pass nothing to go
 * back to the real time. */
export function setHistoryClock(now?: () => string): void {
  clock = now ?? (() => new Date().toISOString());
}

/** An id for a new entry: unique among one item's entries, including ones
 * a collaborator is adding to the same item at the same moment. */
export function newHistoryEntryId(): string {
  counter = (counter + 1) % 1_000_000;
  return `h-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const valueOf = (value: unknown): string | number | undefined =>
  typeof value === 'string' && value !== ''
    ? value
    : typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;

/** The entry for an item moving from a document to its workspace. */
export function promotedEntry(
  from: string,
  to: string,
  at: string = historyNow(),
): ItemHistoryEntry {
  return { id: newHistoryEntryId(), at, field: 'promoted', from, to };
}

/** The entry for an item coming into being. */
export function createdEntry(at: string = historyNow()): ItemHistoryEntry {
  return { id: newHistoryEntryId(), at, field: 'created' };
}

/**
 * The entries a change to an item adds: one for each of status, sprint and
 * points that the patch actually changes. A patch that sets a field to what
 * it already is adds nothing.
 */
export function entriesForChange(
  before: Pick<RequirementItem, RecordedKey>,
  patch: Partial<RequirementItem>,
  at: string = historyNow(),
): ItemHistoryEntry[] {
  const entries: ItemHistoryEntry[] = [];
  for (const { field, key } of RECORDED) {
    if (!(key in patch)) continue;
    const from = valueOf(before[key]);
    const to = valueOf(patch[key]);
    if (from === to) continue;
    entries.push({
      id: newHistoryEntryId(),
      at,
      field,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
    });
  }
  return entries;
}

/** `history` with `entries` added, bounded. */
export function appendHistory(
  history: readonly ItemHistoryEntry[] | undefined,
  entries: readonly ItemHistoryEntry[],
): ItemHistoryEntry[] {
  const next = [...(history ?? []), ...entries];
  if (next.length <= MAX_HISTORY_ENTRIES) return next;
  const created = next.find((entry) => entry.field === 'created');
  const recent = next.filter((entry) => entry !== created).slice(-(MAX_HISTORY_ENTRIES - 1));
  return created ? [created, ...recent] : recent;
}

/**
 * `item` after `patch`, with what the patch changed written into its
 * history. What every store that keeps an item as one value does on an
 * update. A `history` in the patch itself is ignored: the history is only
 * ever added to here.
 */
export function withHistory<T extends RequirementItem>(
  item: T,
  patch: Partial<RequirementItem>,
  at: string = historyNow(),
): T {
  const { history: _ignored, ...rest } = patch;
  void _ignored;
  // A document's copy of a workspace item has no history of its own: what
  // happened to the item is recorded in the workspace.
  if (item.workspace) return { ...item, ...rest };
  const entries = entriesForChange(item, rest, at);
  const next = { ...item, ...rest };
  return entries.length > 0 ? { ...next, history: appendHistory(item.history, entries) } : next;
}

/** `history` with the reason for one of its sprint entries set, or cleared. */
export function withHistoryReason(
  history: readonly ItemHistoryEntry[] | undefined,
  entryId: string,
  reason: LateReason | undefined,
): ItemHistoryEntry[] {
  return (history ?? []).map((entry) => {
    if (entry.id !== entryId || entry.field !== 'sprint') return entry;
    const { reason: _was, ...rest } = entry;
    void _was;
    return reason ? { ...rest, reason } : rest;
  });
}

const FIELDS: readonly HistoryField[] = [
  'created',
  'status',
  'sprint',
  'points',
  'scope',
  'promoted',
];

/**
 * A history read from a file or a peer: entries that are not entries
 * dropped, the rest in the order things happened. Undefined when there is
 * nothing, so an item with no history has no `history` key at all.
 */
/** Who an entry says made the change, when it says. */
function whoOf(raw: unknown): { by?: { id?: string; name: string } } {
  if (!raw || typeof raw !== 'object') return {};
  const { id, name } = raw as Record<string, unknown>;
  const known = typeof id === 'string' && id !== '';
  if (typeof name === 'string' && name !== '') return { by: { ...(known ? { id } : {}), name } };
  // Someone the store has no name for is still someone.
  return known ? { by: { id, name: 'Someone' } } : {};
}

export function parseItemHistory(raw: unknown): ItemHistoryEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ItemHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, at, field, from, to, reason, by } = value as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) continue;
    if (!FIELDS.includes(field as HistoryField)) continue;
    seen.add(id);
    const cleanFrom = valueOf(from);
    const cleanTo = valueOf(to);
    out.push({
      id,
      at,
      field: field as HistoryField,
      ...(cleanFrom !== undefined ? { from: cleanFrom } : {}),
      ...(cleanTo !== undefined ? { to: cleanTo } : {}),
      ...(isLateReason(reason) ? { reason } : {}),
      ...whoOf(by),
    });
  }
  if (out.length === 0) return undefined;
  // Stable, so entries stamped with the same instant keep the order they
  // were written in.
  return out
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.index - b.index)
    .map(({ entry }) => entry)
    .slice(-MAX_HISTORY_ENTRIES);
}

/**
 * Sprint ids as they are once sprints have been renamed out from under an
 * item: `map` gives the new id for an old one, or null where there is none
 * any more. This is not something that happened to the work - its sprints
 * were re-identified, when a document's schedule became its workspace's
 * (scheduleAdoption.ts) - so nothing is added to the history: the item's
 * sprint and what its history says about sprints are rewritten in place.
 * Returns the item itself when nothing about it changes.
 */
export function withSprintsRemapped<T extends RequirementItem>(
  item: T,
  map: Readonly<Record<string, string | null>>,
): T {
  const renamed = (value: string | number | undefined) =>
    typeof value === 'string' && value in map ? (map[value] ?? undefined) : value;
  const sprintId = renamed(item.sprintId) as string | undefined;
  let touched = sprintId !== item.sprintId;
  const history = item.history?.map((entry) => {
    if (entry.field !== 'sprint') return entry;
    const from = renamed(entry.from);
    const to = renamed(entry.to);
    if (from === entry.from && to === entry.to) return entry;
    touched = true;
    const { from: _from, to: _to, ...rest } = entry;
    void _from;
    void _to;
    return {
      ...rest,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
    };
  });
  if (!touched) return item;
  return { ...item, sprintId, ...(history ? { history } : {}) };
}
