import { parseReleaseDemoNotes, parseShippedAt } from '../timeline/releases.ts';
import type { Edge, Node } from '@xyflow/react';
import type { ArchEdgeData, ArchNodeData, Scenario } from './types.ts';
import type { RequirementsDocument } from '../requirements/requirementsTypes.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../requirements/requirementsTypes.ts';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../requirements/requirementsRegistry.ts';
import type { PlanningDetails, ProgramIncrement } from '../timeline/programIncrements.ts';
import { DEFAULT_SPRINT_DURATION_DAYS } from '../timeline/programIncrements.ts';
import type { TeamDocument } from '../timeline/teamTypes.ts';
import { DEFAULT_TEAM_SETTINGS, EMPTY_TEAM_DOCUMENT } from '../timeline/teamTypes.ts';
import type { Milestone } from '../timeline/milestones.ts';
import { parseWorkPriorities } from '../requirements/workPriority.ts';
import { parseWorkflow } from '../requirements/workflow';
import { parseItemTemplates } from '../requirements/itemTemplates.ts';
import { sanitizeRelatedItemIds, validateMilestone } from '../timeline/milestones.ts';
import { globalShapeRegistry, type ShapeDefinition } from './shapeRegistry.ts';
import { globalIconRegistry, type IconDefinition } from './iconRegistry.ts';
import { migrateToCurrent, type RawDiagramFile } from '../storage/schemaMigrations.ts';

import { sanitizeFileName } from '../../common/utils/string.ts';
import { downloadFile } from '../../common/utils/download.ts';
import { compactSrdState, expandSrdFileValue, type SrdFileValue } from '../srd/srdSettings.ts';
import type { SrdDocumentState } from '../srd/srdTypes.ts';
import {
  type Demo,
  type DemoMedia,
  type DemosDocument,
  parseDemosDocument,
  referencedMediaIds,
} from '../demos/demoTypes.ts';
import {
  type DocumentImage,
  type DocumentImages,
  imagesShownIn,
  parseDocumentImages,
} from '../images/documentImages.ts';
import type { FeedbackItem } from '../demos/feedback.ts';
import { parseItemComments } from '../requirements/comments.ts';
import { parseItemHistory } from '../requirements/itemHistory.ts';
import { parseItemLinks } from '../requirements/itemLinks.ts';
import { parseFormerIds, parseWorkspaceCopy } from '../requirements/workspaceItems.ts';

export const SCHEMA_VERSION = '0.11';

export interface DiagramFile {
  schemaVersion: string;
  title: string;
  /**
   * Always the FULL top-level tree - any of these nodes may carry a nested
   * `data.subDiagram` (itself possibly nested further), so this one array
   * captures the entire diagram at every drill-down level in a single file.
   * See domain/subDiagramTree.ts for how the app navigates this structure.
   */
  nodes: Node<ArchNodeData>[];
  edges: Edge<ArchEdgeData>[];
  scenarios: Scenario[];
  requirements: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  team: TeamDocument;
  milestones?: Milestone[];
  /**
   * The SRD's template, settings and snapshot framing - only what differs
   * from the defaults, and absent entirely when nothing does. See
   * domain/srd/srdSettings.ts.
   */
  srd?: SrdFileValue;
  /** Demos (docs/demos.md). Absent when the document has none. */
  demos?: Demo[];
  /**
   * The images demos show, by content hash. Only those a demo still points
   * at are written.
   */
  demoMedia?: Record<string, DemoMedia>;
  /**
   * Feedback left on the demos, where it is kept in the document (a
   * workspace document's is kept by the store). Written only alongside
   * demos.
   */
  demoFeedback?: FeedbackItem[];
  /**
   * The images its text shows, by content hash, where the document keeps
   * them. Only those still shown are written; absent when there are none.
   */
  images?: Record<string, DocumentImage>;
  shapeFallbacks?: Record<string, ShapeDefinition>;
  iconFallbacks?: Record<string, IconDefinition>;
  metadata: {
    updatedAt: string;
  };
}

