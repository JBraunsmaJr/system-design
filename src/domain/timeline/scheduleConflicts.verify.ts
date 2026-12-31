/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/domain/scheduleConflicts.verify.ts
 */
import { formatPlanDate } from './planDates';
import {
  findScheduleConflicts,
  checkScheduleConflict,
  findBlockingItemIds,
  describeConflictBriefly,
} from './scheduleConflicts';
import type {
  RequirementItem,
  RequirementRelationship,
  RelationshipType,
  RequirementItemType,
  RequirementsDocument,
} from '../requirements/requirementsTypes';
import {
  getBlockingEdges,
  hasBlockingCycle,
  withBlockerSide,
} from '../requirements/requirementsRegistry';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`ok: ${message}`);
  } else {
    failures++;
    (globalThis as unknown as { process: { exitCode: number } }).process.exitCode = 1; // run-tests.ts reads the exit status
    console.error(`FAIL: ${message}`);
  }
}

const itemTypes: RequirementItemType[] = [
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
];

const relationshipTypes: RelationshipType[] = [
  {
    id: 'blocks',
    label: 'Blocks',
    inverseLabel: 'Is blocked by',
    color: '#F0578C',
    isBuiltIn: true,
    isBlocking: true,
  },
  {
    id: 'relates',
    label: 'Relates to',
    inverseLabel: 'Relates to',
    color: '#98a2b3',
    isBuiltIn: true,
    isBlocking: false,
  },
];

function item(id: string, typeId: string, sprintId?: string): RequirementItem {
  return {
    id,
    typeId,
    title: id,
    body: '',
    status: typeId === 'ticket' ? 'todo' : undefined,
    sprintId,
  } as RequirementItem;
}
function rel(id: string, from: string, to: string, typeId = 'blocks'): RequirementRelationship {
  return { id, typeId, fromItemId: from, toItemId: to };
}

const SPRINT_1 = { startDate: '2026-01-01', endDate: '2026-01-14' };
const SPRINT_2 = { startDate: '2026-01-15', endDate: '2026-01-28' };

// === Part 1: a NON-WORKABLE blocker never blocks scheduling ===
// The reported bug. A Requirement can't be assigned to a sprint and
// never reaches "done" (defaultStatusForType gives it no status at all),
// so treating "the blocker isn't scheduled yet" as a hard block locked
// the ticket out of every sprint permanently, with no action available
// that could ever clear it.
{
  const items = [item('TICKET-1', 'ticket'), item('REQ-1', 'requirement')];
  const relationships = [rel('r1', 'REQ-1', 'TICKET-1')];

  const conflict = checkScheduleConflict(
    'TICKET-1',
    'sprint-1',
    SPRINT_1,
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    new Map(),
  );

  assert(
    conflict === null,
    'a ticket blocked by a Requirement can be assigned to a sprint - the non-workable blocker is not a scheduling conflict',
  );
}

// === Part 2: a WORKABLE unscheduled blocker still blocks ===
// The guard must not have thrown away the real rule along with the bug.
{
  const items = [item('TICKET-1', 'ticket'), item('TICKET-2', 'ticket')];
  const relationships = [rel('r1', 'TICKET-2', 'TICKET-1')];

  const conflict = checkScheduleConflict(
    'TICKET-1',
    'sprint-1',
    SPRINT_1,
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    new Map(),
  );

  assert(
    conflict?.severity === 'blocked',
    "a ticket blocked by another unscheduled TICKET is still blocked - the fix narrows the rule, it doesn't remove it",
  );
  assert(conflict?.blocker.id === 'TICKET-2', 'and names the actual blocker');
}

// === Part 3: mixed blockers - the workable one still wins ===
// A non-workable blocker must not mask a genuine one, and must not be
// reported in its place.
{
  const items = [
    item('TICKET-1', 'ticket'),
    item('TICKET-2', 'ticket'),
    item('REQ-1', 'requirement'),
  ];
  const relationships = [rel('r1', 'REQ-1', 'TICKET-1'), rel('r2', 'TICKET-2', 'TICKET-1')];

  const conflict = checkScheduleConflict(
    'TICKET-1',
    'sprint-1',
    SPRINT_1,
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    new Map(),
  );

  assert(
    conflict?.severity === 'blocked' && conflict.blocker.id === 'TICKET-2',
    'with both a Requirement and an unscheduled Ticket blocking it, the real blocker is still reported and the Requirement is ignored',
  );
}

// === Part 4: same-sprint workable blocker is still only a "risk" ===
{
  const items = [item('TICKET-1', 'ticket', 'sprint-1'), item('TICKET-2', 'ticket', 'sprint-1')];
  const relationships = [rel('r1', 'TICKET-2', 'TICKET-1')];
  const ranges = new Map([['TICKET-2', SPRINT_1]]);

  const conflict = checkScheduleConflict(
    'TICKET-1',
    'sprint-1',
    SPRINT_1,
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    ranges,
  );

  assert(
    conflict?.severity === 'risk',
    'a blocker in the SAME sprint is still a risk rather than a hard block - unchanged by this fix',
  );
}

