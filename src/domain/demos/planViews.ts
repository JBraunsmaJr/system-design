/**
 * The plan as a demo shows it (pure).
 *
 * A plan segment puts part of the Plan tab on stage: a Gantt chart of the
 * whole plan, one PI or one epic; a summary of one PI or of one sprint;
 * where the features stand; a retrospective of a sprint or a PI; what a
 * release or a sprint delivered; or how the last sprints went. It holds only what to show (demoTypes.ts) - never a
 * copy of the plan - so what is on stage is the plan as it stands when it is shown.
 *
 * This works out what there is to draw. Everything is sized as a fraction
 * of the time shown, so the stage can draw it at whatever size it is, and
 * everything is bounded: a stage is read from across a room, so past a
 * handful of rows the rest are counted rather than drawn.
 */
import {
  formatPlanDate,
  formatPlanDateInFull,
  formatPlanDateRange,
  MONTHS,
} from '../timeline/planDates';
import {
  describeObjectivesSummary,
  getObjectiveCommitmentMeta,
  businessValueOf,
  realizedBusinessValueOf,
  summarizeObjectives,
} from '../requirements/objectives.ts';
import { getItemType, isItemWorkable } from '../requirements/requirementsRegistry.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import {
  getAllEpicsWithInferredSchedule,
  getChildItemsForParent,
} from '../timeline/epicScheduling.ts';
import {
  getMilestoneColor,
  getMilestoneRelatedItemIds,
  type Milestone,
} from '../timeline/milestones.ts';
import {
  computeSprintDateRanges,
  formatISODate,
  getSprintActiveReservations,
  parseISODate,
  type ProgramIncrement,
  type Sprint,
} from '../timeline/programIncrements.ts';
import {
  isDone,
  isDropped,
  isNotStarted,
  isUnderWay,
  resolveStatus,
  type Workflow,
  workflowOf,
} from '../requirements/workflow.ts';
import {
  buildReleaseIndex,
  isRelease,
  isShipped,
  plannedWork,
  releaseAfter,
  releaseLabel,
  releaseOutline,
  SECURITY_WORK,
  type ReleaseOutlineSection,
  sectionsByEpic,
  summarizeRelease,
} from '../timeline/releases.ts';
import { computeSprintCapacity } from '../timeline/teamCapacity.ts';
import {
  computeFeatureHealth,
  countFeatureStatuses,
  FEATURE_STATUS_LABELS,
  type FeatureHealth,
  type FeatureStatus,
} from '../timeline/featureHealth.ts';
import { lateReasonLabel } from '../requirements/itemHistory.ts';
import {
  computeRetrospective,
  defaultRetroScope,
  defaultReviewScope,
  formatRetroDays,
  type RetroCount,
  type RetroScope,
  type RetroTicket,
  retroScopes,
} from '../timeline/retrospective.ts';
import { computeTrend, type Trend } from '../timeline/trend.ts';
import type { TeamDocument } from '../timeline/teamTypes.ts';
import { isSecurityItem } from '../requirements/requirementsRegistry.ts';
import { type SecurityDemo, securityDemoOf } from '../security/releaseSecurityDemo.ts';
import type { SecurityDocument } from '../security/securityTypes.ts';
import type { PlanSegment } from './demoTypes.ts';

/** What a release segment says of the release after it. */
export type ReleaseNext = Pick<PlanSegment, 'next' | 'nextReleaseId'>;

/** The plan a demo is shown from: the document's own, as it is now. */
export interface PlanSources {
  requirements: RequirementsDocument;
  programIncrements: readonly ProgramIncrement[];
  milestones: readonly Milestone[];
  team: TeamDocument;
  /** The workspace's security record, for its releases. Left out where there
   * is none, or it has yet to arrive. */
  security?: SecurityDocument;
  /** ISO date. Draws the "today" line and says whether a sprint is over.
   * Left out, neither is shown. */
  today?: string;
  /** The instant a retrospective is measured up to. Left out, it is now -
   * or the end of `today`, when that is another day. */
  now?: number;
}

/** Rows a Gantt chart draws; the rest are counted. */
export const MAX_GANTT_ROWS = 10;
/** The same when every row is a work item: asked for, so more are let in,
 * at the smallest size that can still be read. */
export const MAX_GANTT_ITEM_ROWS = 16;
/** Lines a summary lists in one column; the rest are counted. */
export const MAX_SUMMARY_LINES = 7;
/** Features listed at once, each with a line saying why. More than this
 * go on to further pages, a beat each: none are left out. Where flagged
 * features open in place, one with work to show is given the room of two. */
export const MAX_FEATURE_ROWS = 6;
/** Flagged work shown beneath a feature that is open, or shown alone; more
 * goes on to a further beat. */
export const MAX_FLAGGED_ITEMS = 4;
/** Tickets a retrospective lists in each column beside its figures; the
 * rest are counted. */
export const MAX_RETRO_LINES = 4;
/** Tickets on a beat that shows one of a retrospective's lists alone. More
 * go on to a further beat: none are left out. */
export const MAX_RETRO_PAGE = 7;
/** Work items on a beat about one epic of a release, or about the release
 * after it. More go on to a further beat: none are left out. */
export const MAX_RELEASE_PAGE = 7;
/** Vulnerabilities on a beat about what was resolved, each a short line. More
 * go on to a further beat. */
const MAX_RESOLVED_PAGE = 10;
/** Epics on a release's overview. More go on to a further beat. */
export const MAX_RELEASE_EPICS = 6;
/** Beats spent on what is outstanding; the rest is counted. */
const MAX_OUTSTANDING_PAGES = 3;
/** Marker lanes above the chart; later markers share the last one. */
const MAX_MARKER_LANES = 3;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Gantt
// ---------------------------------------------------------------------------

export interface PlanGanttSprint {
  id: string;
  name: string;
  /** The name without what every sprint shown starts with ("Sprint "), for
   * when there are too many to write in full. The name when that leaves
   * nothing. */
  shortName: string;
  piId: string;
  startDate: string;
  endDate: string;
  goal: string;
  /** Fractions of the time shown. */
  start: number;
  width: number;
}

export interface PlanGanttMarker {
  id: string;
  name: string;
  date: string;
  color: string;
  /** Fraction of the time shown. */
  at: number;
  lane: number;
  /** Which side of its diamond the name is written on. */
  side: 'left' | 'right';
}

export interface PlanGanttRow {
  /** The item's id: "EPIC-3". */
  id: string;
  kind: 'epic' | 'item';
  title: string;
  color: string;
  start: number;
  width: number;
  /** Not everything under it is scheduled yet: where it ends is not known. */
  openEnded: boolean;
  /** Work items done and in all. For a work item, 0 or 1 of 1. */
  done: number;
  total: number;
  /** The sprints it has work in. */
  sprintIds: string[];
}