function collectAssetFallbacks(nodes: Node<ArchNodeData>[]): {
  shapeFallbacks: Record<string, ShapeDefinition>;
  iconFallbacks: Record<string, IconDefinition>;
} {
  const shapeFallbacks: Record<string, ShapeDefinition> = {};
  const iconFallbacks: Record<string, IconDefinition> = {};

  function scanNode(node: Node<ArchNodeData>) {
    if (node.type === 'shape' && node.data?.nodeType) {
      const shapeDef = globalShapeRegistry.getShape(node.data.nodeType);
      if (shapeDef) {
        shapeFallbacks[shapeDef.id] = shapeDef;
      }
    }
    if (node.data?.icon) {
      const iconDef = globalIconRegistry.getIcon(node.data.icon);
      if (iconDef && iconDef.source.type !== 'builtin') {
        iconFallbacks[iconDef.id] = iconDef;
      }
    }
    if (node.data?.subDiagram?.nodes) {
      for (const child of node.data.subDiagram.nodes) {
        scanNode(child);
      }
    }
  }

  for (const node of nodes) {
    scanNode(node);
  }

  return { shapeFallbacks, iconFallbacks };
}

/** `item` with its history and links validated, each left out when there
 * is none. */
function withParsedHistory<T extends { history?: unknown; links?: unknown }>(item: T): T {
  if (
    !item ||
    typeof item !== 'object' ||
    !('history' in item || 'links' in item || 'workspace' in item || 'formerIds' in item)
  ) {
    return item;
  }
  const { history: rawHistory, links: rawLinks, ...rest } = item;
  const history = parseItemHistory(rawHistory);
  const links = parseItemLinks(rawLinks);
  // A copy of a workspace item, and earlier ids, are read as carefully.
  const more: Record<string, unknown> = {};
  const loose = rest as Record<string, unknown>;
  if ('workspace' in loose) {
    const workspace = parseWorkspaceCopy(loose.workspace);
    delete loose.workspace;
    if (workspace) more.workspace = workspace;
  }
  if ('formerIds' in loose) {
    const formerIds = parseFormerIds(loose.formerIds);
    delete loose.formerIds;
    if (formerIds) more.formerIds = formerIds;
  }
  return {
    ...rest,
    ...more,
    ...(history ? { history } : {}),
    ...(links ? { links } : {}),
  } as T;
}

export function toDiagramFile(
  title: string,
  nodes: Node<ArchNodeData>[],
  edges: Edge<ArchEdgeData>[],
  scenarios: Scenario[],
  requirements: RequirementsDocument,
  programIncrements: ProgramIncrement[],
  team: TeamDocument,
  milestones: Milestone[] = [],
  srd?: SrdDocumentState,
  demos?: DemosDocument,
  images?: DocumentImages,
): DiagramFile {
  const { shapeFallbacks, iconFallbacks } = collectAssetFallbacks(nodes);
  const srdValue = srd ? compactSrdState(srd) : undefined;
  const demoFields = demosFileFields(demos);
  const shown = images
    ? imagesShownIn(images, [
        nodes,
        scenarios,
        requirements,
        programIncrements,
        team,
        milestones,
        demoFields.demos,
      ])
    : {};

  return {
    schemaVersion: SCHEMA_VERSION,
    title,
    nodes,
    edges,
    scenarios,
    requirements,
    programIncrements,
    team,
    milestones,
    ...(srdValue ? { srd: srdValue } : {}),
    ...demoFields,
    ...(Object.keys(shown).length > 0 ? { images: shown } : {}),
    ...(Object.keys(shapeFallbacks).length > 0 ? { shapeFallbacks } : {}),
    ...(Object.keys(iconFallbacks).length > 0 ? { iconFallbacks } : {}),
    metadata: { updatedAt: new Date().toISOString() },
  };
}

/** The file's demo fields: nothing at all for a document with no demos, and
 * only the images a demo still shows. */
function demosFileFields(
  demos?: DemosDocument,
): Pick<DiagramFile, 'demos' | 'demoMedia' | 'demoFeedback'> {
  if (!demos || demos.demos.length === 0) return {};
  const used = referencedMediaIds(demos.demos);
  const media: Record<string, DemoMedia> = {};
  for (const id of [...used].sort()) {
    if (demos.media[id]) media[id] = demos.media[id];
  }
  return {
    demos: demos.demos,
    ...(Object.keys(media).length > 0 ? { demoMedia: media } : {}),
    ...(demos.feedback.length > 0 ? { demoFeedback: demos.feedback } : {}),
  };
}

/** Triggers a browser download of the diagram as a .json file. */
export function downloadDiagram(file: DiagramFile): void {
  const safeName = sanitizeFileName(file.title, 'diagram');
  downloadDiagramAs(file, `${safeName}.json`);
}

/** downloadDiagram under a caller-chosen file name (timed copies, WS13-R6). */
export function downloadDiagramAs(file: DiagramFile, fileName: string): void {
  downloadFile(JSON.stringify(file, null, 2), fileName, 'application/json');
}

