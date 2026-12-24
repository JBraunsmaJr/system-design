/**
 * Generates a schema fixture using THIS checkout's own serialization code.
 *
 * Run from inside a worktree of a historical commit. `toDiagramFile` gained
 * one parameter per schema version and its signature is purely additive, so we
 * pass the full superset positionally - older versions ignore the tail.
 *
 * Never hand-author these fixtures. The point is to capture what each version
 * actually wrote, not what we currently believe it wrote.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

// Serialization moved from src/domain/ to src/domain/canvas/; historical
// commits have it at the old path, newer ones at the new path.
const serialization: Record<string, unknown> =
  await import('./src/domain/canvas/serialization').catch(
    () => import('./src/domain/serialization'),
  );

// Commits from before the SRD was document content have no srdSettings; for
// them `srd` is undefined and the trailing argument is ignored.
const srdSettings = (await import('./src/domain/srd/srdSettings').catch(() => null)) as {
  expandSrdFileValue(raw: unknown): unknown;
} | null;

// Commits from before priorities, objectives and comments (schema 0.10) have
// no workPriority module; for them none of that is written, so their
// fixtures stay byte-for-byte what they were.
const hasPriorities =
  (await import('./src/domain/requirements/workPriority').catch(() => null)) !== null;

// Commits from before images in text (schema 0.11) have no such module; for
// them no text shows one.
const hasImages =
  (await import('./src/domain/images/documentImages').catch(() => null)) !== null;

// A 1x1 PNG; its id is the SHA-256 of its bytes, as the editor would compute it.
const PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAfbLI3wAAAABJRU5ErkJggg==';
const pixelId = (await import('node:crypto'))
  .createHash('sha256')
  .update(Buffer.from(PIXEL_PNG, 'base64'))
  .digest('hex');

const FIXED_DATE = '2026-01-01T00:00:00.000Z';

const node = (
  id: string,
  nodeType: string,
  label: string,
  x: number,
  y: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  type: 'typed',
  position: { x, y },
  data: {
    nodeType,
    label,
    description: `${label} description`,
    properties: { owner: 'platform-team', tier: '1' },
    tags: ['fixture'],
    ...extra,
  },
});

// Level 2 of the sub-diagram tree (nested inside level 1).
const level2 = {
  nodes: [node('l2-a', 'service', 'Token Validator', 40, 40)],
  edges: [],
};

// Level 1, itself nested inside the top-level auth node.
const level1 = {
  nodes: [
    node('l1-a', 'service', 'Credential Store', 40, 40, { subDiagram: level2 }),
    node('l1-b', 'database', 'Session Cache', 260, 40),
  ],
  edges: [{ id: 'l1-e1', source: 'l1-a', target: 'l1-b', data: { label: 'reads' } }],
};

const nodes = [
  node('n-gateway', 'service', 'API Gateway', 0, 0, {
    color: '#4f46e5',
    zIndex: 2,
  }),
  // Three levels deep, exercising WS5-R9 (lossless flattening).
  node('n-auth', 'service', 'Auth Service', 240, 0, {
    subDiagram: level1,
    hasSubDiagram: true,
  }),
  node('n-db', 'database', 'Primary Postgres', 480, 0),
  node('n-note', 'text', 'Fixture annotation', 0, 200, {
    textColor: '#111827',
    fontSize: 14,
  }),
  node('n-boundary', 'group', 'Trust Boundary', -40, -60),
];

const edges = [
  {
    id: 'e1',
    source: 'n-gateway',
    target: 'n-auth',
    data: { label: 'authenticates', edgeType: 'sync' },
  },
  {
    id: 'e2',
    source: 'n-auth',
    target: 'n-db',
    data: { label: 'persists', edgeType: 'async' },
  },
];

const scenarios = [
  {
    id: 's1',
    title: 'Login flow',
    steps: [
      {
        id: 's1-1',
        title: 'Request arrives',
        narration: 'Client hits the gateway',
        path: [],
        focusNodeIds: ['n-gateway'],
        focusEdgeIds: [],
      },
      {
        id: 's1-2',
        title: 'Validate',
        path: [],
        focusNodeIds: ['n-auth'],
        focusEdgeIds: ['e1'],
      },
      // Exercises a step that navigates into a nested sub-diagram.
      {
        id: 's1-3',
        title: 'Check credentials',
        path: ['n-auth'],
        focusNodeIds: ['l1-a'],
        focusEdgeIds: ['l1-e1'],
      },
    ],
  },
];

const requirements = {
  itemTypes: [
    {
      id: 'type-req',
      label: 'Requirement',
      prefix: 'REQ',
      color: '#7c3aed',
      isBuiltIn: true,
      isWorkable: false,
    },
    {
      id: 'type-ticket',
      label: 'Ticket',
      prefix: 'TICKET',
      color: '#2563eb',
      isBuiltIn: true,
      isWorkable: true,
    },
  ],
  categories: [{ id: 'cat-sec', label: 'Security', color: '#dc2626' }],
  items: [
    {
      id: 'REQ-1',
      typeId: 'type-req',
      title: 'Authentication overhaul',
      body: 'Replace the legacy session mechanism. See #TICKET-1.',
      categoryId: 'cat-sec',
    },
    {
      id: 'TICKET-1',
      typeId: 'type-ticket',
      title: 'Token validation at the gateway',
      body:
        'Validate tokens before routing.' +
        (hasImages ? `\n\n![Where it sits](image:${pixelId})` : ''),
      categoryId: 'cat-sec',
      sprintId: 'sp-1',
      assigneeId: 'm-1',
      points: 5,
      status: 'in-progress',
      ...(hasPriorities ? { workPriorityId: 'mission-critical' } : {}),
    },
    ...(hasPriorities
      ? [
          {
            id: 'OBJ-1',
            typeId: 'objective',
            title: 'Single sign-on for every internal tool',
            body: 'Delivered by #REQ-1.',
            objectivePiId: 'pi-1',
            objectiveCommitment: 'stretch',
            businessValue: 8,
            realizedBusinessValue: 6,
            businessValueNote: 'Two tools were left for the next PI.',
          },
        ]
      : []),
  ],
  relationshipTypes: [
    {
      id: 'rt-blocks',
      label: 'Blocks',
      inverseLabel: 'Is blocked by',
      color: '#ef4444',
      isBuiltIn: true,
      isDependency: true,
    },
  ],
  relationships: [
    {
      id: 'rel-1',
      typeId: 'rt-blocks',
      fromItemId: 'REQ-1',
      toItemId: 'TICKET-1',
    },
  ],
  nextSequence: { 'type-req': 2, 'type-ticket': 2 },
  ...(hasPriorities
    ? {
        comments: [
          {
            id: 'c-1',
            itemId: 'REQ-1',
            text: 'Does this cover service accounts?',
            author: { name: 'Fixture Engineer' },
            createdAt: FIXED_DATE,
            kind: 'needs-resolution',
            status: 'open',
          },
          {
            id: 'c-2',
            itemId: 'REQ-1',
            parentId: 'c-1',
            text: 'Yes, from sprint 2.',
            author: { name: 'Fixture Reviewer' },
            createdAt: '2026-01-01T00:05:00.000Z',
          },
        ],
      }
    : {}),
};

const programIncrements = [
  {
    id: 'pi-1',
    name: 'PI 2026.1',
    // Sprint dates are always derived from this plus cumulative durations -
    // never stored per sprint. See programIncrements.ts.
    startDate: '2026-01-06',
    sprints: [
      { id: 'sp-1', name: 'Sprint 1', durationDays: 14 },
      { id: 'sp-2', name: 'Sprint 2', durationDays: 14 },
    ],
    reservations: [
      {
        id: 'cr-1',
        name: 'Risk buffer',
        unit: 'percentage',
        value: 20,
        category: 'risk',
      },
      {
        id: 'cr-2',
        name: 'Sprint 1 bug bash',
        unit: 'points',
        value: 5,
        sprintId: 'sp-1',
        category: 'bugs',
      },
    ],
  },
];

const team = {
  members: [
    {
      id: 'm-1',
      name: 'Fixture Engineer',
      role: 'Engineer',
      avatarColor: '#0ea5e9',
      defaultPointsPerDay: 1.5,
      ptoSpans: [
        {
          id: 'pto-1',
          startDate: '2026-01-08',
          endDate: '2026-01-09',
          startHalfDay: 'afternoon',
          endHalfDay: 'full',
          note: 'Appointment',
        },
      ],
    },
    {
      id: 'm-2',
      name: 'Second Member',
      ptoSpans: [],
    },
  ],
  settings: {
    ...(hasPriorities
      ? {
          priorities: [
            { id: 'mission-critical', label: 'Mission critical', color: '#B4232C' },
            { id: 'high', label: 'High', color: '#E5484D' },
            { id: 'low', label: 'Low', color: '#3E9B6F' },
          ],
        }
      : {}),
    defaultPointsPerDay: 1,
    excludeUsHolidays: true,
    extraDaysOff: [
      {
        id: 'edo-1',
        name: 'Company offsite',
        date: '2026-01-02',
        isHalfDay: false,
      },
    ],
  },
};

const milestones = [
  {
    id: 'ms-1',
    type: 'release',
    name: 'Auth GA',
    scheduledAt: '2026-03-31',
    version: '1.0.0',
    description: 'General availability',
    color: '#16a34a',
  },
];

// Non-default in every stored category, so the fixture exercises each one.
const srd = srdSettings?.expandSrdFileValue({
  presetId: 'custom',
  requirementsLayout: 'list',
  theme: {
    primaryColor: '#0f766e',
    secondaryColor: '#334155',
    accentColor: '#0d9488',
    fontFamily: 'Inter, system-ui, sans-serif',
    tableDense: true,
    pageOrientation: 'landscape',
  },
  metadata: { organization: 'Fixture Org', version: '2.1.0' },
  framing: {
    'TICKET-1': { offsetX: 12, offsetY: -8, zoom: 1.25 },
    'REQ-1': { offsetX: 0, offsetY: 0, zoom: 1, hidden: true },
  },
});

// Demos (schema 0.9 onward): one segment of every kind, a code segment with
// two states, and an image a segment points at. Older commits ignore the
// trailing argument.
const demos = {
  demos: [
    {
      id: 'demo-1',
      title: 'Sign-in review',
      createdAt: FIXED_DATE,
      segments: [
        { id: 'seg-1', kind: 'slide', title: 'Sign-in review', layout: 'title', body: 'Sprint 12' },
        { id: 'seg-2', kind: 'scenario', title: '', scenarioId: 's1' },
        {
          id: 'seg-3',
          kind: 'code',
          title: 'Token check',
          language: 'typescript',
          outputLanguage: 'bash',
          outputChanges: true,
          states: [
            { id: 'seg-3-a', code: 'const token = read(request);', emphasis: '1' },
            {
              id: 'seg-3-b',
              title: 'Validate it',
              narration: 'The validator rejects expired tokens.',
              code: ['const token = read(request);', 'const ok = validate(token);'].join('\n'),
              // The whole line, and validate(token) within it.
              emphasis: '2, 2:12-26',
              output: 'ok = true',
            },
          ],
        },
        {
          id: 'seg-4',
          kind: 'image',
          title: 'Proof of concept',
          mediaId: pixelId,
          narration: 'Screenshot of the prototype.',
        },
        {
          id: 'seg-5',
          kind: 'slide',
          title: 'Next steps',
          layout: 'content',
          body: ['- Decide on token lifetime', '- Load test the validator'].join('\n'),
          narration: 'Two decisions to take.',
        },
      ],
    },
  ],
  media: {
    [pixelId]: {
      id: pixelId,
      name: 'pixel.png',
      mimeType: 'image/png',
      size: Buffer.from(PIXEL_PNG, 'base64').length,
      dataUrl: `data:image/png;base64,${PIXEL_PNG}`,
    },
  },
  // Feedback kept in the document; builds from before it ignore the field.
  feedback: [],
};

const toDiagramFile = serialization.toDiagramFile as (
  ...args: unknown[]
) => Record<string, unknown>;

const file = toDiagramFile(
  'Backward compatibility fixture',
  nodes,
  edges,
  scenarios,
  requirements,
  programIncrements,
  team,
  milestones,
  srd,
  demos,
  hasImages ? { [pixelId]: demos.media[pixelId] } : undefined,
);

// Pin the timestamp so fixtures are byte-stable across regeneration.
(file.metadata as Record<string, unknown>).updatedAt = FIXED_DATE;

const version = String(file.schemaVersion ?? 'unknown');
const outDir = process.env.FIXTURE_OUT ?? './fixtures';
mkdirSync(outDir, { recursive: true });
const path = `${outDir}/schema-${version}.json`;
writeFileSync(path, JSON.stringify(file, null, 2) + '\n');
console.log(`${version}\t${path}\t${Object.keys(file).length} top-level fields`);
