/**
 * Releases: what work ships in.
 *
 * A release is a marker of the Release type (milestones.ts) that can ship.
 * It has a name, a planned date, and - once it ships - a shipped date.
 *
 * - A ticket is in at most one release (`releaseId`). One that names none
 *   takes its epic's target release; `NO_RELEASE` says it ships in none.
 * - Delivered is not a status: a ticket is delivered when it is done and
 *   its release has shipped.
 * - An epic is complete when all its tickets are closed, and delivered when
 *   it is complete and every ticket of it that has a release is delivered.
 * - Work can name the release it was found in (`foundInReleaseId`), apart
 *   from the release its fix ships in.
 */
import { isItemWorkable } from '../requirements/requirementsRegistry.ts';
import { buildHierarchyIndex, isEpicItem } from '../requirements/requirementsHierarchy.ts';
import type { RequirementItem, RequirementsDocument } from '../requirements/requirementsTypes.ts';
import {
  isClosed,
  isDone,
  isDropped,
  statusCategoryOf,
  type Workflow,
} from '../requirements/workflow.ts';
import type { Milestone } from './milestones.ts';

/** A ticket's `releaseId` when it has been said to ship in no release. */
export const NO_RELEASE = 'none';

export const RELEASE_TYPE = 'release';

export const isRelease = (milestone: Pick<Milestone, 'type'>): boolean =>
  milestone.type === RELEASE_TYPE;

/** A day, as markers keep them: YYYY-MM-DD. */
export function parseShippedAt(raw: unknown): string | undefined {
  return typeof raw === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
    !Number.isNaN(Date.parse(raw))
    ? raw
    : undefined;
}

export const isShipped = (milestone: Pick<Milestone, 'type' | 'shippedAt'>): boolean =>
  isRelease(milestone) && parseShippedAt(milestone.shippedAt) !== undefined;

/** The day a release is on the calendar: when it shipped, else when it is planned. */
export const releaseDate = (release: Milestone): string =>
  parseShippedAt(release.shippedAt) ?? release.scheduledAt;

/** What a release is called where one line has to say it. */
export const releaseLabel = (release: Pick<Milestone, 'name' | 'version'>): string =>
  release.version ? `${release.name} ${release.version}` : release.name;

/** The releases among the markers, soonest first. */
export function releasesOf(milestones: readonly Milestone[]): Milestone[] {
  return milestones
    .filter(isRelease)
    .sort((a, b) => releaseDate(a).localeCompare(releaseDate(b)) || a.name.localeCompare(b.name));
}

interface Version {
  numbers: [number, number, number];
  /** "beta.2" in "1.4.0-beta.2"; empty for the version itself. */
  pre: string[];
}

/** A semantic version as people write it: "1.4.0", "v2", "1.5-beta". */
function parseVersion(raw: string | undefined): Version | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([\w.-]+))?(?:\+.*)?$/i.exec(
    raw?.trim() ?? '',
  );
  if (!match) return null;
  return {
    numbers: [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)],
    pre: match[4] ? match[4].split('.') : [],
  };
}

function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i];
  }
  // What comes before a version is lower than it: 1.4.0-beta, then 1.4.0.
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  return a.pre.join('.').localeCompare(b.pre.join('.'), 'en', { numeric: true });
}

/**
 * The release that follows another: the lowest version above its own. Where
 * versions do not say - it has none, or none is higher - the next by date,
 * leaving out any whose version says it came before.
 */
export function releaseAfter(
  milestones: readonly Milestone[],
  release: Milestone,
): Milestone | undefined {
  const others = releasesOf(milestones).filter((other) => other.id !== release.id);
  const version = parseVersion(release.version);
  const compared = others.map((other) => {
    const theirs = parseVersion(other.version);
    return { other, theirs, order: version && theirs ? compareVersions(theirs, version) : null };
  });
  const higher = compared
    .filter((entry) => entry.order !== null && entry.order > 0)
    .sort((a, b) => compareVersions(a.theirs!, b.theirs!));
  if (higher.length > 0) return higher[0].other;
  return compared.find(
    (entry) => entry.order === null && releaseDate(entry.other) > releaseDate(release),
  )?.other;
}

