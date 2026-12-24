/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/srdDataAggregator.verify.ts
 */
import type { Edge, Node } from '@xyflow/react';
import type { RequirementsDocument } from '../requirements/requirementsTypes';
import type { Milestone } from '../timeline/milestones';
import type { ProgramIncrement } from '../timeline/programIncrements';
import type { TeamDocument } from '../timeline/teamTypes';
import { aggregateSrdData } from './srdDataAggregator';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1;
    console.error(`FAIL: ${message}`);
  }
}

console.log('Testing SRD Data Aggregator...');

const mockDoc: RequirementsDocument = {
  itemTypes: [
    {
      id: 'req',
      label: 'Requirement',
      prefix: 'REQ',
      color: '#3b82f6',
      isBuiltIn: true,
      isWorkable: false,
    },
    {
      id: 'epic',
      label: 'Epic',
      prefix: 'EPIC',
      color: '#8b5cf6',
      isBuiltIn: true,
      isWorkable: false,
    },
    {
      id: 'task',
      label: 'Task',
      prefix: 'TSK',
      color: '#10b981',
      isBuiltIn: true,
      isWorkable: true,
    },
  ],
  categories: [
    { id: 'cat-auth', label: 'Authentication', color: '#6366f1' },
    { id: 'cat-core', label: 'Core Engine', color: '#ec4899' },
  ],
  items: [
    {
      id: 'REQ-1',
      typeId: 'req',
      title: 'User Login Support',
      body: 'Must support OAuth2',
      categoryId: 'cat-auth',
    },
    {
      id: 'EPIC-1',
      typeId: 'epic',
      title: 'Core Security',
      body: 'Security epic',
      categoryId: 'cat-auth',
    },
    {
      id: 'TSK-1',
      typeId: 'task',
      title: 'Implement JWT validation',
      body: 'Token checks',
      categoryId: 'cat-auth',
      sprintId: 'sprint-1',
      points: 5,
      status: 'done',
      assigneeId: 'member-1',
    },
    {
      id: 'TSK-2',
      typeId: 'task',
      title: 'Rate Limiter',
      body: 'Redis based',
      categoryId: 'cat-core',
      sprintId: 'sprint-1',
      points: 3,
      status: 'in-progress',
    },
    {
      id: 'TSK-3',
      typeId: 'task',
      title: 'Audit Logger',
      body: 'Structured logs',
      categoryId: 'cat-core',
      points: 2,
      status: 'todo',
    },
  ],
  relationshipTypes: [
    {
      id: 'blocks',
      label: 'Blocks',
      inverseLabel: 'Is blocked by',
      color: '#ef4444',
      isBuiltIn: true,
      isBlocking: true,
    },
    {
      id: 'parent-of',
      label: 'Parent of',
      inverseLabel: 'Child of',
      color: '#8b5cf6',
      isBuiltIn: true,
      isBlocking: false,
    },
  ],
  relationships: [
    { id: 'rel-1', typeId: 'parent-of', fromItemId: 'EPIC-1', toItemId: 'TSK-1' },
    { id: 'rel-2', typeId: 'blocks', fromItemId: 'TSK-1', toItemId: 'TSK-2' },
  ],
  nextSequence: { REQ: 2, EPIC: 2, TSK: 4 },
};

const mockNodes: Node[] = [
  {
    id: 'node-auth',
    type: 'typed',
    position: { x: 0, y: 0 },
    data: {
      nodeType: 'service',
      label: 'Auth Service',
      description: 'Handles OAuth2 authentication and token issuance',
      linkedRequirementIds: ['REQ-1', 'TSK-1'],
    },
  },
  {
    id: 'node-db',
    type: 'typed',
    position: { x: 200, y: 0 },
    data: {
      nodeType: 'database',
      label: 'PostgreSQL DB',
      description: 'Primary datastore',
    },
  },
];

const mockEdges: Edge[] = [
  {
    id: 'edge-1',
    source: 'node-auth',
    target: 'node-db',
    data: {
      label: 'Store user sessions',
      edgeType: 'tcp',
    },
  },
];

const mockMilestones: Milestone[] = [
  {
    id: 'ms-1',
    name: 'v1.0 Beta Release',
    scheduledAt: '2026-10-15',
    type: 'release',
    description: 'First public beta',
    createdAt: '2026-09-01',
    updatedAt: '2026-09-01',
    relatedItemIds: ['TSK-1'],
  },
];

const mockPIs: ProgramIncrement[] = [
  {
    id: 'pi-1',
    name: 'PI 1',
    startDate: '2026-10-01',
    sprints: [{ id: 'sprint-1', name: 'Sprint 1', durationDays: 14 }],
  },
];

const mockTeam: TeamDocument = {
  members: [{ id: 'member-1', name: 'Alice Engineer', role: 'Lead Architect', ptoSpans: [] }],
  settings: { defaultPointsPerDay: 1, excludeUsHolidays: true, extraDaysOff: [] },
};

