import type { EpicInferredSchedule, RequirementStatus } from '../requirements/requirementsTypes';

export interface RequirementItemViewModel {
  id: string;
  typeId: string;
  typeLabel: string;
  title: string;
  body: string;
  categoryId?: string;
  categoryLabel?: string;
  sprintId?: string;
  sprintName?: string;
  assigneeId?: string;
  assigneeName?: string;
  points?: number;
  /** How soon work is due (the team's level), or how much a requirement
   * matters (must, should, could) - whichever the item has. */
  priorityLabel?: string;
  /** The id of the status the item is in, as the team names it... */
  status?: RequirementStatus;
  /** ...what the team calls it... */
  statusLabel?: string;
  /** ...and which of the three tones every template has it is drawn in. */
  statusTone?: 'todo' | 'in-progress' | 'done';
  linkedNodeIds?: string[];
  linkedNodeLabels?: string[];
  contextSnapshotBase64?: string;
  snapshotFraming?: {
    offsetX: number;
    offsetY: number;
    zoom: number;
  };
}

/** One line of the document's PI objectives table: an objective, or the
 * totals of the PI whose objectives precede it. */
export interface SrdObjectiveRow {
  kind: 'objective' | 'total';
  /** Unique among the rows: the item id, or the PI's for its total. */
  key: string;
  /** Empty for an objective in no PI. */
  piName: string;
  /** "OBJ-1 Title" for an objective, "Total" for a total. */
  label: string;
  /** Committed or Stretch; for a total, the percentage achieved. */
  commitment: string;
  /** Business value from planning; for a total, the planned value. */
  businessValue?: number;
  /** Value realized; for a total, the sum of what has been evaluated. */
  realizedValue?: number;
  /** Why the realized value is what it is; for a total, how many
   * objectives have been evaluated. */
  note?: string;
}

export interface SrdArchitectureComponent {
  id: string;
  name: string;
  type: string;
  description?: string;
  status?: string;
  tags?: string[];
  properties?: Record<string, string>;
  codeLanguage?: string;
  codeContent?: string;
  linkedRequirementIds?: string[];
  /** The component this one is inside: the node whose sub-diagram holds
   * it, or the group it sits in. Absent at the top level. */
  parentId?: string;
}

export interface SrdArchitectureConnection {
  from: string;
  fromName?: string;
  to: string;
  toName?: string;
  label?: string;
  protocol?: string;
  edgeType?: string;
  direction?: 'forward' | 'reverse' | 'both';
  /**
   * Where an end that is a sub-diagram's boundary port really leads: the
   * component outside the sub-diagram that the port stands for. Absent when
   * that end is a component, or the port leads nowhere.
   */
  fromPeerId?: string;
  toPeerId?: string;
}

/** An image a description shows, as the PDF draws it. */
export interface SrdTextImage {
  /** PNG or JPEG. */
  dataUrl: string;
  width: number;
  height: number;
}

export interface SrdDataContext {
  /** The images its text shows, by hash. One that is not here is printed as
   * its name. */
  textImages?: Record<string, SrdTextImage>;
  metadata: {
    title: string;
    description?: string;
    generatedAt: string;
    version: string;
    authors: Array<{ name: string; email?: string; role?: string }>;
    organization?: string;
  };
  branding: {
    logoUrl?: string;
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    fontFamily: string;
  };
  headersAndFooters: {
    headerLeft?: string;
    headerRight?: string;
    footerLeft?: string;
    footerRight?: string;
    classificationBanner?: string;
  };
  architecture: {
    diagramImageBase64?: string;
    components: SrdArchitectureComponent[];
    connections: SrdArchitectureConnection[];
  };
  requirements: {
    categories: Array<{ id: string; label: string; color: string }>;
    itemsByCategory: Record<string, Array<RequirementItemViewModel>>;
    summaryStats: {
      total: number;
      completed: number;
      inProgress: number;
      totalPoints: number;
      completedPoints: number;
    };
  };
  traceability: Array<{
    sourceId: string;
    sourceTitle: string;
    relation: string;
    targetId: string;
    targetTitle: string;
  }>;
  roadmap: {
    milestones: Array<{
      id: string;
      title: string;
      targetDate?: string;
      status: string;
      type: string;
      description?: string;
      relatedItemIds?: string[];
    }>;
    /**
     * Every program increment, whether or not it has sprints yet, in plan
     * order - so a PI's goal reaches the document before its sprints exist.
     * Keyed by id: two PIs may share a name.
     */
    programIncrements: Array<{
      id: string;
      name: string;
      /** The PI's goal, if one was set. */
      goal?: string;
      startDate: string;
      sprintCount: number;
    }>;
    sprints: Array<{
      id: string;
      /** The PI this sprint belongs to - its identity, as names may repeat. */
      piId: string;
      piName: string;
      name: string;
      /** The sprint's goal, if one was set. */
      goal?: string;
      startDate: string;
      endDate: string;
      assignedItems: string[];
      totalPoints: number;
    }>;
    epicSchedules: Array<EpicInferredSchedule & { epicTitle?: string }>;
    /**
     * PI objectives and their business value (objectives.ts), in plan order
     * and committed first within a PI, each PI's objectives followed by one
     * `total` row. Objectives in no PI come last and have no total.
     */
    objectives: SrdObjectiveRow[];
  };
}