/** Today, as a day. */
export function todayAsDay(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** What `releaseId` has to be a string of, from a file or a peer. */
export function parseReleaseId(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw !== '' && raw.length <= 200 ? raw : undefined;
}

export interface ReleaseIndex {
  /** The release an item ships in, its epic's target included. */
  releaseOf(item: RequirementItem): Milestone | undefined;
  /** Where that came from; `none` when it ships in no release or none is named. */
  sourceOf(item: RequirementItem): 'own' | 'epic' | 'none';
  /** The item has been said to ship in no release. */
  isExcluded(item: RequirementItem): boolean;
  /** The release an item was found in. */
  foundIn(item: RequirementItem): Milestone | undefined;
  /** The work directly or indirectly under an item. */
  workUnder(item: RequirementItem): RequirementItem[];
}

/** Looks releases up for the items of one document. */
export function buildReleaseIndex(
  doc: RequirementsDocument,
  milestones: readonly Milestone[],
): ReleaseIndex {
  const releases = new Map(milestones.filter(isRelease).map((release) => [release.id, release]));
  const items = new Map(doc.items.map((item) => [item.id, item]));
  const hierarchy = buildHierarchyIndex(doc);

  const own = (item: RequirementItem) =>
    item.releaseId && item.releaseId !== NO_RELEASE ? releases.get(item.releaseId) : undefined;

  /** The nearest thing above an item that names a release. */
  const inherited = (item: RequirementItem): Milestone | undefined => {
    const seen = new Set<string>([item.id]);
    let level = hierarchy.parentsByChildId.get(item.id) ?? [];
    while (level.length > 0) {
      const next: string[] = [];
      for (const parentId of level) {
        if (seen.has(parentId)) continue;
        seen.add(parentId);
        const parent = items.get(parentId);
        if (!parent) continue;
        const named = own(parent);
        if (named) return named;
        if (parent.releaseId === NO_RELEASE) continue;
        next.push(...(hierarchy.parentsByChildId.get(parentId) ?? []));
      }
      level = next;
    }
    return undefined;
  };

  return {
    releaseOf(item) {
      if (item.releaseId === NO_RELEASE) return undefined;
      return own(item) ?? inherited(item);
    },
    sourceOf(item) {
      if (item.releaseId === NO_RELEASE) return 'none';
      if (own(item)) return 'own';
      return inherited(item) ? 'epic' : 'none';
    },
    isExcluded: (item) => item.releaseId === NO_RELEASE,
    foundIn: (item) => (item.foundInReleaseId ? releases.get(item.foundInReleaseId) : undefined),
    workUnder(item) {
      const found: RequirementItem[] = [];
      const seen = new Set<string>([item.id]);
      const queue = [...(hierarchy.childrenByParentId.get(item.id) ?? [])];
      while (queue.length > 0) {
        const id = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const child = items.get(id);
        if (!child) continue;
        if (isItemWorkable(doc, child)) found.push(child);
        queue.push(...(hierarchy.childrenByParentId.get(id) ?? []));
      }
      return found;
    },
  };
}

/** Done, and in a release that has shipped. */
export function isDelivered(
  index: ReleaseIndex,
  workflow: Workflow,
  item: RequirementItem,
): boolean {
  const release = index.releaseOf(item);
  return !!release && isShipped(release) && isDone(workflow, item);
}

/** When an item last became done, if its history says. */
export function doneAt(workflow: Workflow, item: RequirementItem): string | undefined {
  if (!isDone(workflow, item)) return undefined;
  const entries = (item.history ?? []).filter((entry) => entry.field === 'status');
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (statusCategoryOf(workflow, entry.to as string | undefined) === 'done') return entry.at;
  }
  return undefined;
}

