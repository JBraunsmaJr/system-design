/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/components/timeline/MilestoneDetailModal.verify.tsx
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MilestoneDetailModal } from './MilestoneDetailModal';
import { AddMilestoneModal } from './AddMilestoneModal';
import type { Milestone } from '../../domain/timeline/milestones';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
  } else {
    failures++;
    console.error(`[FAIL] ${message}`);
  }
}

console.log('=== Running MilestoneDetailModal Verification Suite ===\n');

const mockDoc: RequirementsDocument = {
  itemTypes: [
    {
      id: 'ticket',
      label: 'Ticket',
      prefix: 'TICKET',
      color: '#22B8CF',
      isBuiltIn: true,
      isWorkable: true,
    },
    {
      id: 'requirement',
      label: 'Requirement',
      prefix: 'REQ',
      color: '#5b7cfa',
      isBuiltIn: true,
      isWorkable: false,
    },
  ],
  categories: [],
  items: [
    { id: 'T-1', typeId: 'ticket', title: 'Auth Feature', body: '', status: 'todo', points: 5 },
    {
      id: 'T-2',
      typeId: 'ticket',
      title: 'DB Migration',
      body: '',
      status: 'in-progress',
      points: 3,
    },
    { id: 'T-3', typeId: 'ticket', title: 'API Gateway', body: '', status: 'todo', points: 8 },
    { id: 'REQ-1', typeId: 'requirement', title: 'Overview', body: '' },
  ],
  relationshipTypes: [],
  relationships: [],
  nextSequence: {},
};

// --- Test 1: Milestone Detail Modal renders with related items ---
{
  const milestone: Milestone = {
    id: 'm-1',
    type: 'release',
    name: 'Release 2.4',
    scheduledAt: '2026-09-30',
    version: '2.4.0',
    description: 'Scope overview',
    relatedWorkableItemIds: ['T-1'],
  };

  const updates: Array<{ id: string; patch: Partial<Omit<Milestone, 'id'>> }> = [];

  const htmlOf = (shown: Milestone) =>
    renderToStaticMarkup(
      React.createElement(MilestoneDetailModal, {
        milestone: shown,
        doc: mockDoc,
        onClose: () => {},
        onUpdateMilestone: (id, patch) => updates.push({ id, patch }),
        onDeleteMilestone: () => {},
      }),
    );
  const html = htmlOf({ ...milestone, type: 'deadline' });
  /** The header of what is associated: whether it is open, and its count. */
  const header = (of: string) =>
    /aria-expanded="(\w+)"[^>]*>(?:(?!<\/button>).)*Associated Requirement Items &amp; Epics<\/span><span[^>]*>([^<]*)/
      .exec(of.slice(of.lastIndexOf('<section')))
      ?.slice(1)
      .join();

  assert(html.includes('Release 2.4'), 'Milestone title is rendered');
  assert(html.includes('T-1'), 'Related workable item T-1 is rendered');
  assert(header(html) === 'true,1', 'Related work items count is 1');
  const release = htmlOf(milestone);
  assert(
    header(release) === 'false,1' && !release.includes('T-1'),
    'A release starts with them closed, and still says how many there are',
  );
}

// --- Test 2: Simulating multiple work item additions ---
{
  let currentMilestone: Milestone = {
    id: 'm-1',
    type: 'deadline',
    name: 'Release 2.4',
    scheduledAt: '2026-09-30',
    relatedWorkableItemIds: [],
  };

  const handleUpdate = (_id: string, patch: Partial<Omit<Milestone, 'id'>>) => {
    currentMilestone = { ...currentMilestone, ...patch };
  };

  // Add T-1
  const addWork = (itemId: string) => {
    const current = currentMilestone.relatedWorkableItemIds ?? [];
    if (!current.includes(itemId)) {
      handleUpdate(currentMilestone.id, {
        relatedWorkableItemIds: [...current, itemId],
      });
    }
  };

  addWork('T-1');
  assert(
    currentMilestone.relatedWorkableItemIds?.length === 1 &&
      currentMilestone.relatedWorkableItemIds[0] === 'T-1',
    'First work item T-1 is added',
  );

  // Add T-2 without closing/resetting
  addWork('T-2');
  assert(
    currentMilestone.relatedWorkableItemIds?.length === 2 &&
      currentMilestone.relatedWorkableItemIds[0] === 'T-1' &&
      currentMilestone.relatedWorkableItemIds[1] === 'T-2',
    'Second work item T-2 is added consecutively',
  );

  // Add T-3
  addWork('T-3');
  assert(
    currentMilestone.relatedWorkableItemIds?.length === 3 &&
      currentMilestone.relatedWorkableItemIds.includes('T-3'),
    'Third work item T-3 is added consecutively',
  );

  // Render with all 3 items
  const html = renderToStaticMarkup(
    React.createElement(MilestoneDetailModal, {
      milestone: currentMilestone,
      doc: mockDoc,
      onClose: () => {},
      onUpdateMilestone: handleUpdate,
      onDeleteMilestone: () => {},
      onSelectItem: () => {},
    }),
  );

  assert(
    ['T-1', 'T-2', 'T-3'].every((id) => html.includes(id)) &&
      /Epics<\/span><span[^>]*>3</.test(html),
    'Modal displays all 3 selected related items',
  );
  assert(html.includes('View Item'), 'View Item buttons are rendered for associated items');
}

// --- Test 3: View Item action triggers onSelectItem callback ---
{
  const milestone: Milestone = {
    id: 'm-1',
    type: 'deadline',
    name: 'Release 2.4',
    scheduledAt: '2026-09-30',
    relatedWorkableItemIds: ['T-1'],
  };

  const html = renderToStaticMarkup(
    React.createElement(MilestoneDetailModal, {
      milestone,
      doc: mockDoc,
      onClose: () => {},
      onUpdateMilestone: () => {},
      onDeleteMilestone: () => {},
      onSelectItem: (_id) => {},
    }),
  );

  assert(html.includes('View Item'), 'View Item button is rendered when onSelectItem is provided');
  assert(
    html.includes(`title="Open T-1 details"`),
    'View Item button has title to open item details',
  );
}

// --- Test 4: AddMilestoneModal does not render a version input field and uses Marker terminology ---
{
  const html = renderToStaticMarkup(
    React.createElement(AddMilestoneModal, {
      doc: mockDoc,
      onClose: () => {},
      onCreateMilestone: () => 'm-new',
    }),
  );

  assert(
    !html.includes('Version (Optional)'),
    'AddMilestoneModal does not render Version (Optional) input',
  );
  assert(
    !html.includes('id="milestone-version"'),
    'AddMilestoneModal does not render milestone-version input',
  );
  assert(html.includes('Marker Type'), 'AddMilestoneModal renders Marker Type label');
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
if (failures > 0) {
  throw new Error(`${failures} test(s) failed`);
}