// === Part 5: findScheduleConflicts agrees with checkScheduleConflict ===
// The board and the Gantt use different entry points for the same rule;
// they have to reach the same verdict or an item is rejected on drop and
// then flagged as fine once placed (or the reverse).
{
  const items = [item('TICKET-1', 'ticket', 'sprint-1'), item('REQ-1', 'requirement')];
  const relationships = [rel('r1', 'REQ-1', 'TICKET-1')];
  const ranges = new Map([['TICKET-1', SPRINT_1]]);

  const conflicts = findScheduleConflicts(
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    ranges,
  );

  assert(
    conflicts.length === 0,
    'an already-scheduled ticket is not flagged as conflicted just because a Requirement blocks it',
  );
}

// === Part 6: a real conflict is still found by findScheduleConflicts ===
{
  const items = [item('TICKET-1', 'ticket', 'sprint-1'), item('TICKET-2', 'ticket', 'sprint-2')];
  const relationships = [rel('r1', 'TICKET-2', 'TICKET-1')];
  const ranges = new Map([
    ['TICKET-1', SPRINT_1],
    ['TICKET-2', SPRINT_2],
  ]);

  const conflicts = findScheduleConflicts(
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    ranges,
  );

  assert(
    conflicts.length === 1 && conflicts[0].severity === 'blocked',
    'a blocker scheduled AFTER the item it blocks is still a genuine conflict',
  );
}

// === Part 7: findBlockingItemIds skips non-workable blockers ===
// Drives the drag-time "these must come first" highlight. An item that
// can never be scheduled can never come first.
{
  const items = [
    item('TICKET-1', 'ticket'),
    item('TICKET-2', 'ticket'),
    item('REQ-1', 'requirement'),
  ];
  const relationships = [rel('r1', 'REQ-1', 'TICKET-1'), rel('r2', 'TICKET-2', 'TICKET-1')];

  const blockers = findBlockingItemIds(
    'TICKET-1',
    relationships,
    relationshipTypes,
    itemTypes,
    items,
  );

  assert(
    !blockers.has('REQ-1'),
    'a Requirement is not highlighted as something that must be scheduled first',
  );
  assert(blockers.has('TICKET-2'), 'a workable blocker still is');
}

// === Part 8: traversal does not pass THROUGH a non-workable item ===
// TICKET-3 blocks REQ-1 blocks TICKET-1. Chasing through REQ-1 would
// pull in documentation lineage as if it were schedule ordering.
{
  const items = [
    item('TICKET-1', 'ticket'),
    item('TICKET-3', 'ticket'),
    item('REQ-1', 'requirement'),
  ];
  const relationships = [rel('r1', 'REQ-1', 'TICKET-1'), rel('r2', 'TICKET-3', 'REQ-1')];

  const blockers = findBlockingItemIds(
    'TICKET-1',
    relationships,
    relationshipTypes,
    itemTypes,
    items,
  );

  assert(
    blockers.size === 0,
    'traversal stops at the non-workable item rather than continuing to whatever blocks IT',
  );
}

// === Part 9: transitive workable chains still traverse fully ===
{
  const items = [
    item('TICKET-1', 'ticket'),
    item('TICKET-2', 'ticket'),
    item('TICKET-3', 'ticket'),
  ];
  const relationships = [rel('r1', 'TICKET-2', 'TICKET-1'), rel('r2', 'TICKET-3', 'TICKET-2')];

  const blockers = findBlockingItemIds(
    'TICKET-1',
    relationships,
    relationshipTypes,
    itemTypes,
    items,
  );

  assert(
    blockers.has('TICKET-2') && blockers.has('TICKET-3'),
    'an all-workable chain is still followed transitively',
  );
}

// === Part 10: non-blocking relationship types are still irrelevant ===
{
  const items = [item('TICKET-1', 'ticket'), item('TICKET-2', 'ticket')];
  const relationships = [rel('r1', 'TICKET-2', 'TICKET-1', 'relates')];

  const conflict = checkScheduleConflict(
    'TICKET-1',
    'sprint-1',
    SPRINT_1,
    items,
    relationships,
    relationshipTypes,
    itemTypes,
    new Map(),
  );

  assert(
    conflict === null,
    'a non-blocking relationship type never produces a conflict, workable or not',
  );
}