const DAY_MS = 24 * 3600 * 1000;

export interface ReleaseSummary {
  release: Milestone;
  shipped: boolean;
  /** The work that ships in it. */
  items: RequirementItem[];
  done: RequirementItem[];
  /** Neither done nor dropped. Once the release has shipped, these are to
   * be moved to another release. */
  open: RequirementItem[];
  dropped: RequirementItem[];
  points: number;
  donePoints: number;
  /** Work that names this release as the one it was found in. */
  foundIn: RequirementItem[];
  /**
   * Calendar days from done to shipped, over the done work whose history
   * says when it was done: the middle one and the longest. Absent before
   * the release ships, and when no history says.
   */
  waited?: { median: number; longest: number; counted: number };
}

export function summarizeRelease(
  doc: RequirementsDocument,
  index: ReleaseIndex,
  workflow: Workflow,
  release: Milestone,
): ReleaseSummary {
  const items = doc.items.filter(
    (item) => isItemWorkable(doc, item) && index.releaseOf(item)?.id === release.id,
  );
  const done = items.filter((item) => isDone(workflow, item));
  const dropped = items.filter((item) => isDropped(workflow, item));
  const open = items.filter((item) => !isClosed(workflow, item));
  const shippedAt = parseShippedAt(release.shippedAt);
  let waited: ReleaseSummary['waited'];
  if (shippedAt) {
    // The end of the day it shipped: work finished that morning waited 0.
    const shippedMs = Date.parse(`${shippedAt}T23:59:59.999Z`);
    const days = done
      .map((item) => doneAt(workflow, item))
      .filter((at): at is string => at !== undefined)
      .map((at) => Math.max(0, Math.floor((shippedMs - Date.parse(at)) / DAY_MS)))
      .sort((a, b) => a - b);
    if (days.length > 0) {
      const middle = Math.floor(days.length / 2);
      const median = days.length % 2 === 1 ? days[middle] : (days[middle - 1] + days[middle]) / 2;
      waited = { median, longest: days[days.length - 1], counted: days.length };
    }
  }
  const sum = (list: RequirementItem[]) =>
    list.reduce((total, item) => total + (item.points ?? 0), 0);
  return {
    release,
    shipped: shippedAt !== undefined,
    items,
    done,
    open,
    dropped,
    points: sum(items),
    donePoints: sum(done),
    foundIn: doc.items.filter((item) => item.foundInReleaseId === release.id),
    ...(waited ? { waited } : {}),
  };
}

/** Done work that names no release and has not been said to ship in none. */
export function doneWithoutRelease(
  doc: RequirementsDocument,
  index: ReleaseIndex,
  workflow: Workflow,
): RequirementItem[] {
  return doc.items.filter(
    (item) =>
      isItemWorkable(doc, item) &&
      isDone(workflow, item) &&
      !index.isExcluded(item) &&
      !index.releaseOf(item),
  );
}

export interface EpicDelivery {
  /** The work under the epic, dropped work left out. */
  total: number;
  closed: number;
  /** Of it, what is delivered. */
  delivered: number;
  /** Of it, what has a release. */
  releasing: number;
  /** All its work is closed. */
  complete: boolean;
  /** Complete, and all of its work that has a release is delivered. */
  isDelivered: boolean;
  /** The releases its work ships in, soonest first. */
  releases: Milestone[];
}

export function epicDelivery(
  index: ReleaseIndex,
  workflow: Workflow,
  epic: RequirementItem,
): EpicDelivery {
  const all = index.workUnder(epic);
  const work = all.filter((item) => !isDropped(workflow, item));
  const releasing = work.filter((item) => index.releaseOf(item));
  const delivered = releasing.filter((item) => isDelivered(index, workflow, item));
  const complete = all.length > 0 && all.every((item) => isClosed(workflow, item));
  return {
    total: work.length,
    closed: work.filter((item) => isClosed(workflow, item)).length,
    delivered: delivered.length,
    releasing: releasing.length,
    complete,
    isDelivered: complete && releasing.length > 0 && delivered.length === releasing.length,
    releases: releasesOf([
      ...new Map(releasing.map((item) => index.releaseOf(item)!).map((r) => [r.id, r])).values(),
    ]),
  };
}

