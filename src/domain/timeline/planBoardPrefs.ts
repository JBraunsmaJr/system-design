// Per-person display preferences for the Plan board. Stored in this
// browser's localStorage, keyed per document, and never written to the
// shared document - one collaborator collapsing the backlog or narrowing
// the board to a sprint must not change anyone else's view. Same
// namespacing and "a convenience, never a blocker" error handling as
// requirementsViewPrefs.ts.

import { SHOW_EVERYTHING, type BoardFilter } from './boardFilter';
import type { ScrumMode } from './scrum';
import { type BoardPeopleFilter, normalizeBoardPeopleFilter } from './boardPeopleFilter';

export interface PlanBoardPrefs {
  /** The backlog column is folded down to its rail. */
  backlogCollapsed?: boolean;
  /** Which program increment and sprints are showing - see boardFilter.ts. */
  filter?: BoardFilter;
  /** Cards in the backlog and in each sprint are in priority order, most
   * urgent first (see workPriority.ts), rather than the document's. */
  sortByPriority?: boolean;
  /** Whose cards are showing - see boardPeopleFilter.ts. */
  people?: BoardPeopleFilter;
  /** The board fills the window, one program increment at a time. */
  focusMode?: boolean;
  /** What scrum mode opens on: everything, or only what is stuck. */
  scrumMode?: ScrumMode;
  /** What Plan > Breakdown is showing. */
  breakdown?: BreakdownPrefs;
  /** How Plan > Gantt groups its rows. */
  ganttGrouping?: GanttGroupingMode;
  /** The groups folded there, of any grouping: their ids say which. */
  ganttFoldedGroups?: string[];
}

const GANTT_GROUPING_MODES = ['none', 'epic', 'parent', 'sprint', 'type'] as const;
export type GanttGroupingMode = (typeof GANTT_GROUPING_MODES)[number];

export interface BreakdownPrefs {
  /** Null for every increment. Left out until one is chosen, which is the
   * increment under way. */
  piId?: string | null;
  hideDone?: boolean;
  onlyBlocked?: boolean;
}

const KEY_PREFIX = 'system-design-editor:plan-board:';

function keyFor(documentId: string | undefined): string {
  return `${KEY_PREFIX}${documentId ?? 'default'}`;
}

/** Anything that is not a well-formed filter becomes "show everything". */
export function normalizeBoardFilter(value: unknown): BoardFilter {
  if (!value || typeof value !== 'object') return SHOW_EVERYTHING;
  const { piId, sprintIds } = value as { piId?: unknown; sprintIds?: unknown };
  if (typeof piId !== 'string' || piId === '') return SHOW_EVERYTHING;
  const ids =
    Array.isArray(sprintIds) && sprintIds.every((id) => typeof id === 'string')
      ? (sprintIds as string[])
      : [];
  return { piId, sprintIds: ids };
}

function normalizeBreakdownPrefs(value: unknown): BreakdownPrefs {
  if (!value || typeof value !== 'object') return {};
  const { piId, hideDone, onlyBlocked } = value as Record<string, unknown>;
  return {
    ...(piId === null || typeof piId === 'string' ? { piId } : {}),
    ...(hideDone === true ? { hideDone } : {}),
    ...(onlyBlocked === true ? { onlyBlocked } : {}),
  };
}

/** Returns {} for a missing, unreadable or malformed entry - including
 * outside a browser, where localStorage doesn't exist at all. Each field is
 * validated on its own, so one bad field doesn't discard the other. */
export function loadPlanBoardPrefs(documentId?: string): PlanBoardPrefs {
  try {
    const raw = localStorage.getItem(keyFor(documentId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const prefs: PlanBoardPrefs = {};
    if (typeof parsed.backlogCollapsed === 'boolean') {
      prefs.backlogCollapsed = parsed.backlogCollapsed;
    }
    if ('filter' in parsed) prefs.filter = normalizeBoardFilter(parsed.filter);
    if (typeof parsed.sortByPriority === 'boolean') prefs.sortByPriority = parsed.sortByPriority;
    if ('people' in parsed) prefs.people = normalizeBoardPeopleFilter(parsed.people);
    if (typeof parsed.focusMode === 'boolean') prefs.focusMode = parsed.focusMode;
    if (parsed.scrumMode === 'status' || parsed.scrumMode === 'stuck') {
      prefs.scrumMode = parsed.scrumMode;
    }
    if ('breakdown' in parsed) prefs.breakdown = normalizeBreakdownPrefs(parsed.breakdown);
    const grouping = GANTT_GROUPING_MODES.find((mode) => mode === parsed.ganttGrouping);
    if (grouping) prefs.ganttGrouping = grouping;
    const folded = parsed.ganttFoldedGroups;
    if (Array.isArray(folded) && folded.every((id) => typeof id === 'string')) {
      prefs.ganttFoldedGroups = folded;
    }
    return prefs;
  } catch {
    return {};
  }
}

/** Merges `patch` into whatever is already stored for this document.
 * Failures (quota, private browsing) are silently skipped. */
export function savePlanBoardPrefs(documentId: string | undefined, patch: PlanBoardPrefs): void {
  try {
    const next = { ...loadPlanBoardPrefs(documentId), ...patch };
    localStorage.setItem(keyFor(documentId), JSON.stringify(next));
  } catch {
    // A preference that fails to save just isn't remembered next time.
  }
}