export interface PlanGantt {
  view: 'gantt';
  /** What is charted: "Whole plan", a PI's name, or an epic's. */
  heading: string;
  /** What the rows are: 'row' when epics and work outside any epic are
   * both there. */
  rowNoun: 'epic' | 'item' | 'row';
  startDate: string;
  endDate: string;
  pis: { id: string; name: string; start: number; width: number }[];
  sprints: PlanGanttSprint[];
  markers: PlanGanttMarker[];
  markerLanes: number;
  rows: PlanGanttRow[];
  /** Rows there was no room for. */
  hiddenRows: number;
  /** Every row, drawn or not, for showing one sprint's (ganttInSprint). */
  everyRow: PlanGanttRow[];
  /** Work under the epic charted that is in no sprint yet. */
  unscheduled: number;
  /** Where today is, when it is within the time shown. */
  today?: number;
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export interface PlanSummaryLine {
  id: string;
  title: string;
  /** "Committed · 8", "5 pts" - said after the title. */
  note: string;
  color: string;
}

export interface PlanLoad {
  id: string;
  name: string;
  dates: string;
  /** Points planned into the sprint. */
  planned: number;
  /** Points the team has for it after reservations and time off. */
  capacity: number;
  /** Points of the work that is done. */
  done: number;
}

export interface PlanPiSummary {
  view: 'pi';
  heading: string;
  dates: string;
  goal: string;
  objectives: PlanSummaryLine[];
  hiddenObjectives: number;
  /** "Planned 24 · Realized 20 · 83% achieved (3 of 4 evaluated)", or
   * empty when the PI has no objectives. */
  objectivesTotal: string;
  sprints: PlanLoad[];
  markers: { id: string; name: string; date: string; color: string }[];
}

export interface PlanSprintSummary {
  view: 'sprint';
  heading: string;
  piName: string;
  dates: string;
  goal: string;
  load: PlanLoad;
  /** Work items in the sprint, and how many of them are done. */
  total: number;
  doneCount: number;
  done: PlanSummaryLine[];
  hiddenDone: number;
  /** Everything not done. */
  remaining: PlanSummaryLine[];
  hiddenRemaining: number;
  /** The sprint has ended: what is not done carries over. */
  over: boolean;
}

/** A work item that puts a feature at risk or off track, with enough said
 * of it to be understood without looking it up. */
export interface PlanFlaggedItem {
  id: string;
  title: string;
  severity: 'off-track' | 'at-risk';
  /** Why, in a few words: "Left over from Sprint 1". Anything else it
   * names is named by title as well as id. */
  label: string;
  /** Where it stands: its status, who has it, its points, its sprint. */
  facts: string[];
}

/** One feature: an epic, where it stands and why. */
export interface PlanFeatureRow {
  id: string;
  title: string;
  status: FeatureStatus;
  statusLabel: string;
  /** Somebody stated the status; it is not what the plan works out to. */
  stated: boolean;
  /** Why they did, in their words. */
  note: string;
  /** "The plan works out to at risk", when that differs from what was
   * stated. */
  calculated: string;
  /** Who champions it, by name, the primary first. */
  champions: string[];
  done: number;
  total: number;
  /** The next marker it is due for: "Pilot · Jan 7". */
  marker: string;
  /** One line for a list: the note, else how much work is flagged and
   * what for. */
  why: string;
  /** At risk or off track: what stepping through the flagged ones stops at. */
  isFlagged: boolean;
  /** The work the plan flags beneath it, the worst first; all of it. */
  flagged: PlanFlaggedItem[];
}

/** Where the features stand: all of them, or one champion's. */
export interface PlanFeatures {
  view: 'features';
  heading: string;
  /** "As of Dec 8". */
  detail: string;
  /** Whose these are: a team member's id, 'none' for the features nobody
   * on the team champions, or '' when they are everybody's. */
  group: string;
  /** How many are at each status, worst first; none left out. */
  counts: { status: FeatureStatus; label: string; count: number }[];
  /** The ones on this page, worst first. */
  rows: PlanFeatureRow[];
  /** Which page this is, from 1, and how many there are (featurePages). */
  page: number;
  pages: number;
  /** Flagged features open where they are listed (stepping 'flagged'), so
   * the pages leave them the room to. */
  opens: boolean;
  /** All of them, on every page. */
  everyRow: PlanFeatureRow[];
}

/** One figure, large, with what it counts. */
export interface PlanTile {
  id: string;
  label: string;
  count: number;
  /** In points, where the count has any. */
  points?: number;
  tone?: 'good' | 'watch';
}

/** One figure of a retrospective: how many tickets, and their points. */
export interface PlanRetroTile extends PlanTile {
  id: 'committed' | 'added' | 'removed' | 'done' | 'open' | 'dropped' | 'deprioritized';
  points: number;
}

export interface PlanDetailLine extends PlanSummaryLine {
  /** Said in full where the list has the stage to itself:
   * "Bug · added Jan 9 · 3 pts · Done". */
  detail: string;
}

/** Tickets a retrospective names: the ones whose story is worth telling. */
export interface PlanRetroList {
  id: 'added' | 'open' | 'deprioritized' | 'removed';
  /** "Added after the start", "Carried over". */
  title: string;
  /** When there are none: "Nothing was added after the start". */
  empty: string;
  /** What is said of the list as a whole, on its own beat. */
  said: string;
  /** All of them. */
  lines: PlanDetailLine[];
}

export interface PlanRetroTime {
  id: string;
  label: string;
  color: string;
  /** "3.5 days" */
  days: string;
  /** Its share of all the time counted. */
  share: number;
}

/**
 * A sprint, or a program increment, looked back over (retrospective.ts):
 * what was committed to, what changed after the start and why, and what
 * was finished or carried over. About the work, never about who did it.
 */
export interface PlanRetro {
  view: 'retro';
  heading: string;
  /** "PI 2026.1 · Jan 5 – Jan 18, 2026 · Finished" */
  detail: string;
  goal: string;
  /** No work was planned into it. */
  empty: string;
  /** Said when nothing was recorded: the figures are how things stand. */
  note: string;
  tiles: PlanRetroTile[];
  /** "24 pts at the start, 27 pts at the end · 2 tickets re-estimated". */
  facts: string;
  /** The good signs, said as such; empty when there are none. */
  good: string;
  /** "Why work was added: Bug 2 · Scope change 1"; empty when none was. */
  reasons: string;
  /** Working days in each status. Empty unless the segment asks for it. */
  time: PlanRetroTime[];
  /** Added after the start and still open (or carried over) always, in
   * that order; then deprioritized and removed, only when something was. */
  lists: PlanRetroList[];
}

/** One epic of a release, or the work under none, and what was delivered. */
export interface PlanReleaseEpic {
  /** Its key in the release's notes: the epic's id, or OTHER_WORK. */
  key: string;
  /** Empty for the work under no epic. */
  id: string;
  title: string;
  /** "5 delivered" */
  count: string;
  /** How far along the epic is over all its releases; absent when there is
   * no epic to say it of. */
  progress?: { text: string; share: number };
  /** What was written to say about it. */
  note: string;
  /** The demo to play once its work has been shown. */
  demoId?: string;
  /** Everything delivered, however many beats it takes. */
  lines: PlanDetailLine[];
}

/** What a release, a sprint or a PI delivered, epic by epic, and what comes
 * next. */
export interface PlanRelease {
  view: 'release';
  heading: string;
  /** "Shipped Sep 15, 2026", "Planned for Sep 15, 2026" */
  detail: string;
  /** What the sprint or PI set out to do. */
  goal?: string;
  tiles: PlanTile[];
  /** Said when the release has nothing to show yet. */
  empty: string;
  /** The ones with something delivered. */
  epics: PlanReleaseEpic[];
  /** A release with scans, unless it is left out. */
  security?: PlanReleaseSecurity;
  /** What comes after: a release, sprint or PI. Absent when the segment does not ask for
   * it, or there is none. */
  next?: {
    /** "Checkout v2 GA 2.0.0" */
    heading: string;
    /** "Planned for Oct 30, 2026" */
    detail: string;
    goal?: string;
    /** "12 tickets", or that there are none yet. */
    count: string;
    lines: PlanDetailLine[];
  };
}

/** What a release segment says about security. */
export type ReleaseSecurityChoice = Pick<PlanSegment, 'security' | 'resolved'>;

/** What a release says about security: where its services stand, the work
 * delivered on it, and what is outstanding. `resolved` is empty unless the
 * segment asks for it: what is not shown is not in what is exported either. */
export interface PlanReleaseSecurity extends SecurityDemo {
  /** How many there are, listed or not. */
  resolvedCount: number;
  /** The security tickets done in it; they are under no epic here. */
  delivered: PlanDetailLine[];
  /** "3 delivered", "3 done" */
  deliveredCount: string;
  note: string;
  demoId?: string;
}

/** The last sprints or program increments side by side (trend.ts). */
export interface PlanTrend {
  view: 'trend';
  heading: string;
  /** "Sprint 1 to Sprint 6 · Jan 5 – Mar 29, 2026" */
  detail: string;
  trend: Trend;
  /** "27 pts finished in a sprint on average, of 31 committed to". */
  facts: string;
}

export type PlanView =
  | PlanGantt
  | PlanPiSummary
  | PlanSprintSummary
  | PlanFeatures
  | PlanRetro
  | PlanRelease
  | PlanTrend;

/** Why there is nothing to show. `missing` when what the segment points at
 * no longer exists, as opposed to not being there yet. */
export interface PlanUnavailable {
  view: null;
  missing: boolean;
  message: string;
}

const unavailable = (message: string, missing = false): PlanUnavailable => ({
  view: null,
  missing,
  message,
});

// ---------------------------------------------------------------------------

interface DatedSprint {
  sprint: Sprint;
  pi: ProgramIncrement;
  startDate: string;
  endDate: string;
}

/** Every sprint that has dates, earliest first. */
function datedSprints(programIncrements: readonly ProgramIncrement[]): DatedSprint[] {
  const out: DatedSprint[] = [];
  for (const pi of programIncrements) {
    if (!ISO_DATE.test(pi.startDate)) continue;
    const ranges = new Map(computeSprintDateRanges(pi).map((r) => [r.sprintId, r]));
    for (const sprint of pi.sprints) {
      const range = ranges.get(sprint.id);
      if (range) out.push({ sprint, pi, startDate: range.startDate, endDate: range.endDate });
    }
  }
  return out.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

const itemTitle = (item: RequirementItem) => item.title.trim() || 'Untitled';
const pointsOf = (item: RequirementItem) =>
  typeof item.points === 'number' && !Number.isNaN(item.points) ? item.points : 0;

/** How many characters every name starts with, ending at a space: the
 * "Sprint " of "Sprint 1.1", "Sprint 1.2". 0 when they share no word. */
function sharedLeadingWords(names: string[]): number {
  if (names.length < 2) return 0;
  let shared = names[0];
  for (const name of names) {
    let i = 0;
    while (i < shared.length && i < name.length && shared[i] === name[i]) i++;
    shared = shared.slice(0, i);
  }
  return shared.lastIndexOf(' ') + 1;
}

function ganttOf(segment: PlanSegment, sources: PlanSources): PlanGantt | PlanUnavailable {
  const workflow = workflowOf(sources.team.settings);
  const { requirements, programIncrements, milestones } = sources;
  const all = datedSprints(programIncrements);
  const dated = milestones.filter((m) => ISO_DATE.test(m.scheduledAt ?? ''));
  const wholePlan = !segment.epicId && !segment.piId;
  // Markers alone are a plan worth showing: a list of releases, say.
  if (all.length === 0 && !(wholePlan && dated.length > 0)) {
    return unavailable('The plan has no sprints yet');
  }

  // --- What is charted, and over which sprints -------------------------------
  let heading = 'Whole plan';
  let shown = all;
  let epic: RequirementItem | undefined;
  let children: RequirementItem[] = [];
  if (segment.epicId) {
    epic = requirements.items.find((i) => i.id === segment.epicId);
    if (!epic) return unavailable('This epic no longer exists', true);
    heading = `${epic.id} ${itemTitle(epic)}`;
    children = getChildItemsForParent(epic.id, requirements).filter((i) =>
      isItemWorkable(requirements, i),
    );
    const used = new Set(children.map((i) => i.sprintId).filter(Boolean));
    const mine = all.filter((s) => used.has(s.sprint.id));
    if (mine.length === 0) return unavailable('Nothing under this epic is in a sprint yet');
    // From its first sprint to its last, the ones between included.
    const from = mine[0].startDate;
    const to = mine.map((s) => s.endDate).sort()[mine.length - 1];
    shown = all.filter((s) => s.endDate >= from && s.startDate <= to);
  } else if (segment.piId) {
    const pi = programIncrements.find((p) => p.id === segment.piId);
    if (!pi) return unavailable('This program increment no longer exists', true);
    heading = pi.name;
    shown = all.filter((s) => s.pi.id === pi.id);
    if (shown.length === 0) return unavailable('This program increment has no sprints yet');
  }

  // The time shown is the sprints charted - and, so that no release is left
  // off, every marker of the whole plan or every marker tied to the epic,
  // wherever it falls. A PI's chart keeps to the PI.
  const reaching = wholePlan
    ? dated
    : epic
      ? dated.filter((m) => getMilestoneRelatedItemIds(m).includes(epic.id))
      : [];
  const starts = [...shown.map((s) => s.startDate), ...reaching.map((m) => m.scheduledAt)].sort();
  const ends = [...shown.map((s) => s.endDate), ...reaching.map((m) => m.scheduledAt)].sort();
  let startDate = starts[0];
  let endDate = ends[ends.length - 1];
  if (shown.length === 0) {
    // Nothing but markers: a week either side, so none sits on the edge.
    startDate = formatISODate(parseISODate(startDate) - 7);
    endDate = formatISODate(parseISODate(endDate) + 7);
  }
  const origin = parseISODate(startDate);
  const days = parseISODate(endDate) - origin + 1;
  /** A span of days as fractions of the time shown, cut to it. */
  const span = (from: string, to: string) => {
    const a = Math.max(0, parseISODate(from) - origin);
    const b = Math.min(days, parseISODate(to) - origin + 1);
    return { start: a / days, width: Math.max(0, b - a) / days };
  };

  const shared = sharedLeadingWords(shown.map((s) => s.sprint.name));
  const sprints: PlanGanttSprint[] = shown.map((s) => ({
    id: s.sprint.id,
    name: s.sprint.name,
    shortName: s.sprint.name.slice(shared).trim() || s.sprint.name,
    piId: s.pi.id,
    startDate: s.startDate,
    endDate: s.endDate,
    goal: s.sprint.goal?.trim() ?? '',
    ...span(s.startDate, s.endDate),
  }));
  const shownSprintIds = new Set(sprints.map((s) => s.id));
  const sprintById = new Map(all.map((s) => [s.sprint.id, s]));

  const pis: PlanGantt['pis'] = [];
  for (const s of shown) {
    const at = span(s.startDate, s.endDate);
    const last = pis[pis.length - 1];
    if (last && last.id === s.pi.id) last.width = at.start + at.width - last.start;
    else pis.push({ id: s.pi.id, name: s.pi.name, ...at });
  }

  // --- Markers ---------------------------------------------------------------
  const lanes: number[] = [];
  const markers: PlanGanttMarker[] = dated
    .filter((m) => m.scheduledAt >= startDate && m.scheduledAt <= endDate)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id))
    .map((m) => {
      const at = (parseISODate(m.scheduledAt) - origin + 0.5) / days;
      // Roughly how much of the width the name takes at the stage's size.
      const length = 0.03 + Math.min(m.name.length, 28) * 0.0085;
      const side: 'left' | 'right' = at + length > 1 ? 'left' : 'right';
      const from = side === 'right' ? at - 0.01 : at - length;
      const to = side === 'right' ? at + length : at + 0.01;
      let lane = lanes.findIndex((end) => end <= from);
      if (lane === -1) lane = Math.min(lanes.length, MAX_MARKER_LANES - 1);
      lanes[lane] = Math.max(lanes[lane] ?? 0, to);
      return {
        id: m.id,
        name: m.name,
        date: m.scheduledAt,
        color: getMilestoneColor(m),
        at,
        lane,
        side,
      };
    });