/** Whether an item is the kind that names a target release for what is under it. */
export const canTargetRelease = (
  doc: Pick<RequirementsDocument, 'itemTypes'>,
  item: RequirementItem,
): boolean => isEpicItem(doc, item);

// --- The release demo ---------------------------------------------------------

/** What a release's demo says about one epic, beyond what is generated. */
export interface ReleaseDemoNote {
  /** A few words to say when presenting it. */
  note?: string;
  /** A demo kept beside the release, played after what was delivered. */
  demoId?: string;
}

/** A release's notes, by epic id. `OTHER_WORK` holds the note for work under no epic. */
export type ReleaseDemoNotes = Record<string, ReleaseDemoNote>;

export const OTHER_WORK = '__other';
/** Holds the note for the part about security (domain/security). */
export const SECURITY_WORK = '__security';
export const MAX_DEMO_NOTE = 2000;

export function parseReleaseDemoNotes(raw: unknown): ReleaseDemoNotes | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const notes: ReleaseDemoNotes = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(0, 200)) {
    if (!value || typeof value !== 'object') continue;
    const { note, demoId } = value as Record<string, unknown>;
    const clean: ReleaseDemoNote = {
      ...(typeof note === 'string' && note.trim() !== ''
        ? { note: note.slice(0, MAX_DEMO_NOTE) }
        : {}),
      ...(typeof demoId === 'string' && demoId !== '' ? { demoId } : {}),
    };
    if (clean.note !== undefined || clean.demoId !== undefined) notes[key] = clean;
  }
  return Object.keys(notes).length > 0 ? notes : undefined;
}

/** `notes` with one epic's changed; an entry left with nothing is removed. */
export function withDemoNote(
  notes: ReleaseDemoNotes | undefined,
  key: string,
  patch: ReleaseDemoNote,
): ReleaseDemoNotes {
  const next = { ...(notes ?? {}), [key]: { ...(notes?.[key] ?? {}), ...patch } };
  return parseReleaseDemoNotes(next) ?? {};
}

/** One epic's part of what a release, or a sprint, delivered. */
export interface ReleaseOutlineSection {
  /** The epic, or null for work under no epic. */
  epic: RequirementItem | null;
  /** Its key in the notes. */
  key: string;
  /** Done, in this release. */
  shipped: RequirementItem[];
  /** In this release and not closed: it slipped, or will if the release ships now. */
  slipped: RequirementItem[];
  /** For an epic: where all of its work stands. */
  delivery?: EpicDelivery;
  note?: ReleaseDemoNote;
}

export interface ReleaseOutline {
  release: Milestone;
  shipped: boolean;
  sections: ReleaseOutlineSection[];
  shippedCount: number;
  slippedCount: number;
}

/**
 * Work by the epic it is under, in the order the document lists its epics;
 * then the work under no epic.
 */
