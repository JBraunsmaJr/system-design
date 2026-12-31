/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/srdMarkdownExport.verify.ts
 */
import { generateSrdMarkdown, interpolateTokens } from './srdMarkdownExport';
import { aggregateSrdData } from './srdDataAggregator';
import { AGILE_ENGINEERING_TEMPLATE, ENTERPRISE_FORMAL_TEMPLATE } from './srdTemplatePresets';
import type { RequirementsDocument } from '../requirements/requirementsTypes';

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

console.log('Testing SRD Markdown Exporter...');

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
      id: 'task',
      label: 'Task',
      prefix: 'TSK',
      color: '#10b981',
      isBuiltIn: true,
      isWorkable: true,
    },
  ],
  categories: [{ id: 'cat-auth', label: 'Authentication', color: '#6366f1' }],
  items: [
    {
      id: 'REQ-1',
      typeId: 'req',
      title: 'OAuth2 Authentication',
      body: 'Supports SSO via Google/GitHub',
      categoryId: 'cat-auth',
    },
    {
      id: 'TSK-1',
      typeId: 'task',
      title: 'Issue JWT Tokens',
      body: 'RS256 algorithm',
      categoryId: 'cat-auth',
      points: 5,
      status: 'done',
    },
  ],
  relationshipTypes: [
    {
      id: 'relates-to',
      label: 'Relates to',
      inverseLabel: 'Relates to',
      color: '#3b82f6',
      isBuiltIn: true,
      isBlocking: false,
    },
  ],
  relationships: [{ id: 'r1', typeId: 'relates-to', fromItemId: 'REQ-1', toItemId: 'TSK-1' }],
  nextSequence: { REQ: 2, TSK: 2 },
};

const srdData = aggregateSrdData({
  title: 'Secure Gateway SRD',
  doc: mockDoc,
  nodes: [
    {
      id: 'gw-node',
      type: 'typed',
      position: { x: 0, y: 0 },
      data: {
        nodeType: 'service',
        label: 'API Gateway',
        description: 'Entry gateway for API clients',
        linkedRequirementIds: ['REQ-1'],
      },
    },
  ],
  edges: [],
  milestones: [
    {
      id: 'm1',
      name: 'Alpha Launch',
      scheduledAt: '2026-11-01',
      type: 'release',
      description: 'Alpha release',
      createdAt: '2026-09-01',
      updatedAt: '2026-09-01',
      relatedItemIds: ['TSK-1'],
    },
  ],
  programIncrements: [
    {
      id: 'pi1',
      name: 'PI 1',
      startDate: '2026-10-01',
      sprints: [{ id: 'sp1', name: 'Sprint 1', durationDays: 14 }],
    },
  ],
});