// === Part 11: the one-line description of a conflict ===
{
  const blocker = item('TICKET-9', 'ticket');
  assert(
    describeConflictBriefly({ severity: 'risk', blocker, blockerRange: SPRINT_1 }) ===
      'At risk: same sprint as its blocker TICKET-9',
    'a same-sprint risk names the blocker and says why it is only a risk',
  );
  assert(
    describeConflictBriefly({ severity: 'blocked', blocker, blockerRange: SPRINT_1 }) ===
      `Blocked by TICKET-9, not finished until ${formatPlanDate(SPRINT_1.endDate)}`,
    'a blocked item says when its blocker finishes',
  );
  assert(
    describeConflictBriefly({ severity: 'blocked', blocker, blockerRange: null }) ===
      'Blocked by TICKET-9, which is not scheduled',
    'a blocker with no sprint is described as not scheduled',
  );
}

// === Part 12: "Depends on" runs the other way from "Blocks" ===
// The reported bug: A depends on B is stored with A as the from item, and
// every check here read the from item as the blocker - so B could not go
// on a sprint until A was scheduled ahead of it.
{
  const withDependsOn: RelationshipType[] = [
    ...relationshipTypes,
    {
      id: 'depends-on',
      label: 'Depends on',
      inverseLabel: 'Depended on by',
      color: '#f59e0b',
      isBuiltIn: true,
      isBlocking: true,
      // No blockerSide: a document saved before the field existed.
    },
  ];
  const items = [item('TICKET-A', 'ticket'), item('TICKET-B', 'ticket')];
  const relationships = [rel('r1', 'TICKET-A', 'TICKET-B', 'depends-on')];
  const check = (id: string) =>
    checkScheduleConflict(
      id,
      'sprint-1',
      SPRINT_1,
      items,
      relationships,
      withDependsOn,
      itemTypes,
      new Map(),
    );

  assert(
    check('TICKET-B') === null,
    'when A depends on B, B can go on a sprint while A is unscheduled',
  );
  const forA = check('TICKET-A');
  assert(
    forA?.severity === 'blocked' && forA.blocker.id === 'TICKET-B',
    'when A depends on B, A is the one held back until B is scheduled',
  );

  const scheduled = [item('TICKET-A', 'ticket', 'sprint-1'), item('TICKET-B', 'ticket')];
  const found = findScheduleConflicts(
    scheduled,
    relationships,
    withDependsOn,
    itemTypes,
    new Map([['TICKET-A', SPRINT_1]]),
  );
  assert(
    found.length === 1 && found[0].item.id === 'TICKET-A' && found[0].blocker.id === 'TICKET-B',
    'a scheduled A that depends on an unscheduled B is reported with B as the blocker',
  );

  const blockersOfA = findBlockingItemIds(
    'TICKET-A',
    relationships,
    withDependsOn,
    itemTypes,
    items,
  );
  const blockersOfB = findBlockingItemIds(
    'TICKET-B',
    relationships,
    withDependsOn,
    itemTypes,
    items,
  );
  assert(
    blockersOfA.has('TICKET-B') && blockersOfB.size === 0,
    'dragging A highlights B as what must come first, and dragging B highlights nothing',
  );

  // A custom type that says which end comes first is honored either way.
  const custom: RelationshipType[] = [
    ...relationshipTypes,
    {
      id: 'needs',
      label: 'Needs',
      inverseLabel: 'Needed by',
      color: '#000000',
      isBuiltIn: false,
      isBlocking: true,
      blockerSide: 'to',
    },
  ];
  const customConflict = checkScheduleConflict(
    'TICKET-B',
    'sprint-1',
    SPRINT_1,
    items,
    [rel('r1', 'TICKET-A', 'TICKET-B', 'needs')],
    custom,
    itemTypes,
    new Map(),
  );
  assert(customConflict === null, 'a custom type whose to item comes first is read that way');

  // Turning a custom type round after the fact.
  const doc = {
    itemTypes,
    categories: [],
    items,
    relationshipTypes: custom,
    relationships: [rel('r1', 'TICKET-A', 'TICKET-B', 'needs')],
    nextSequence: {},
  } as unknown as RequirementsDocument;
  const turned = withBlockerSide(doc, 'needs', 'from');
  assert(
    turned !== null &&
      getBlockingEdges(turned.relationships, turned.relationshipTypes)[0].blockerId === 'TICKET-A',
    'a custom blocking type can be turned round, and its relationships are read the new way',
  );
  assert(
    withBlockerSide(doc, 'needs', 'to') === doc,
    'asking for the way it already is changes nothing',
  );
  assert(withBlockerSide(doc, 'blocks', 'to') === null, 'a built-in type cannot be turned round');
  // B blocks A already (B first). Turned round, "A needs B" would put A first too: a circle.
  const circular = {
    ...doc,
    relationships: [...doc.relationships, rel('r2', 'TICKET-B', 'TICKET-A', 'blocks')],
  };
  assert(!hasBlockingCycle(circular), 'two relationships that agree are not a circle');
  assert(
    withBlockerSide(circular, 'needs', 'from') === null,
    'turning a type round is refused when it would make a circular dependency',
  );
}

console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILURE(S)`);