export function sectionsByEpic(
  doc: RequirementsDocument,
  index: ReleaseIndex,
  workflow: Workflow,
  work: { shipped: readonly RequirementItem[]; slipped: readonly RequirementItem[] },
  notes: ReleaseDemoNotes = {},
): ReleaseOutlineSection[] {
  const hierarchy = buildHierarchyIndex(doc);
  const items = new Map(doc.items.map((item) => [item.id, item]));
  /** The nearest epic above an item. */
  const epicOf = (item: RequirementItem): RequirementItem | null => {
    const seen = new Set<string>([item.id]);
    let level = hierarchy.parentsByChildId.get(item.id) ?? [];
    while (level.length > 0) {
      const next: string[] = [];
      for (const id of level) {
        if (seen.has(id)) continue;
        seen.add(id);
        const parent = items.get(id);
        if (!parent) continue;
        if (isEpicItem(doc, parent)) return parent;
        next.push(...(hierarchy.parentsByChildId.get(id) ?? []));
      }
      level = next;
    }
    return null;
  };

  const sections = new Map<string, ReleaseOutlineSection>();
  const sectionFor = (epic: RequirementItem | null) => {
    const key = epic?.id ?? OTHER_WORK;
    let section = sections.get(key);
    if (!section) {
      section = { epic, key, shipped: [], slipped: [] };
      if (notes[key]) section.note = notes[key];
      sections.set(key, section);
    }
    return section;
  };
  for (const item of work.shipped) sectionFor(epicOf(item)).shipped.push(item);
  for (const item of work.slipped) sectionFor(epicOf(item)).slipped.push(item);
  for (const section of sections.values()) {
    if (!section.epic) continue;
    section.delivery = epicDelivery(index, workflow, section.epic);
  }
  const order = new Map(doc.items.map((item, position) => [item.id, position]));
  return [...sections.values()].sort(
    (a, b) =>
      (a.epic ? (order.get(a.epic.id) ?? 0) : Number.MAX_SAFE_INTEGER) -
      (b.epic ? (order.get(b.epic.id) ?? 0) : Number.MAX_SAFE_INTEGER),
  );
}

/**
 * The outline of a release's demo: for each epic with work in the release,
 * what shipped and what slipped; then the work under no epic.
 * Generated from the plan each time, so it is never out of date; only the
 * notes are written by hand.
 */
export function releaseOutline(
  doc: RequirementsDocument,
  index: ReleaseIndex,
  workflow: Workflow,
  release: Milestone,
): ReleaseOutline {
  const summary = summarizeRelease(doc, index, workflow, release);
  return {
    release,
    shipped: summary.shipped,
    sections: sectionsByEpic(
      doc,
      index,
      workflow,
      { shipped: summary.done, slipped: summary.open },
      parseReleaseDemoNotes(release.demoNotes),
    ),
    shippedCount: summary.done.length,
    slippedCount: summary.open.length,
  };
}

/** All the work in a release, epic by epic, what is still to do first. */
export const plannedWork = (outline: Pick<ReleaseOutline, 'sections'>): RequirementItem[] =>
  outline.sections.flatMap((section) => [...section.slipped, ...section.shipped]);

/** The outline as Markdown, to paste into notes or an announcement; with
 * the release that comes next, if that is to be told. */
export function releaseOutlineMarkdown(
  outline: ReleaseOutline,
  next?: ReleaseOutline,
  /** What is said about security, as Markdown lines. */
  security: readonly string[] = [],
): string {
  const { release } = outline;
  const when = (one: ReleaseOutline) =>
    one.shipped
      ? `Shipped ${one.release.shippedAt}.`
      : `Planned for ${one.release.scheduledAt}. Not shipped yet.`;
  const lines: string[] = [`# ${releaseLabel(release)}`, '', when(outline)];
  const list = (title: string, items: RequirementItem[]) => {
    if (items.length === 0) return;
    lines.push('', `**${title}**`, '');
    for (const item of items) lines.push(`- ${item.id} ${item.title || 'Untitled'}`);
  };
  for (const section of outline.sections) {
    lines.push('', `## ${section.epic ? section.epic.title || section.epic.id : 'Other work'}`);
    if (section.note?.note) lines.push('', section.note.note);
    list(outline.shipped ? 'Shipped' : 'Done', section.shipped);
    list(outline.shipped ? 'Slipped' : 'Still open', section.slipped);
  }
  if (outline.sections.length === 0) lines.push('', 'No work ships in this release.');
  lines.push(...security);
  if (next) {
    lines.push('', `## What's next: ${releaseLabel(next.release)}`, '', when(next));
    list('In it', plannedWork(next));
  }
  return `${lines.join('\n')}\n`;
}