// --- Diagram formats ---
{
  const PNG = 'data:image/png;base64,AAAA';
  const data = aggregateSrdData({
    title: 'Formats',
    doc: mockDoc,
    nodes: [
      {
        id: 'gw',
        type: 'typed',
        position: { x: 0, y: 0 },
        data: { nodeType: 'service', label: 'API "Gateway" #1', linkedRequirementIds: ['REQ-1'] },
      },
      {
        id: 'core',
        type: 'typed',
        position: { x: 0, y: 0 },
        data: { nodeType: 'service', label: 'Core' },
      },
      {
        id: 'db',
        type: 'typed',
        position: { x: 0, y: 0 },
        data: { nodeType: 'database', label: 'Orders DB', parentPath: ['core'] },
      },
      {
        id: 'far',
        type: 'typed',
        position: { x: 0, y: 0 },
        data: { nodeType: 'service', label: 'Unrelated' },
      },
    ],
    edges: [
      { id: 'e1', source: 'gw', target: 'core', data: { label: 'REST | JSON' } },
      { id: 'e2', source: 'far', target: 'db', data: { direction: 'both' } },
      // gw also reaches the database inside Core, through Core's boundary.
      { id: 'e3', source: 'gw', target: 'core', data: { label: 'SQL' } },
      { id: 'e4', source: 'port:e3:in', target: 'db', data: { parentPath: ['core'] } },
    ],
    milestones: [],
    programIncrements: [],
    diagramImageBase64: PNG,
    itemSnapshots: { 'REQ-1': PNG },
  });
  const listConfig = { ...ENTERPRISE_FORMAL_TEMPLATE, requirementsLayout: 'list' as const };

  const images = generateSrdMarkdown(data, listConfig);
  assert(
    images.includes(`![System Architecture Diagram](${PNG})`) &&
      images.includes(`![Architecture Context for REQ-1](${PNG})`) &&
      !images.includes('```mermaid'),
    'by default diagrams are embedded images, as they always were',
  );
  assert(
    generateSrdMarkdown(data, listConfig, { diagramFormat: 'image' }) === images,
    'and asking for images gives the same document',
  );

  const mermaid = generateSrdMarkdown(data, listConfig, { diagramFormat: 'mermaid' });
  assert(
    generateSrdMarkdown(data, { ...listConfig, markdownDiagramFormat: 'mermaid' }) === mermaid,
    "the document's own setting chooses the format when the caller does not",
  );
  assert(!mermaid.includes('base64'), 'as Mermaid, no image is embedded');
  const charts = mermaid
    .split('```mermaid')
    .slice(1)
    .map((part) => part.split('```')[0]);
  assert(charts.length === 2, 'as Mermaid, the architecture and the linked item each get a chart');
  const [whole, context] = charts;
  assert(
    whole.includes('flowchart LR') &&
      whole.includes('n0["API #quot;Gateway#quot; #35;1"]') &&
      /subgraph n1\["Core"\]\s+n2\[\("Orders DB"\)\]\s+end/.test(whole) &&
      whole.includes('n0 -->|"REST | JSON"| n1') &&
      whole.includes('n3 <--> n2') &&
      whole.includes('n0 -.-> n2'),
    'the architecture chart has every component, nesting, labels made safe, and each connection',
  );
  assert(
    context.includes(':::linked') &&
      context.includes('Core') &&
      !context.includes('Unrelated') &&
      context.includes('Orders DB'),
    "an item's chart shows the components it is linked to and their neighbors only",
  );
  const empty = generateSrdMarkdown(
    aggregateSrdData({
      title: 'Empty',
      doc: mockDoc,
      nodes: [],
      edges: [],
      milestones: [],
      programIncrements: [],
    }),
    listConfig,
    { diagramFormat: 'mermaid' },
  );
  assert(!empty.includes('```mermaid'), 'an empty diagram writes no chart');
}

// --- Test 1: Enterprise Formal Template Markdown Output ---
{
  const md = generateSrdMarkdown(srdData, ENTERPRISE_FORMAL_TEMPLATE);

  assert(md.includes('# Secure Gateway SRD'), 'Includes title');
  assert(md.includes('> **CONFIDENTIAL — INTERNAL USE ONLY**'), 'Includes classification banner');
  assert(md.includes('## 1. Executive Summary'), 'Includes Section 1');
  assert(md.includes('## 2. System Architecture & High-Level Design'), 'Includes Section 2');
  assert(md.includes('API Gateway'), 'Includes architecture component');
  assert(md.includes('## 3. Requirements & Constraints Specification'), 'Includes Section 3');
  assert(md.includes('OAuth2 Authentication'), 'Includes requirement item');
  assert(md.includes('## 4. Traceability & Dependency Matrix'), 'Includes Section 4');
  assert(md.includes('## 5. Delivery Roadmap & Program Increments'), 'Includes Section 5');
  assert(md.includes('Alpha Launch'), 'Includes milestone in roadmap');
  assert(
    md.includes('Nov 1, 2026') &&
      md.includes('| Oct 1, 2026 | Oct 14, 2026 |') &&
      !/20\d\d-\d\d-\d\d/.test(md),
    'Dates are written as they are on the plan',
  );

  console.log('✓ Test 1: Enterprise Formal Markdown output passed');
}

// --- Test 2: Agile Engineering Template Order & Filtering ---
{
  const md = generateSrdMarkdown(srdData, AGILE_ENGINEERING_TEMPLATE);

  assert(md.includes('> **ENGINEERING SPECIFICATION**'), 'Agile banner present');
  assert(md.includes('## System Architecture & Services'), 'Architecture section rendered');
  assert(md.includes('## Work Items & Backlog Requirements'), 'Requirements section rendered');
  assert(!md.includes('## Executive Summary'), 'Disabled executive summary section omitted');

  console.log('✓ Test 2: Agile Engineering template ordering passed');
}

// --- Test 3: Macro Token Replacement ---
{
  const result = interpolateTokens(
    'Doc: {{title}} | Ver: {{version}} | Org: {{organization}}',
    srdData,
  );
  assert(
    result === 'Doc: Secure Gateway SRD | Ver: 1.0 | Org: Engineering Organization',
    'Interpolates all tokens',
  );

  console.log('✓ Test 3: Token interpolation passed');
}