  // --- Rows ------------------------------------------------------------------
  const typeColor = (item: RequirementItem) =>
    getItemType(requirements, item.typeId)?.color ?? '#8b90a0';
  /** A work item's row: the sprint it is in. */
  const itemRow = (item: RequirementItem): PlanGanttRow | null => {
    const sprint = item.sprintId ? sprintById.get(item.sprintId) : undefined;
    if (!sprint || !shownSprintIds.has(sprint.sprint.id)) return null;
    return {
      id: item.id,
      kind: 'item',
      title: itemTitle(item),
      color: resolveStatus(workflow, item.status).color,
      ...span(sprint.startDate, sprint.endDate),
      openEnded: false,
      done: isDone(workflow, item) ? 1 : 0,
      total: 1,
      sprintIds: [sprint.sprint.id],
    };
  };

  let rowNoun: PlanGantt['rowNoun'] = 'item';
  let candidates: PlanGanttRow[];
  let unscheduled = 0;
  if (epic) {
    candidates = children.map(itemRow).filter((r): r is PlanGanttRow => r !== null);
    unscheduled = children.filter((i) => !i.sprintId || !sprintById.has(i.sprintId)).length;
  } else {
    const epics = getAllEpicsWithInferredSchedule(
      requirements,
      [...programIncrements],
      [...milestones],
      workflow,
    );
    const isEpic = new Set(epics.map(({ epic: item }) => item.id));
    const work = requirements.items.filter(
      (i) => !isEpic.has(i.id) && isItemWorkable(requirements, i) && !isDropped(workflow, i),
    );
    if (epics.length > 0 && segment.rows !== 'items') {
      rowNoun = 'epic';
      candidates = [];
      for (const { epic: item, schedule } of epics) {
        const inSprints = schedule.scheduledSprintIds
          .map((id) => sprintById.get(id))
          .filter((s): s is DatedSprint => s !== undefined);
        if (inSprints.length === 0) continue;
        const from = inSprints.map((s) => s.startDate).sort()[0];
        const to = inSprints.map((s) => s.endDate).sort()[inSprints.length - 1];
        if (to < startDate || from > endDate) continue;
        candidates.push({
          id: item.id,
          kind: 'epic',
          title: itemTitle(item),
          color: typeColor(item),
          ...span(from, to),
          openEnded: !schedule.isFullyScheduled,
          done: schedule.completedChildrenCount,
          total: schedule.totalChildrenCount,
          sprintIds: inSprints.map((s) => s.sprint.id).filter((id) => shownSprintIds.has(id)),
        });
      }
      // Work under no epic has a row of its own: an epic's row stands for
      // its work, and nothing stands for this.
      const underAnEpic = new Set(epics.flatMap(({ schedule }) => schedule.childItemIds));
      const loose = work
        .filter((i) => !underAnEpic.has(i.id))
        .map(itemRow)
        .filter((r): r is PlanGanttRow => r !== null);
      if (loose.length > 0) {
        rowNoun = candidates.length > 0 ? 'row' : 'item';
        candidates.push(...loose);
      }
    } else {
      // Asked for, or a plan without epics: the work itself.
      candidates = work.map(itemRow).filter((r): r is PlanGanttRow => r !== null);
    }
  }
  // Earliest first; rows that start together keep the document's order.
  const ordered = candidates
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.start - b.row.start || a.index - b.index)
    .map(({ row }) => row);

  const maxRows = rowNoun === 'item' ? MAX_GANTT_ITEM_ROWS : MAX_GANTT_ROWS;

  const today =
    sources.today && sources.today >= startDate && sources.today <= endDate
      ? (parseISODate(sources.today) - origin + 0.5) / days
      : undefined;

  return {
    view: 'gantt',
    heading,
    rowNoun,
    startDate,
    endDate,
    pis,
    sprints,
    markers,
    markerLanes: lanes.length,
    rows: ordered.slice(0, maxRows),
    hiddenRows: Math.max(0, ordered.length - maxRows),
    everyRow: ordered,
    unscheduled,
    ...(today !== undefined ? { today } : {}),
  };
}