export type SrdSectionId =
  'executive_summary' | 'architecture' | 'requirements' | 'traceability' | 'roadmap';

export interface SrdSectionConfig {
  id: SrdSectionId;
  title: string;
  enabled: boolean;
  order: number;
  customIntroText?: string;
}

export interface SrdTemplateTheme {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  fontFamily: string;
  tableDense: boolean;
  pageOrientation: 'portrait' | 'landscape';
}

export interface SrdTemplateHeadersAndFooters {
  headerLeft?: string;
  headerRight?: string;
  footerLeft?: string;
  footerRight?: string;
  classificationBanner?: string;
  showPageNumbers: boolean;
}

/**
 * Which template draws the document. Templates are code: each is registered
 * in components/srd/pdf/templates, and this union is that registry's key, so
 * an id without a template (or the reverse) does not compile. `classic` is
 * the look the SRD has always had, and the default.
 */
export type SrdTemplateId = 'classic' | 'engineering' | 'briefing';

/**
 * A named starting point: a template plus the settings to start it with.
 * Historically called a "template", which is why the type keeps that name and
 * why exported JSON files use this shape.
 */
/**
 * How diagrams are written into the SRD's Markdown export.
 *  - `image`: the captured picture, as a file beside the text, in a zip.
 *    Looks exactly like the canvas.
 *  - `mermaid`: a Mermaid flowchart drawn from the components and
 *    connections. Small, readable as text and in a diff, and rendered by
 *    GitHub, GitLab and most wikis; laid out by Mermaid, not as on the canvas.
 */
export type SrdMarkdownDiagramFormat = 'image' | 'mermaid';

export interface SrdTemplateConfig {
  id: string;
  name: string;
  description?: string;
  /** Absent in presets and files written before templates were code. */
  templateId?: SrdTemplateId;
  requirementsLayout?: 'table' | 'list';
  includeComponentTable?: boolean;
  includeConnectionsTable?: boolean;
  /** Absent means `image`, which is what the export wrote before there was
   * a choice. */
  markdownDiagramFormat?: SrdMarkdownDiagramFormat;
  theme: SrdTemplateTheme;
  headersAndFooters: SrdTemplateHeadersAndFooters;
  sections: SrdSectionConfig[];
}

/**
 * Everything about how a document's SRD looks, apart from which template
 * draws it. Every field is required: a document always has a complete set,
 * filled from defaults where it has none of its own.
 */
export type SrdDocumentSettings = Required<
  Pick<
    SrdTemplateConfig,
    | 'requirementsLayout'
    | 'includeComponentTable'
    | 'includeConnectionsTable'
    | 'markdownDiagramFormat'
    | 'theme'
    | 'headersAndFooters'
    | 'sections'
  >
>;

/** How a requirement's context snapshot is framed. Only these parameters are
 * stored; every reader renders the image from them. */
export interface SrdSnapshotFraming {
  offsetX: number;
  offsetY: number;
  zoom: number;
  /** The snapshot was removed from the document. */
  hidden?: boolean;
}

/** Document metadata edited for the SRD, overriding what is derived from the
 * diagram. Absent fields fall back to the derived value. */
export type SrdMetadataOverrides = Partial<
  Pick<
    SrdDataContext['metadata'],
    'title' | 'description' | 'generatedAt' | 'version' | 'authors' | 'organization'
  >
>;

/** The SRD as stored in the document: shared by every collaborator, so
 * everyone sees and prints the same thing. */
export interface SrdDocumentState {
  templateId: SrdTemplateId;
  /** The preset last applied, or 'custom' once settings diverge from it. */
  presetId: string;
  settings: SrdDocumentSettings;
  metadata: SrdMetadataOverrides;
  /** Keyed by requirement item id. Absent means default framing. */
  framing: Record<string, SrdSnapshotFraming>;
  /**
   * A template id the document names that this build does not have - from a
   * newer version, say. The document draws with `templateId` (the default)
   * meanwhile; this is kept so it can be reported, and so saving the
   * document writes it back unchanged rather than losing the choice.
   */
  unsupportedTemplateId?: string;
}