function parseRequirementsDocument(raw: unknown): RequirementsDocument {
  if (!raw || typeof raw !== 'object') return EMPTY_REQUIREMENTS_DOCUMENT;
  const r = raw as Partial<RequirementsDocument>;
  const itemTypes = Array.isArray(r.itemTypes)
    ? r.itemTypes.map((t) => ({
        ...t,
        isWorkable:
          t.isWorkable ?? BUILT_IN_ITEM_TYPES.find((b) => b.id === t.id)?.isWorkable ?? false,
      }))
    : [];
  const relationshipTypes = Array.isArray(r.relationshipTypes)
    ? r.relationshipTypes.map((t) => ({
        ...t,
        isBlocking:
          t.isBlocking ??
          BUILT_IN_RELATIONSHIP_TYPES.find((b) => b.id === t.id)?.isBlocking ??
          false,
      }))
    : [];
  // Absent, not empty, on a document with none - see comments.ts.
  const comments = parseItemComments(r.comments);
  return {
    itemTypes,
    categories: Array.isArray(r.categories) ? r.categories : [],
    // A history is read like everything else a file says (itemHistory.ts).
    items: Array.isArray(r.items) ? r.items.map(withParsedHistory) : [],
    relationshipTypes,
    relationships: Array.isArray(r.relationships) ? r.relationships : [],
    nextSequence: r.nextSequence && typeof r.nextSequence === 'object' ? r.nextSequence : {},
    ...(comments.length > 0 ? { comments } : {}),
  };
}

/** Keeps only non-empty string goal/notes; anything else is dropped so a
 * bad value never reaches the stores. */
function parsePlanningDetails(raw: Record<string, unknown>): PlanningDetails {
  const out: PlanningDetails = {};
  if (typeof raw.goal === 'string' && raw.goal.trim() !== '') out.goal = raw.goal;
  if (typeof raw.notes === 'string' && raw.notes.trim() !== '') out.notes = raw.notes;
  return out;
}

/** A malformed individual PI (missing fields, sprints not an array, etc.)
 * is dropped from the list entirely rather than throwing and blocking the
 * whole file from loading - one corrupted PI shouldn't take down
 * everything else in the document. */
function parseProgramIncrements(raw: unknown): ProgramIncrement[] {
  if (!Array.isArray(raw)) return [];
  const result: ProgramIncrement[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const pi = entry as Partial<ProgramIncrement>;
    if (
      typeof pi.id !== 'string' ||
      typeof pi.name !== 'string' ||
      typeof pi.startDate !== 'string'
    ) {
      continue;
    }
    if (!Array.isArray(pi.sprints)) continue;

    const sprints = (pi.sprints as unknown[])
      .filter(
        (s): s is Record<string, unknown> =>
          !!s &&
          typeof s === 'object' &&
          typeof (s as Record<string, unknown>).id === 'string' &&
          typeof (s as Record<string, unknown>).name === 'string',
      )
      .map((s) => ({
        id: String(s.id),
        name: String(s.name),
        durationDays:
          typeof s.durationDays === 'number' && s.durationDays > 0
            ? s.durationDays
            : DEFAULT_SPRINT_DURATION_DAYS,
        ...parsePlanningDetails(s),
      }));

    const reservations = Array.isArray(pi.reservations)
      ? (pi.reservations as unknown[])
          .filter(
            (r): r is Record<string, unknown> =>
              !!r &&
              typeof r === 'object' &&
              typeof (r as Record<string, unknown>).id === 'string' &&
              (typeof (r as Record<string, unknown>).name === 'string' ||
                typeof (r as Record<string, unknown>).title === 'string') &&
              (typeof (r as Record<string, unknown>).value === 'number' ||
                typeof (r as Record<string, unknown>).points === 'number'),
          )
          .map((rec) => ({
            id: String(rec.id),
            name: String(rec.name ?? rec.title),
            unit: (rec.unit === 'points' ? 'points' : 'percentage') as 'percentage' | 'points',
            value: Number(rec.value ?? rec.points),
            sprintId:
              typeof rec.sprintId === 'string' && rec.sprintId.trim() !== ''
                ? rec.sprintId
                : undefined,
            category: typeof rec.category === 'string' ? rec.category : undefined,
            note: typeof rec.note === 'string' ? rec.note : undefined,
          }))
      : undefined;

    result.push({
      id: pi.id,
      name: pi.name,
      startDate: pi.startDate,
      sprints,
      ...parsePlanningDetails(pi as Record<string, unknown>),
      ...(reservations && reservations.length > 0 ? { reservations } : {}),
    });
  }
  return result;
}