// --- Test 1: Aggregation & Summary Stats ---
{
  const srdData = aggregateSrdData({
    title: 'Identity Platform SRD',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    milestones: mockMilestones,
    programIncrements: mockPIs,
    teamDoc: mockTeam,
  });

  assert(srdData.metadata.title === 'Identity Platform SRD', 'Title matches input');
  assert(srdData.metadata.authors[0].name === 'Alice Engineer', 'Author mapped from teamDoc');
  assert(srdData.architecture.components.length === 2, 'Component count matches nodes');
  assert(srdData.architecture.connections.length === 1, 'Connection count matches edges');
  assert(
    srdData.architecture.connections[0].fromName === 'Auth Service',
    'Resolved source node name',
  );
  assert(
    srdData.architecture.connections[0].toName === 'PostgreSQL DB',
    'Resolved target node name',
  );

  const stats = srdData.requirements.summaryStats;
  assert(stats.total === 5, 'Total requirements is 5');
  assert(stats.completed === 1, '1 task completed');
  assert(stats.inProgress === 1, '1 task in progress');
  assert(stats.totalPoints === 10, 'Total points = 5 + 3 + 2 = 10');
  assert(stats.completedPoints === 5, 'Completed points = 5');

  console.log('✓ Test 1: Aggregation and summary stats passed');
}

// --- Test 1b: Custom Organization & Metadata Overrides ---
{
  const srdData = aggregateSrdData({
    title: 'Acme Architecture SRD',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    metadataOverrides: {
      organization: 'Acme Corp Labs',
      version: '2.1.0',
    },
  });

  assert(
    srdData.metadata.organization === 'Acme Corp Labs',
    'Custom organization override respected',
  );
  assert(srdData.metadata.version === '2.1.0', 'Custom version override respected');
  assert(
    Boolean(srdData.headersAndFooters.footerLeft?.includes('Acme Corp Labs')),
    'Organization reflected in footer default',
  );

  console.log('✓ Test 1b: Metadata overrides passed');
}

// --- Test 2: Traceability Matrix with cross-node and cross-requirement links ---
{
  const srdData = aggregateSrdData({
    title: 'Traceability Test',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    milestones: mockMilestones,
    programIncrements: mockPIs,
  });

  assert(
    srdData.traceability.length === 4,
    'Traceability matrix contains 2 requirement rels + 2 node req links',
  );
  const reqRel = srdData.traceability.find((t) => t.sourceId === 'TSK-1' && t.targetId === 'TSK-2');
  assert(reqRel !== undefined && reqRel.relation === 'Blocks', 'Requirement relation mapped');

  const nodeRel = srdData.traceability.find(
    (t) => t.sourceId === 'node-auth' && t.targetId === 'REQ-1',
  );
  assert(
    nodeRel !== undefined && nodeRel.relation === 'Implements / Satisfies',
    'Node to requirement link mapped',
  );

  console.log('✓ Test 2: Traceability matrix passed');
}

// --- Test 3: Roadmap Sprints & Inferred Epic Schedules ---
{
  const srdData = aggregateSrdData({
    title: 'Roadmap Test',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    milestones: mockMilestones,
    programIncrements: mockPIs,
  });

  assert(srdData.roadmap.sprints.length === 1, 'Sprint list mapped');
  assert(srdData.roadmap.sprints[0].totalPoints === 8, 'Sprint 1 points = 5 + 3 = 8');
  assert(srdData.roadmap.sprints[0].assignedItems.includes('TSK-1'), 'Sprint 1 includes TSK-1');
  assert(srdData.roadmap.sprints[0].assignedItems.includes('TSK-2'), 'Sprint 1 includes TSK-2');

  assert(srdData.roadmap.epicSchedules.length === 1, 'Epic schedule computed');
  assert(srdData.roadmap.epicSchedules[0].epicId === 'EPIC-1', 'Epic schedule has EPIC-1');
  assert(
    srdData.roadmap.epicSchedules[0].epicTitle === 'Core Security',
    'Epic title is Core Security',
  );

  console.log('✓ Test 3: Roadmap sprints and epic schedule passed');
}

// --- Test 4: Item Context Snapshots and Framings ---
{
  const srdData = aggregateSrdData({
    title: 'Item Snapshots Test',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    itemSnapshots: {
      'REQ-1': 'data:image/png;base64,sampleSnap',
    },
    itemFramings: {
      'REQ-1': { offsetX: 20, offsetY: -10, zoom: 1.25 },
    },
  });

  const authItems = srdData.requirements.itemsByCategory['cat-auth'];
  const req1 = authItems.find((i) => i.id === 'REQ-1');
  assert(req1 !== undefined, 'REQ-1 found in auth category');
  assert(
    req1?.contextSnapshotBase64 === 'data:image/png;base64,sampleSnap',
    'Snapshot attached to REQ-1',
  );
  assert(req1?.snapshotFraming?.offsetX === 20, 'Framing offsetX attached to REQ-1');
  assert(req1?.snapshotFraming?.zoom === 1.25, 'Framing zoom attached to REQ-1');

  console.log('✓ Test 4: Item snapshots and framings passed');
}