// --- Test 4: Dual Requirements Rendering (List vs Table) & Snapshots ---
{
  const dataWithSnapshots = {
    ...srdData,
    requirements: {
      ...srdData.requirements,
      itemsByCategory: {
        ...srdData.requirements.itemsByCategory,
        'cat-auth': srdData.requirements.itemsByCategory['cat-auth'].map((it) =>
          it.id === 'REQ-1'
            ? { ...it, contextSnapshotBase64: 'data:image/png;base64,mockSnap123' }
            : it,
        ),
      },
    },
  };

  // 4a. List view
  const mdList = generateSrdMarkdown(dataWithSnapshots, {
    ...AGILE_ENGINEERING_TEMPLATE,
    requirementsLayout: 'list',
  });
  assert(mdList.includes('#### REQ-1: OAuth2 Authentication'), 'List view renders H4 item headers');
  assert(
    mdList.includes('![Architecture Context for REQ-1](data:image/png;base64,mockSnap123)'),
    'List view embeds context snapshot',
  );
  assert(mdList.includes('*Dependencies & Links:*'), 'List view renders dependency links');

  // 4b. Table view
  const mdTable = generateSrdMarkdown(dataWithSnapshots, {
    ...AGILE_ENGINEERING_TEMPLATE,
    requirementsLayout: 'table',
  });
  assert(
    mdTable.includes('| ID | Title | Type | Priority | Status | Points | Sprint | Assignee |'),
    'Table view renders GFM table header',
  );
  assert(mdTable.includes('| `REQ-1` | **OAuth2 Authentication** |'), 'Table view renders row');

  // 4c. Component Inventory Table toggle
  const mdWithCompTable = generateSrdMarkdown(srdData, {
    ...ENTERPRISE_FORMAL_TEMPLATE,
    includeComponentTable: true,
  });
  assert(
    mdWithCompTable.includes('### Component Inventory'),
    'Component inventory included when enabled',
  );

  const mdWithoutCompTable = generateSrdMarkdown(srdData, {
    ...ENTERPRISE_FORMAL_TEMPLATE,
    includeComponentTable: false,
  });
  assert(
    !mdWithoutCompTable.includes('### Component Inventory'),
    'Component inventory omitted when disabled',
  );

  // 4d. Connections & Protocols Table toggle
  const mdWithConnTable = generateSrdMarkdown(srdData, {
    ...ENTERPRISE_FORMAL_TEMPLATE,
    includeConnectionsTable: true,
  });
  assert(
    mdWithConnTable.includes('### Connections & Protocols'),
    'Connections table included when enabled',
  );

  const mdWithoutConnTable = generateSrdMarkdown(srdData, {
    ...ENTERPRISE_FORMAL_TEMPLATE,
    includeConnectionsTable: false,
  });
  assert(
    !mdWithoutConnTable.includes('### Connections & Protocols'),
    'Connections table omitted when disabled',
  );

  console.log(
    '✓ Test 4: Dual layouts, snapshot embeds, component and connections table toggles passed',
  );
}

// --- Test 5: PI goals - one per PI, keyed by identity, sprints or not ---
{
  const roadmapOnly = {
    ...ENTERPRISE_FORMAL_TEMPLATE,
    sections: ENTERPRISE_FORMAL_TEMPLATE.sections.map((sec) => ({
      ...sec,
      enabled: sec.id === 'roadmap',
    })),
  };
  const withPis = (
    programIncrements: Parameters<typeof aggregateSrdData>[0]['programIncrements'],
  ) =>
    generateSrdMarkdown(
      aggregateSrdData({
        title: 'PIs',
        doc: mockDoc,
        nodes: [],
        edges: [],
        milestones: [],
        programIncrements,
      }),
      roadmapOnly,
    );

  const md = withPis([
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
  ]);
  assert(
    md.includes('- **Platform goal:** Ship SSO') && md.includes('- **Platform goal:** Harden auth'),
    'two PIs with the same name each show their own goal',
  );
  assert(md.split('Ship SSO').length - 1 === 1, "a PI's goal is listed once, not once per sprint");
  assert(md.includes('| **Platform** | Sprint 2 |'), 'sprint rows still show the PI name');

  const sprintless = withPis([
    { id: 'pi-c', name: 'Mobile', goal: 'Offline mode', startDate: '2027-04-01', sprints: [] },
  ]);
  assert(
    sprintless.includes('- **Mobile goal:** Offline mode') &&
      sprintless.includes('*No sprint iterations planned.*'),
    'a PI with no sprints still shows its goal, above the empty-sprints note',
  );

  console.log('✓ Test 5: PI goals passed');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
} else {
  console.log('All srdMarkdownExport tests passed successfully!\n');
}