function parseTeamDocument(raw: unknown): TeamDocument {
  if (!raw || typeof raw !== 'object') return EMPTY_TEAM_DOCUMENT;
  const t = raw as Partial<TeamDocument>;
  const settings: TeamDocument['settings'] = {
    defaultPointsPerDay:
      typeof t.settings?.defaultPointsPerDay === 'number' && !isNaN(t.settings.defaultPointsPerDay)
        ? t.settings.defaultPointsPerDay
        : DEFAULT_TEAM_SETTINGS.defaultPointsPerDay,
    excludeUsHolidays:
      typeof t.settings?.excludeUsHolidays === 'boolean'
        ? t.settings.excludeUsHolidays
        : DEFAULT_TEAM_SETTINGS.excludeUsHolidays,
    extraDaysOff: Array.isArray(t.settings?.extraDaysOff)
      ? (t.settings.extraDaysOff as unknown[]).filter(
          (e): e is TeamDocument['settings']['extraDaysOff'][number] =>
            !!e &&
            typeof e === 'object' &&
            typeof (e as Record<string, unknown>).id === 'string' &&
            typeof (e as Record<string, unknown>).date === 'string' &&
            typeof (e as Record<string, unknown>).name === 'string',
        )
      : [],
  };
  // Left out unless the file has a list: no list means the defaults.
  const priorities = parseWorkPriorities(t.settings?.priorities);
  if (priorities) settings.priorities = priorities;
  const statuses = parseWorkflow(t.settings?.statuses);
  if (statuses) settings.statuses = statuses;
  const itemTemplates = parseItemTemplates(t.settings?.itemTemplates);
  if (itemTemplates) settings.itemTemplates = itemTemplates;
  // Left out unless the file sets it: no value means the default.
  if (typeof t.settings?.maxChampions === 'number' && !isNaN(t.settings.maxChampions)) {
    settings.maxChampions = t.settings.maxChampions;
  }

  const members: TeamDocument['members'] = Array.isArray(t.members)
    ? (t.members as unknown[])
        .filter(
          (m): m is Record<string, unknown> =>
            !!m &&
            typeof m === 'object' &&
            typeof (m as Record<string, unknown>).id === 'string' &&
            typeof (m as Record<string, unknown>).name === 'string',
        )
        .map((m) => ({
          id: String(m.id),
          name: String(m.name),
          role: typeof m.role === 'string' ? m.role : undefined,
          avatarColor: typeof m.avatarColor === 'string' ? m.avatarColor : undefined,
          defaultPointsPerDay:
            typeof m.defaultPointsPerDay === 'number' ? m.defaultPointsPerDay : undefined,
          ptoSpans: Array.isArray(m.ptoSpans)
            ? (m.ptoSpans as unknown[]).filter(
                (p): p is TeamDocument['members'][number]['ptoSpans'][number] =>
                  !!p &&
                  typeof p === 'object' &&
                  typeof (p as Record<string, unknown>).id === 'string' &&
                  typeof (p as Record<string, unknown>).startDate === 'string' &&
                  typeof (p as Record<string, unknown>).endDate === 'string',
              )
            : [],
        }))
    : [];

  return { members, settings };
}

function parseMilestones(raw: unknown): Milestone[] {
  if (!Array.isArray(raw)) return [];
  const result: Milestone[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const m = entry as Partial<Milestone>;
    if (typeof m.id !== 'string' || typeof m.name !== 'string' || typeof m.scheduledAt !== 'string')
      continue;
    const sanitizedIds = sanitizeRelatedItemIds(m.relatedItemIds ?? m.relatedWorkableItemIds);
    const candidate: Milestone = {
      // Spread first so unrecognized per-milestone fields survive, for the same
      // reason the top-level spread in parseDiagramFile exists.
      ...m,
      id: m.id,
      type: typeof m.type === 'string' && m.type.trim() !== '' ? m.type : 'release',
      name: m.name.trim(),
      scheduledAt: m.scheduledAt,
      version: typeof m.version === 'string' ? m.version : undefined,
      shippedAt: parseShippedAt(m.shippedAt),
      demoNotes: parseReleaseDemoNotes(m.demoNotes),
      description: typeof m.description === 'string' ? m.description : undefined,
      color: typeof m.color === 'string' ? m.color : undefined,
      icon: typeof m.icon === 'string' ? m.icon : undefined,
      relatedItemIds: sanitizedIds,
      relatedWorkableItemIds: sanitizedIds,
      createdAt: typeof m.createdAt === 'string' ? m.createdAt : undefined,
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : undefined,
    };
    const errors = validateMilestone(candidate);
    if (errors.length > 0) continue;
    result.push(candidate);
  }
  return result;
}