/** What a sprint was planned to take, has room for and has finished. */
function loadOf(s: DatedSprint, sources: PlanSources): PlanLoad {
  const { requirements, team } = sources;
  const workflow = workflowOf(team.settings);
  const capacity = computeSprintCapacity(
    s.sprint,
    { startDate: s.startDate, endDate: s.endDate },
    team,
    requirements.items,
    getSprintActiveReservations(s.pi.reservations, s.sprint.id),
  );
  let done = 0;
  for (const item of requirements.items) {
    if (item.sprintId === s.sprint.id && isDone(workflow, item)) done += pointsOf(item);
  }
  return {
    id: s.sprint.id,
    name: s.sprint.name,
    dates: `${formatPlanDate(s.startDate)} – ${formatPlanDate(s.endDate)}`,
    planned: capacity.totalAssignedPoints,
    capacity: capacity.totalCapacityPoints,
    done,
  };
}

function piSummaryOf(segment: PlanSegment, sources: PlanSources): PlanPiSummary | PlanUnavailable {
  const { requirements, programIncrements, milestones } = sources;
  if (!segment.piId) return unavailable('No program increment chosen yet');
  const pi = programIncrements.find((p) => p.id === segment.piId);
  if (!pi) return unavailable('This program increment no longer exists', true);
  const mine = datedSprints([pi]);
  if (mine.length === 0) return unavailable('This program increment has no sprints yet');
  const startDate = mine[0].startDate;
  const endDate = mine.map((s) => s.endDate).sort()[mine.length - 1];

  const summary = summarizeObjectives(requirements, pi.id);
  const objectives: PlanSummaryLine[] = summary.objectives.map((item) => {
    const commitment = getObjectiveCommitmentMeta(item.objectiveCommitment);
    const planned = businessValueOf(item);
    const realized = realizedBusinessValueOf(item);
    return {
      id: item.id,
      title: itemTitle(item),
      note: [
        commitment.label,
        planned !== undefined && `value ${planned}`,
        realized !== undefined && `realized ${realized}`,
      ]
        .filter(Boolean)
        .join(' · '),
      color: commitment.id === 'stretch' ? '#8b90a0' : '#0FA36B',
    };
  });

  return {
    view: 'pi',
    heading: pi.name,
    dates: formatPlanDateRange(startDate, endDate),
    goal: pi.goal?.trim() ?? '',
    objectives: objectives.slice(0, MAX_SUMMARY_LINES),
    hiddenObjectives: Math.max(0, objectives.length - MAX_SUMMARY_LINES),
    objectivesTotal: objectives.length > 0 ? describeObjectivesSummary(summary) : '',
    sprints: mine.map((s) => loadOf(s, sources)),
    markers: milestones
      .filter((m) => ISO_DATE.test(m.scheduledAt ?? ''))
      .filter((m) => m.scheduledAt >= startDate && m.scheduledAt <= endDate)
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id))
      .slice(0, MAX_SUMMARY_LINES)
      .map((m) => ({
        id: m.id,
        name: m.name,
        date: formatPlanDate(m.scheduledAt),
        color: getMilestoneColor(m),
      })),
  };
}