// --- Test 5: Sub-diagram nodes linked to requirement items ---
{
  const nodesWithSubDiagram: Node[] = [
    ...mockNodes,
    {
      id: 'sub-node-worker',
      type: 'typed',
      position: { x: 50, y: 50 },
      data: {
        nodeType: 'worker',
        label: 'Auth Background Worker',
        description: 'Processes background token rotations',
        parentPath: ['node-auth'],
        linkedRequirementIds: ['TSK-3'],
      },
    },
  ];

  const srdData = aggregateSrdData({
    title: 'Subdiagram Linkage Test',
    nodes: nodesWithSubDiagram,
    edges: mockEdges,
    doc: mockDoc,
    itemSnapshots: {
      'TSK-3': 'data:image/png;base64,subdiagramWorkerSnap',
    },
  });

  const coreItems = srdData.requirements.itemsByCategory['cat-core'];
  const tsk3 = coreItems.find((i) => i.id === 'TSK-3');
  assert(tsk3 !== undefined, 'TSK-3 found in core category');
  assert(
    Boolean(tsk3?.linkedNodeIds && tsk3.linkedNodeIds.includes('sub-node-worker')),
    'TSK-3 linked to sub-diagram node ID',
  );
  assert(
    Boolean(tsk3?.linkedNodeLabels && tsk3.linkedNodeLabels.includes('Auth Background Worker')),
    'TSK-3 linked to sub-diagram node label',
  );
  assert(
    tsk3?.contextSnapshotBase64 === 'data:image/png;base64,subdiagramWorkerSnap',
    'Snapshot attached for ticket referencing sub-diagram node',
  );

  const subComp = srdData.architecture.components.find((c) => c.id === 'sub-node-worker');
  assert(subComp !== undefined, 'Sub-diagram node included in architecture component inventory');
  assert(
    Boolean(subComp?.linkedRequirementIds?.includes('TSK-3')),
    'Sub-diagram component inventory lists linked requirement TSK-3',
  );

  const subRel = srdData.traceability.find(
    (t) => t.sourceId === 'sub-node-worker' && t.targetId === 'TSK-3',
  );
  assert(subRel !== undefined, 'Sub-diagram node included in traceability matrix');

  console.log('✓ Test 5: Sub-diagram node links and snapshots passed');
}

// --- Test 6: Every PI reaches the roadmap, with or without sprints ---
{
  const pis: ProgramIncrement[] = [
    {
      id: 'pi-a',
      name: 'Platform',
      goal: 'Ship SSO',
      startDate: '2026-10-01',
      sprints: [
        { id: 'a-1', name: 'Sprint 1', durationDays: 14 },
        { id: 'a-2', name: 'Sprint 2', durationDays: 14 },
      ],
    },
    { id: 'pi-b', name: 'Platform', goal: 'Harden auth', startDate: '2027-01-01', sprints: [] },
    { id: 'pi-c', name: 'Mobile', startDate: '2027-04-01', sprints: [] },
  ];
  const srdData = aggregateSrdData({
    title: 'PIs',
    nodes: mockNodes,
    edges: mockEdges,
    doc: mockDoc,
    milestones: [],
    programIncrements: pis,
  });
  const listed = srdData.roadmap.programIncrements;
  assert(listed.map((p) => p.id).join() === 'pi-a,pi-b,pi-c', 'every PI is listed, in plan order');
  const b = listed.find((p) => p.id === 'pi-b');
  assert(
    b !== undefined && b.goal === 'Harden auth' && b.sprintCount === 0,
    'a PI with no sprints still carries its goal',
  );
  assert(listed.find((p) => p.id === 'pi-c')?.goal === undefined, 'a PI with no goal has none');
  assert(
    srdData.roadmap.sprints.map((sp) => sp.id).join() === 'a-1,a-2',
    'sprint rows are unchanged: one per sprint',
  );
  assert(
    srdData.roadmap.sprints.every((sp) => sp.piId === 'pi-a' && sp.piName === 'Platform'),
    "each sprint row carries its PI's id as well as its name",
  );

  console.log('✓ Test 6: PIs independent of sprints passed');
}

// A workspace ticket's text may name an item of another document.
{
  const item = {
    ...mockDoc.items[0],
    body: 'Per [#REQ-3](?doc=d-1&item=REQ-3 "Refunds, in Payments") and [this](https://example.com).',
  };
  const { requirements } = aggregateSrdData({
    title: 'References',
    nodes: [],
    edges: [],
    doc: { ...mockDoc, items: [item] },
    milestones: [],
    programIncrements: [],
  });
  assert(
    Object.values(requirements.itemsByCategory).flat()[0]?.body ===
      'Per #REQ-3 (Refunds, in Payments) and [this](https://example.com).',
    'a reference into another document is written out, and other links are kept',
  );
  console.log('✓ Test 7: references into other documents passed');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
} else {
  console.log('All srdDataAggregator tests passed successfully!\n');
}