/** Normalized demo fields, absent (not empty) when the file has none, so a
 * file without demos round-trips without gaining keys. */
function parsedDemoFields(
  rawDemos: unknown,
  rawMedia: unknown,
  rawFeedback: unknown,
): {
  demos: Demo[] | undefined;
  demoMedia: Record<string, DemoMedia> | undefined;
  demoFeedback: FeedbackItem[] | undefined;
} {
  const parsed = parseDemosDocument(rawDemos, rawMedia, rawFeedback);
  const hasDemos = parsed.demos.length > 0;
  return {
    demos: hasDemos ? parsed.demos : undefined,
    demoMedia: Object.keys(parsed.media).length > 0 ? parsed.media : undefined,
    demoFeedback: hasDemos && parsed.feedback.length > 0 ? parsed.feedback : undefined,
  };
}

/**
 * Parses and lightly validates a diagram file loaded from disk.
 * `scenarios`/`requirements`/`programIncrements`/`team`/`milestones` all default to an empty
 * state so files saved before those features existed still open without
 * error.
 */
export function parseDiagramFile(raw: string): DiagramFile {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed?.nodes) || !Array.isArray(parsed?.edges)) {
    throw new Error('File does not look like a diagram export (missing nodes/edges).');
  }

  // Restore fallback definitions into registries if present
  if (parsed.shapeFallbacks && typeof parsed.shapeFallbacks === 'object') {
    for (const [id, def] of Object.entries(parsed.shapeFallbacks)) {
      if (def && typeof def === 'object' && !globalShapeRegistry.getShape(id)) {
        try {
          globalShapeRegistry.registerShape(def as ShapeDefinition);
        } catch {
          // Ignore registration failures for corrupted fallbacks
        }
      }
    }
  }

  if (parsed.iconFallbacks && typeof parsed.iconFallbacks === 'object') {
    for (const [id, def] of Object.entries(parsed.iconFallbacks)) {
      if (def && typeof def === 'object' && !globalIconRegistry.getIcon(id)) {
        try {
          globalIconRegistry.registerIcon(def as IconDefinition);
        } catch {
          // Ignore registration failures for corrupted fallbacks
        }
      }
    }
  }

  // Bring the file forward before normalizing: migrations operate on raw file
  // shapes, the normalizers below operate on current-version shapes. A file
  // from a newer build throws here rather than being half-loaded.
  const { file: upgraded } = migrateToCurrent(parsed as RawDiagramFile, SCHEMA_VERSION);
  const images = parseDocumentImages(upgraded.images);

  // Spread first so that any top-level key this build doesn't recognize - for
  //  instance, a field added by a newer patch release - survives the round trip
  // instead of being silently dropped and then lost on the next save. Known
  // fields are overwritten by their normalized forms immediately below.
  return {
    ...(upgraded as object),
    schemaVersion: SCHEMA_VERSION,
    title: upgraded.title ?? 'Untitled Diagram',
    nodes: upgraded.nodes,
    edges: upgraded.edges,
    scenarios: Array.isArray(upgraded.scenarios) ? upgraded.scenarios : [],
    requirements: parseRequirementsDocument(upgraded.requirements),
    programIncrements: parseProgramIncrements(upgraded.programIncrements),
    team: parseTeamDocument(upgraded.team),
    milestones: parseMilestones(upgraded.milestones),
    // Normalized through the document reader and compacted again, so a file
    // carries the same minimal, sanitized value whichever build wrote it.
    srd: upgraded.srd === undefined ? undefined : compactSrdState(expandSrdFileValue(upgraded.srd)),
    ...parsedDemoFields(upgraded.demos, upgraded.demoMedia, upgraded.demoFeedback),
    images: Object.keys(images).length > 0 ? images : undefined,
    shapeFallbacks: upgraded.shapeFallbacks,
    iconFallbacks: upgraded.iconFallbacks,
    metadata: upgraded.metadata ?? { updatedAt: new Date().toISOString() },
  } as DiagramFile;
}