function sprintSummaryOf(
  segment: PlanSegment,
  sources: PlanSources,
): PlanSprintSummary | PlanUnavailable {
  const { requirements, programIncrements } = sources;
  const workflow = workflowOf(sources.team.settings);
  if (!segment.sprintId) return unavailable('No sprint chosen yet');
  const found = datedSprints(programIncrements).find((s) => s.sprint.id === segment.sprintId);
  if (!found) {
    const exists = programIncrements.some((p) => p.sprints.some((s) => s.id === segment.sprintId));
    return exists
      ? unavailable('This sprint has no dates yet')
      : unavailable('This sprint no longer exists', true);
  }
  const items = requirements.items.filter(
    (i) =>
      i.sprintId === found.sprint.id && isItemWorkable(requirements, i) && !isDropped(workflow, i),
  );
  const line = (item: RequirementItem): PlanSummaryLine => {
    const points = pointsOf(item);
    return {
      id: item.id,
      title: itemTitle(item),
      note: [
        isDone(workflow, item) ? '' : resolveStatus(workflow, item.status).label,
        points ? `${points} ${points === 1 ? 'pt' : 'pts'}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      color: resolveStatus(workflow, item.status).color,
    };
  };
  const done = items.filter((i) => isDone(workflow, i)).map(line);
  // What is under way is said before what has not been started.
  const remaining = [
    ...items.filter((i) => isUnderWay(workflow, i)),
    ...items.filter((i) => isNotStarted(workflow, i)),
  ].map(line);

  return {
    view: 'sprint',
    heading: found.sprint.name,
    piName: found.pi.name,
    dates: formatPlanDateRange(found.startDate, found.endDate),
    goal: found.sprint.goal?.trim() ?? '',
    load: loadOf(found, sources),
    total: items.length,
    doneCount: done.length,
    done: done.slice(0, MAX_SUMMARY_LINES),
    hiddenDone: Math.max(0, done.length - MAX_SUMMARY_LINES),
    remaining: remaining.slice(0, MAX_SUMMARY_LINES),
    hiddenRemaining: Math.max(0, remaining.length - MAX_SUMMARY_LINES),
    over: sources.today !== undefined && sources.today > found.endDate,
  };
}

/**
 * The chart with only the rows that have work in one sprint - what a beat
 * about that sprint shows. The time shown stays as it was, so the picture
 * does not jump between beats; the rows are chosen from all of them, not
 * from the ones the whole chart had room for, so a sprint's work is seen
 * even when the plan's is too much to draw. Null when the sprint has none.
 */
export function ganttInSprint(chart: PlanGantt, sprintId: string): PlanGantt | null {
  const mine = chart.everyRow.filter((row) => row.sprintIds.includes(sprintId));
  if (mine.length === 0) return null;
  const max = mine.every((row) => row.kind === 'item') ? MAX_GANTT_ITEM_ROWS : MAX_GANTT_ROWS;
  return { ...chart, rows: mine.slice(0, max), hiddenRows: Math.max(0, mine.length - max) };
}

function featureRowOf(
  feature: FeatureHealth,
  team: TeamDocument,
  itemById: ReadonlyMap<string, RequirementItem>,
  sprintNames: ReadonlyMap<string, string>,
): PlanFeatureRow {
  // One card for each piece of work, with every reason it is flagged for.
  const flagged = new Map<string, PlanFlaggedItem>();
  const labels: string[] = [];
  for (const reason of feature.reasons) {
    // What blocks an item is named in its label, not flagged itself - by
    // title too: an id alone says nothing to someone who has not seen it.
    const blocker = reason.kind === 'blocked' ? itemById.get(reason.itemIds[1]) : undefined;
    const label = blocker ? `${reason.label}: ${itemTitle(blocker)}` : reason.label;
    const ids = reason.kind === 'blocked' ? reason.itemIds.slice(0, 1) : reason.itemIds;
    for (const id of ids) {
      const item = itemById.get(id);
      if (!item) continue;
      if (!labels.includes(label)) labels.push(label);
      const known = flagged.get(id);
      if (!known) {
        const assignee = team.members.find((m) => m.id === item.assigneeId)?.name;
        const points = pointsOf(item);
        const sprint = item.sprintId ? sprintNames.get(item.sprintId) : undefined;
        flagged.set(id, {
          id,
          title: itemTitle(item),
          severity: reason.severity,
          label,
          facts: [
            resolveStatus(workflowOf(team.settings), item.status).label,
            assignee ?? 'Unassigned',
            ...(points > 0 ? [`${points} ${points === 1 ? 'pt' : 'pts'}`] : []),
            sprint ?? 'Not in a sprint',
          ],
        });
      } else if (!known.label.split(' · ').includes(label)) {
        known.label = `${known.label} · ${label}`;
      }
    }
  }
  const note = feature.stated?.note ?? '';
  const summary =
    flagged.size > 0
      ? `${flagged.size} ${flagged.size === 1 ? 'item' : 'items'}: ${labels.slice(0, 2).join(' · ')}` +
        (labels.length > 2 ? ` (and ${labels.length - 2} more)` : '')
      : '';
  return {
    id: feature.epic.id,
    title: itemTitle(feature.epic),
    status: feature.status,
    statusLabel: FEATURE_STATUS_LABELS[feature.status],
    stated: feature.stated !== null,
    note,
    calculated:
      feature.stated && feature.calculated !== feature.status
        ? `The plan works out to ${FEATURE_STATUS_LABELS[feature.calculated].toLowerCase()}`
        : '',
    champions: (feature.champions?.championIds ?? [])
      .map((id) => team.members.find((m) => m.id === id)?.name)
      .filter((name): name is string => !!name),
    done: feature.done,
    total: feature.total,
    marker: feature.nextMarker
      ? `${feature.nextMarker.name} · ${formatPlanDate(feature.nextMarker.date)}`
      : '',
    why: note || summary,
    isFlagged: feature.status === 'off-track' || feature.status === 'at-risk',
    flagged: [...flagged.values()].sort(
      (a, b) => Number(b.severity === 'off-track') - Number(a.severity === 'off-track'),
    ),
  };
}

/** How many beats a feature's flagged work takes to show: at least one,
 * so a feature somebody stated to be at risk is still stopped at. */
export function flaggedParts(row: PlanFeatureRow): number {
  return Math.max(1, Math.ceil(row.flagged.length / MAX_FLAGGED_ITEMS));
}

/**
 * Features shared out over as few pages as show them all, in order. A page
 * has room for MAX_FEATURE_ROWS; where flagged features open in place
 * (`opens`), one with flagged work is given the room of two, so there is
 * space for it to open. They are shared out evenly, so eight are four and
 * four rather than six and two.
 */
function pageFeatureRows(rows: readonly PlanFeatureRow[], opens: boolean): PlanFeatureRow[][] {
  const fill = (room: number) => {
    const pages: PlanFeatureRow[][] = [];
    let left = 0;
    for (const row of rows) {
      const takes = opens && row.flagged.length > 0 ? 2 : 1;
      if (pages.length === 0 || takes > left) {
        pages.push([]);
        left = room;
      }
      pages[pages.length - 1].push(row);
      left -= takes;
    }
    return pages;
  };
  const full = fill(MAX_FEATURE_ROWS);
  // The least room a page can be given without needing another page.
  for (let room = 2; room < MAX_FEATURE_ROWS; room++) {
    const pages = fill(room);
    if (pages.length === full.length) return pages;
  }
  return full;
}

/** A list of features as the pages it takes to show them all: a page is
 * one beat. */
export function featurePages(plan: PlanFeatures): PlanFeatures[] {
  return pageFeatureRows(plan.everyRow, plan.opens).map((rows, i) => ({
    ...plan,
    page: i + 1,
    rows,
  }));
}

const FEATURE_COUNT_ORDER: FeatureStatus[] = ['off-track', 'at-risk', 'on-track', 'done'];

/**
 * The lists of features a segment shows, each on its first page: one list,
 * or with `champions: 'each'` a list for every team member who champions
 * something, in the team's order, then one for the features nobody on the
 * team champions. A feature with two champions is in both of their lists.
 */
export function resolveFeatureGroups(
  segment: PlanSegment,
  sources: PlanSources,
): PlanFeatures[] | PlanUnavailable {
  const today = sources.today ?? planToday();
  const all = computeFeatureHealth({ ...sources, today });
  if (all.length === 0) return unavailable('No epics yet');
  const itemById = new Map(sources.requirements.items.map((i) => [i.id, i]));
  const sprintNames = new Map(
    sources.programIncrements.flatMap((pi) => pi.sprints.map((s) => [s.id, s.name] as const)),
  );
  const list = (features: FeatureHealth[], heading: string, group: string): PlanFeatures => {
    const counts = countFeatureStatuses(features);
    const everyRow = features.map((f) => featureRowOf(f, sources.team, itemById, sprintNames));
    const opens = segment.stepping === 'flagged';
    const paged = pageFeatureRows(everyRow, opens);
    return {
      view: 'features',
      heading,
      detail: `As of ${formatPlanDate(today)}`,
      group,
      counts: FEATURE_COUNT_ORDER.map((status) => ({
        status,
        label: FEATURE_STATUS_LABELS[status].toLowerCase(),
        count: counts[status],
      })),
      rows: paged[0] ?? [],
      page: 1,
      pages: Math.max(1, paged.length),
      opens,
      everyRow,
    };
  };
  const championedBy = (memberId: string) =>
    all.filter((f) => f.champions?.championIds.includes(memberId));

  if (segment.championId) {
    const member = sources.team.members.find((m) => m.id === segment.championId);
    if (!member) return unavailable('This team member is no longer on the team', true);
    const features = championedBy(member.id);
    if (features.length === 0) return unavailable(`${member.name} champions no feature yet`);
    return [list(features, `Features championed by ${member.name}`, member.id)];
  }
  if (segment.champions !== 'each') return [list(all, 'Feature status', '')];

  const groups: PlanFeatures[] = [];
  for (const member of sources.team.members) {
    const features = championedBy(member.id);
    if (features.length > 0) {
      groups.push(list(features, `Features championed by ${member.name}`, member.id));
    }
  }
  const memberIds = new Set(sources.team.members.map((m) => m.id));
  const rest = all.filter((f) => !f.champions?.championIds.some((id) => memberIds.has(id)));
  if (rest.length > 0) {
    groups.push(
      list(rest, groups.length > 0 ? 'Features without a champion' : 'Feature status', 'none'),
    );
  }
  return groups;
}

function featuresOf(segment: PlanSegment, sources: PlanSources): PlanFeatures | PlanUnavailable {
  const groups = resolveFeatureGroups(segment, sources);
  return Array.isArray(groups) ? groups[0] : groups;
}

const RETRO_STATE = { upcoming: 'Not started', running: 'In progress', finished: 'Finished' };
const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;
const ticketCount = (n: number) => `${n} ${n === 1 ? 'ticket' : 'tickets'}`;

/** The day an instant fell on, here, as the stage writes dates. */
function formatPlanInstant(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : `${MONTHS[at.getMonth()]} ${at.getDate()}`;
}

/** The instant a retrospective is measured up to. */
function retroNow(sources: PlanSources): number {
  if (sources.now !== undefined) return sources.now;
  if (sources.today && ISO_DATE.test(sources.today) && sources.today !== planToday()) {
    const [year, month, day] = sources.today.split('-').map(Number);
    return new Date(year, month - 1, day + 1).getTime() - 1;
  }
  return Date.now();
}

/** What a segment that looks back over a sprint or a PI is of. */
export function retroScopeOf(
  segment: PlanSegment,
  sources: PlanSources,
): RetroScope | PlanUnavailable {
  const { programIncrements } = sources;
  const scopes = retroScopes(programIncrements);
  if (segment.sprintId) {
    const scope = scopes.find((s) => s.kind === 'sprint' && s.id === segment.sprintId);
    if (scope) return scope;
    return programIncrements.some((p) => p.sprints.some((s) => s.id === segment.sprintId))
      ? unavailable('This sprint has no dates yet')
      : unavailable('This sprint no longer exists', true);
  }
  if (segment.piId) {
    const scope = scopes.find((s) => s.kind === 'pi' && s.id === segment.piId);
    if (scope) return scope;
    return programIncrements.some((p) => p.id === segment.piId)
      ? unavailable('This program increment has no sprints yet')
      : unavailable('This program increment no longer exists', true);
  }
  const latest = segment.view === 'delivered' ? defaultReviewScope : defaultRetroScope;
  return latest(scopes, sources.today ?? planToday()) ?? unavailable('The plan has no sprints yet');
}

/** What a sprint or a PI set out to do. */
function goalOf(scope: RetroScope, sources: PlanSources): string {
  const goal =
    scope.kind === 'pi'
      ? sources.programIncrements.find((p) => p.id === scope.id)?.goal
      : sources.programIncrements.flatMap((p) => p.sprints).find((s) => s.id === scope.id)?.goal;
  return goal?.trim() ?? '';
}

/** "PI 2026.1 · Jan 5 – Jan 18, 2026 · Finished" */
const scopeDetail = (scope: RetroScope, state?: keyof typeof RETRO_STATE): string =>
  [scope.piName, formatPlanDateRange(scope.startDate, scope.endDate), state && RETRO_STATE[state]]
    .filter(Boolean)
    .join(' · ');

function retroOf(segment: PlanSegment, sources: PlanSources): PlanRetro | PlanUnavailable {
  const scope = retroScopeOf(segment, sources);
  if ('view' in scope) return scope;
  const retro = computeRetrospective(scope, {
    requirements: sources.requirements,
    team: sources.team,
    now: retroNow(sources),
  });
  const noun = scope.kind === 'pi' ? 'program increment' : 'sprint';
  const finished = retro.state === 'finished';

  const endPoints = (t: RetroTicket) => t.pointsAtEnd ?? pointsOf(t.item);
  const stayed = retro.tickets.filter((t) => t.removedAt === undefined);
  const added = retro.tickets.filter((t) => t.addedAt !== undefined);
  const open = stayed.filter((t) => t.outcome === 'open');
  const removed = retro.tickets.filter((t) => t.removedAt !== undefined);
  const setAside = retro.tickets.filter((t) => t.deprioritized !== undefined);
  const openCount: RetroCount = finished
    ? retro.carriedOver
    : { count: open.length, points: open.reduce((sum, t) => sum + endPoints(t), 0) };

  const line = (t: RetroTicket, note: string, facts: string[]): PlanDetailLine => ({
    id: t.item.id,
    title: itemTitle(t.item),
    note,
    detail: facts.filter(Boolean).join(' · '),
    color: t.statusAtEnd.color,
  });
  /** How it ended up, when that is not simply "still open". */
  const ended = (t: RetroTicket) =>
    t.removedAt !== undefined
      ? 'Removed'
      : t.outcome === 'done'
        ? 'Done'
        : t.outcome === 'dropped'
          ? 'Dropped'
          : '';

  const reasons =
    added.length > 0
      ? `Why work was added: ${retro.reasons
          .map((entry) => `${lateReasonLabel(entry.reason)} ${entry.count}`)
          .join(' · ')}`
      : '';
  const openTitle = finished ? 'Carried over' : 'Still open';
  const lists: PlanRetroList[] = [
    {
      id: 'added',
      title: 'Added after the start',
      empty: 'Nothing was added after the start',
      said: reasons,
      lines: added.map((t) =>
        line(t, lateReasonLabel(t.reason), [
          lateReasonLabel(t.reason),
          `added ${formatPlanInstant(t.addedAt!)}`,
          pts(endPoints(t)),
          ended(t),
        ]),
      ),
    },
    {
      id: 'open',
      title: openTitle,
      empty: finished ? 'Nothing was carried over' : 'Nothing is still open',
      said:
        open.length > 0
          ? `${ticketCount(openCount.count)}, ${pts(openCount.points)}, ${
              finished ? `still open when the ${noun} ended` : 'not yet finished'
            }`
          : '',
      lines: open.map((t) =>
        line(t, [t.statusAtEnd.label, pts(endPoints(t))].join(' · '), [
          t.statusAtEnd.label,
          pts(endPoints(t)),
          t.addedAt !== undefined ? 'added after the start' : '',
          t.returns > 0 ? `sent back ${t.returns === 1 ? 'once' : `${t.returns} times`}` : '',
        ]),
      ),
    },
    ...(setAside.length > 0
      ? [
          {
            id: 'deprioritized' as const,
            title: 'Deprioritized',
            empty: '',
            said: `${ticketCount(retro.deprioritized.count)}, ${pts(retro.deprioritized.points)}, set aside while in the ${noun}`,
            lines: setAside.map((t) =>
              line(t, t.deprioritized!.label, [
                t.deprioritized!.label,
                t.deprioritized!.at ? formatPlanInstant(t.deprioritized!.at) : '',
                pts(endPoints(t)),
                t.removedAt !== undefined ? 'moved out' : `still in the ${noun}`,
              ]),
            ),
          },
        ]
      : []),
    ...(removed.length > 0
      ? [
          {
            id: 'removed' as const,
            title: 'Removed',
            empty: '',
            said: `${ticketCount(retro.removed.count)}, ${pts(retro.removed.points)}, taken out before the end`,
            lines: removed.map((t) =>
              line(t, `removed ${formatPlanInstant(t.removedAt!)}`, [
                `removed ${formatPlanInstant(t.removedAt!)}`,
                pts(pointsOf(t.item)),
              ]),
            ),
          },
        ]
      : []),
  ];

  const tile = (
    id: PlanRetroTile['id'],
    label: string,
    value: RetroCount,
    tone?: PlanRetroTile['tone'],
  ): PlanRetroTile => ({ id, label, ...value, ...(tone ? { tone } : {}) });
  const totalDays = retro.timeByStatus.reduce((sum, entry) => sum + entry.days, 0);

  return {
    view: 'retro',
    heading: `${scope.name} retrospective`,
    detail: scopeDetail(scope, retro.state),
    goal: goalOf(scope, sources),
    empty: retro.tickets.length === 0 ? `No work was planned into this ${noun}` : '',
    note:
      !retro.hasHistory && retro.tickets.length > 0
        ? `Nothing was recorded for this ${noun}, so it is shown as it stands today`
        : '',
    tiles: [
      tile('committed', 'Committed', retro.committed),
      tile(
        'added',
        'Added after the start',
        retro.added,
        retro.added.count > 0 ? 'watch' : undefined,
      ),
      // Nothing removed or dropped is not worth a place on the stage.
      ...(retro.removed.count > 0 ? [tile('removed', 'Removed', retro.removed)] : []),
      tile('done', 'Done', retro.done, 'good'),
      tile('open', openTitle, openCount, finished && openCount.count > 0 ? 'watch' : undefined),
      ...(retro.dropped.count > 0 ? [tile('dropped', 'Dropped', retro.dropped)] : []),
      ...(retro.deprioritized.count > 0
        ? [tile('deprioritized', 'Deprioritized', retro.deprioritized, 'watch')]
        : []),
    ],
    facts: [
      `${pts(retro.pointsAtStart)} at the start, ${pts(retro.pointsAtEnd)} ${
        finished ? 'at the end' : 'as of today'
      }`,
      retro.reestimated > 0 && `${ticketCount(retro.reestimated)} re-estimated after the start`,
      retro.returns > 0 && `sent back ${retro.returns === 1 ? 'once' : `${retro.returns} times`}`,
    ]
      .filter(Boolean)
      .join(' · '),
    good: [
      retro.addedAndDone.count > 0 &&
        `${ticketCount(retro.addedAndDone.count)} added and finished within the ${noun}`,
      retro.startedEarly.count > 0 &&
        `${ticketCount(retro.startedEarly.count)} started before it began`,
    ]
      .filter(Boolean)
      .join(' · '),
    reasons,
    time:
      segment.time && totalDays > 0
        ? retro.timeByStatus.map((entry) => ({
            id: entry.status.id,
            label: entry.status.label,
            color: entry.status.color,
            days: `${formatRetroDays(entry.days)} ${entry.days === 1 ? 'day' : 'days'}`,
            share: entry.days / totalDays,
          }))
        : [],
    lists,
  };
}

/** One of a retrospective's lists as the beats it takes to show all of it. */
export const retroListPages = (list: PlanRetroList) => pagesOf(list.lines, MAX_RETRO_PAGE);

/** What was delivered of one epic as the beats it takes to show all of it. */
export const releaseEpicPages = (epic: PlanReleaseEpic) => pagesOf(epic.lines, MAX_RELEASE_PAGE);

/** A release's epics as the pages its overview takes: one at least. */
export const releaseOverviewPages = (plan: PlanRelease) =>
  atLeastOne(pagesOf(plan.epics, MAX_RELEASE_EPICS));

/** What is said about security as the beats it takes: where the services
 * stand, all that was resolved when that is asked for, the work delivered, and
 * what is outstanding as far as it is worth going through to a room. */
export const releaseSecurityPages = (security: PlanReleaseSecurity) => ({
  services: atLeastOne(pagesOf(security.services, MAX_RELEASE_EPICS)),
  resolved: pagesOf(security.resolved, MAX_RESOLVED_PAGE),
  delivered: pagesOf(security.delivered, MAX_RELEASE_PAGE),
  packages: pagesOf(security.packages, MAX_RELEASE_PAGE).slice(0, MAX_OUTSTANDING_PAGES),
});

/** What is in the release after as the beats it takes: one, saying so, when
 * nothing is yet; none when it is not shown. */
export const releaseNextPages = (plan: PlanRelease): PlanDetailLine[][] =>
  plan.next ? atLeastOne(pagesOf(plan.next.lines, MAX_RELEASE_PAGE)) : [];

const atLeastOne = <T>(pages: T[][]): T[][] => (pages.length > 0 ? pages : [[]]);

function pagesOf<T>(lines: readonly T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < lines.length; i += size) pages.push(lines.slice(i, i + size));
  return pages;
}

/**
 * The release a segment says comes next: the one chosen, or the one that
 * follows. One that was deleted, or is the release itself, was not chosen.
 */
export function nextReleaseOf(
  milestones: readonly Milestone[],
  release: Milestone,
  segment: ReleaseNext,
): Milestone | undefined {
  if (!segment.next) return undefined;
  return (
    milestones.find((m) => m.id === segment.nextReleaseId && m.id !== release.id && isRelease(m)) ??
    releaseAfter(milestones, release)
  );
}

/** A work item as a line, colored by what kind of work it is. */
const workLine = (
  requirements: RequirementsDocument,
  workflow: Workflow,
  item: RequirementItem,
  facts: (string | false | undefined)[],
): PlanDetailLine => ({
  id: item.id,
  title: itemTitle(item),
  note: '',
  detail: facts.filter(Boolean).join(' · '),
  color:
    getItemType(requirements, item.typeId)?.color ?? resolveStatus(workflow, item.status).color,
});

/** The epics something was delivered of, each with that work. */
const deliveredEpics = (
  requirements: RequirementsDocument,
  workflow: Workflow,
  sections: readonly ReleaseOutlineSection[],
  /** "delivered", "done" */
  said: string,
): PlanReleaseEpic[] =>
  sections
    .filter((section) => section.shipped.length > 0)
    .map((section) => ({
      key: section.key,
      id: section.epic?.id ?? '',
      title: section.epic ? itemTitle(section.epic) : 'Other work',
      count: `${section.shipped.length} ${said}`,
      ...(section.delivery && section.delivery.total > 0
        ? {
            progress: {
              text: section.delivery.complete
                ? 'Epic complete'
                : `${section.delivery.closed} of ${section.delivery.total} done overall`,
              share: section.delivery.closed / section.delivery.total,
            },
          }
        : {}),
      note: section.note?.note?.trim() ?? '',
      ...(section.note?.demoId ? { demoId: section.note.demoId } : {}),
      lines: section.shipped.map((item) =>
        workLine(requirements, workflow, item, [
          getItemType(requirements, item.typeId)?.label,
          pointsOf(item) > 0 && pts(pointsOf(item)),
        ]),
      ),
    }));

/** How many epics, as a figure; none when there are none. */
const epicsTile = (epics: readonly PlanReleaseEpic[]): PlanTile[] => {
  const count = epics.filter((epic) => epic.id !== '').length;
  return count > 0 ? [{ id: 'epics', label: count === 1 ? 'Epic' : 'Epics', count }] : [];
};

/** The plan without its security tickets. */
export const withoutSecurityWork = (requirements: RequirementsDocument): RequirementsDocument => ({
  ...requirements,
  items: requirements.items.filter((item) => !isSecurityItem(requirements, item)),
});

/** The epic each item is listed under. */
const epicIdsOf = (sections: readonly ReleaseOutlineSection[]) =>
  new Map(
    sections.flatMap((section) =>
      [...section.slipped, ...section.shipped].map((item) => [item.id, section.epic?.id]),
    ),
  );

/**
 * What a release delivered: the figures and the epics, then each epic's
 * work, and what is in the release after it when that is asked for.
 */
export function releaseViewOf(
  allRequirements: RequirementsDocument,
  milestones: readonly Milestone[],
  workflow: Workflow,
  segment: Pick<PlanSegment, 'releaseId'> & ReleaseSecurityChoice & ReleaseNext,
  securityRecord?: SecurityDocument,
): PlanRelease | PlanUnavailable {
  if (!segment.releaseId) return unavailable('No release chosen yet');
  const release = milestones.find((m) => m.id === segment.releaseId && isRelease(m));
  if (!release) return unavailable('This release no longer exists', true);
  // With security shown, its tickets are its own part rather than an epic's.
  // Left out, they are not here at all, in any figure. Where nothing is known
  // of scans they are work like any other.
  const shown =
    segment.security !== false && securityRecord ? securityDemoOf(securityRecord, release) : null;
  const requirements =
    segment.security === false ? withoutSecurityWork(allRequirements) : allRequirements;
  const listed = shown ? withoutSecurityWork(allRequirements) : requirements;
  const index = buildReleaseIndex(requirements, milestones);
  const outline = releaseOutline(listed, index, workflow, release);
  const delivered = outline.shipped ? 'delivered' : 'done';

  const epics = deliveredEpics(requirements, workflow, outline.sections, delivered);
  const fixed = shown
    ? summarizeRelease(requirements, index, workflow, release).done.filter((item) =>
        isSecurityItem(requirements, item),
      )
    : [];
  const unfixed = shown
    ? summarizeRelease(requirements, index, workflow, release).open.filter((item) =>
        isSecurityItem(requirements, item),
      )
    : [];
  const said = release.demoNotes?.[SECURITY_WORK];
  const security: PlanReleaseSecurity | undefined = shown
    ? {
        ...shown,
        resolved: segment.resolved ? shown.resolved : [],
        resolvedCount: shown.resolved.length,
        delivered: fixed.map((item) =>
          workLine(requirements, workflow, item, [pointsOf(item) > 0 && pts(pointsOf(item))]),
        ),
        deliveredCount: `${fixed.length} ${delivered}`,
        note: said?.note?.trim() ?? '',
        ...(said?.demoId ? { demoId: said.demoId } : {}),
      }
    : undefined;

  const when = (one: Milestone) =>
    isShipped(one)
      ? `Shipped ${formatPlanDateInFull(one.shippedAt!)}`
      : `Planned for ${formatPlanDateInFull(one.scheduledAt)}`;
  const following = nextReleaseOf(milestones, release, segment);
  let next: PlanRelease['next'];
  if (following) {
    const planned = releaseOutline(requirements, index, workflow, following);
    const epicIdOf = epicIdsOf(planned.sections);
    const lines = plannedWork(planned).map((item) =>
      workLine(requirements, workflow, item, [
        epicIdOf.get(item.id),
        resolveStatus(workflow, item.status).label,
      ]),
    );
    next = {
      heading: releaseLabel(following),
      detail: when(following),
      count: lines.length > 0 ? ticketCount(lines.length) : 'Nothing is planned into it yet',
      lines,
    };
  }

  const sum = (items: readonly RequirementItem[]) =>
    items.reduce((total, item) => total + pointsOf(item), 0);
  return {
    view: 'release',
    heading: releaseLabel(release),
    detail: when(release),
    tiles: [
      {
        id: 'delivered',
        label: outline.shipped ? 'Delivered' : 'Done so far',
        count: outline.shippedCount + fixed.length,
        points: sum([...outline.sections.flatMap((section) => section.shipped), ...fixed]),
        tone: 'good',
      },
      // What a shipped release left open is for its own dialog to flag.
      ...(!outline.shipped && outline.slippedCount + unfixed.length > 0
        ? [
            {
              id: 'open',
              label: 'Still open',
              count: outline.slippedCount + unfixed.length,
              points: sum([...outline.sections.flatMap((section) => section.slipped), ...unfixed]),
            },
          ]
        : []),
      ...epicsTile(epics),
      ...(security && !security.isLoading
        ? [
            {
              id: 'security',
              label: 'Vulnerabilities outstanding',
              count: security.outstanding,
            },
          ]
        : []),
    ],
    empty:
      epics.length > 0 || fixed.length > 0
        ? ''
        : outline.shipped
          ? 'Nothing was delivered in this release'
          : 'Nothing in this release is done yet',
    epics,
    ...(security ? { security } : {}),
    ...(next ? { next } : {}),
  };
}

/**
 * What was finished in a sprint or a PI, the way a release is shown: the
 * figures and the epics, then each epic's work, and what the next one holds.
 * Finished is what the retrospective counts as done, so the two agree.
 */
function deliveredOf(segment: PlanSegment, sources: PlanSources): PlanRelease | PlanUnavailable {
  const scope = retroScopeOf(segment, sources);
  if ('view' in scope) return scope;
  const { requirements, team } = sources;
  const workflow = workflowOf(team.settings);
  const retro = computeRetrospective(scope, { requirements, team, now: retroNow(sources) });
  const stayed = retro.tickets.filter((t) => t.removedAt === undefined);
  const open = stayed.filter((t) => t.outcome === 'open');
  const index = buildReleaseIndex(requirements, sources.milestones);
  const epics = deliveredEpics(
    requirements,
    workflow,
    sectionsByEpic(
      requirements,
      index,
      workflow,
      { shipped: stayed.filter((t) => t.outcome === 'done').map((t) => t.item), slipped: [] },
      segment.notes?.[scope.id],
    ),
    'done',
  );
  const noun = scope.kind === 'pi' ? 'program increment' : 'sprint';
  const isFinished = retro.state === 'finished';

  let next: PlanRelease['next'];
  const following = segment.next
    ? retroScopes(sources.programIncrements)
        .filter((other) => other.kind === scope.kind && other.startDate > scope.startDate)
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
    : undefined;
  if (following) {
    const planned = requirements.items.filter(
      (item) =>
        item.sprintId !== undefined &&
        following.sprintIds.includes(item.sprintId) &&
        isItemWorkable(requirements, item) &&
        !isDropped(workflow, item),
    );
    const sections = sectionsByEpic(requirements, index, workflow, {
      shipped: planned.filter((item) => isDone(workflow, item)),
      slipped: planned.filter((item) => !isDone(workflow, item)),
    });
    const epicIdOf = epicIdsOf(sections);
    const lines = plannedWork({ sections }).map((item) =>
      workLine(requirements, workflow, item, [
        epicIdOf.get(item.id),
        resolveStatus(workflow, item.status).label,
      ]),
    );
    const goal = goalOf(following, sources);
    next = {
      heading: following.name,
      detail: scopeDetail(following),
      ...(goal ? { goal } : {}),
      count: lines.length > 0 ? ticketCount(lines.length) : 'Nothing is planned into it yet',
      lines,
    };
  }

  const goal = goalOf(scope, sources);
  return {
    view: 'release',
    heading: deliveredTitle(scope),
    detail: scopeDetail(scope, retro.state),
    ...(goal ? { goal } : {}),
    tiles: [
      { id: 'delivered', label: isFinished ? 'Done' : 'Done so far', ...retro.done, tone: 'good' },
      ...(open.length > 0
        ? [
            {
              id: 'open',
              label: isFinished ? 'Carried over' : 'Still open',
              count: open.length,
              points: open.reduce((sum, t) => sum + (t.pointsAtEnd ?? pointsOf(t.item)), 0),
            },
          ]
        : []),
      ...epicsTile(epics),
    ],
    empty:
      epics.length > 0
        ? ''
        : isFinished
          ? `Nothing was finished in this ${noun}`
          : `Nothing in this ${noun} is done yet`,
    epics,
    ...(next ? { next } : {}),
  };
}

const deliveredTitle = (scope: RetroScope) => `What we delivered in ${scope.name}`;
const trendTitle = (segment: PlanSegment) =>
  segment.trendOf === 'pi' ? 'Program increment trend' : 'Sprint trend';

/** What the average comes to, in words; empty when nothing was averaged. */
export function describeTrend(trend: Trend): string {
  if (!trend.average) return '';
  const { committed, done, over } = trend.average;
  const amount = (value: number) => {
    const rounded = Math.round(value * 10) / 10;
    return trend.unit === 'points' ? pts(rounded) : ticketCount(rounded);
  };
  const noun = trend.kind === 'pi' ? 'program increment' : 'sprint';
  return over === 1
    ? `${amount(done)} finished of ${amount(committed)} committed, in the one finished ${noun} on record`
    : `On average ${amount(done)} finished and ${amount(committed)} committed per ${noun}, over ${over} finished ${noun}s`;
}

function trendOf(segment: PlanSegment, sources: PlanSources): PlanTrend | PlanUnavailable {
  const kind = segment.trendOf ?? 'sprint';
  const trend = computeTrend(
    kind,
    sources.programIncrements,
    { requirements: sources.requirements, team: sources.team, now: retroNow(sources) },
    segment.last,
  );
  const [first, last] = [trend.entries[0], trend.entries.at(-1)];
  if (!first || !last) {
    return unavailable(
      kind === 'pi' ? 'No program increment has started yet' : 'No sprint has started yet',
    );
  }
  return {
    view: 'trend',
    heading: trendTitle(segment),
    detail: formatPlanDateRange(first.scope.startDate, last.scope.endDate),
    trend,
    facts: describeTrend(trend),
  };
}

export function resolvePlanView(
  segment: PlanSegment,
  sources: PlanSources,
): PlanView | PlanUnavailable {
  if (segment.view === 'features') return featuresOf(segment, sources);
  if (segment.view === 'retro') return retroOf(segment, sources);
  if (segment.view === 'delivered') return deliveredOf(segment, sources);
  if (segment.view === 'trend') return trendOf(segment, sources);
  if (segment.view === 'release') {
    return releaseViewOf(
      sources.requirements,
      sources.milestones,
      workflowOf(sources.team.settings),
      segment,
      sources.security,
    );
  }
  if (segment.view === 'pi') return piSummaryOf(segment, sources);
  if (segment.view === 'sprint') return sprintSummaryOf(segment, sources);
  return ganttOf(segment, sources);
}

/** What a plan segment is called when it has no title of its own. */
export function planSegmentTitle(segment: PlanSegment, sources: PlanSources | undefined): string {
  if (segment.view === 'features') {
    const member = sources?.team.members.find((m) => m.id === segment.championId);
    if (member) return `Features championed by ${member.name}`;
    return segment.champions === 'each' ? 'Feature status by champion' : 'Feature status';
  }
  if (segment.view === 'retro') {
    // Named for what it looks back over - which, with nothing chosen, is
    // whichever sprint is the latest when it is asked.
    const scope = sources ? retroScopeOf(segment, sources) : null;
    return scope && !('view' in scope) ? `${scope.name} retrospective` : 'Retrospective';
  }
  if (segment.view === 'delivered') {
    const scope = sources ? retroScopeOf(segment, sources) : null;
    return scope && !('view' in scope) ? deliveredTitle(scope) : 'What we delivered';
  }
  if (segment.view === 'trend') return trendTitle(segment);
  if (segment.view === 'release') {
    const release = sources?.milestones.find((m) => m.id === segment.releaseId);
    return release ? releaseLabel(release) : 'Release';
  }
  const pi = sources?.programIncrements.find((p) => p.id === segment.piId);
  if (segment.view === 'pi') return pi ? `${pi.name} summary` : 'PI summary';
  if (segment.view === 'sprint') {
    for (const p of sources?.programIncrements ?? []) {
      const sprint = p.sprints.find((s) => s.id === segment.sprintId);
      if (sprint) return `${sprint.name} summary`;
    }
    return 'Sprint summary';
  }
  if (segment.epicId) {
    const epic = sources?.requirements.items.find((i) => i.id === segment.epicId);
    return epic ? `${epic.id} schedule` : 'Epic schedule';
  }
  return pi ? `${pi.name} plan` : segment.piId ? 'Plan' : 'Whole plan';
}

/** Today as the plan's dates are written, in this machine's time zone. */
export function planToday(now = new Date()): string {
  return formatISODate(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
}

/** What a release says about security as Markdown lines, for its outline. */
export function releaseSecurityMarkdown(security: PlanReleaseSecurity): string[] {
  const list = (title: string, lines: readonly string[]) =>
    lines.length > 0 ? ['', `**${title}**`, '', ...lines.map((line) => `- ${line}`)] : [];
  return [
    '',
    '## Security',
    ...(security.note ? ['', security.note] : []),
    '',
    `${security.detail}.`,
    ...list(
      'Services',
      security.services.map(
        (one) => `${one.name}: ${one.stands}${one.changes ? ` (${one.changes})` : ''}`,
      ),
    ),
    ...list(
      'Vulnerabilities resolved',
      security.resolved.map((one) => `${one.id} (${one.detail}): ${one.title}`),
    ),
    ...list(
      'Security work finished',
      security.delivered.map((line) => `${line.id} ${line.title}`),
    ),
    ...list(
      'Critical and high, outstanding',
      security.packages.map((one) => `${one.name}: ${one.detail}`),
    ),
  ];
}
