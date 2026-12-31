/**
 * Writes a document with a lot of made-up work in it, to try the app with on
 * a real deployment: epics, tickets and bugs over eight sprints and a backlog,
 * with a team, priorities, tags, estimates, links between them and a history.
 *
 * The sprint that is running is worked out from today, so make a new file
 * rather than keep an old one. The same count gives the same tickets.
 *
 * Run with: npx tsx scripts/gen-sample-tickets.ts [tickets] [file]
 * Then open the file in the editor, add it to a workspace, and choose
 * "Promote this document" to make them the workspace's.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { toDiagramFile } from '../src/domain/canvas/serialization';
import type { ItemHistoryEntry } from '../src/domain/requirements/itemHistory';
import {
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
} from '../src/domain/requirements/requirementsRegistry';
import type {
  RequirementItem,
  RequirementRelationship,
} from '../src/domain/requirements/requirementsTypes';
import {
  formatISODate,
  parseISODate,
  type ProgramIncrement,
  todayISO,
} from '../src/domain/timeline/programIncrements';
import { DEFAULT_TEAM_SETTINGS } from '../src/domain/timeline/teamTypes';

const count = Number(process.argv[2] ?? 600);
if (!Number.isInteger(count) || count < 1 || count > 5000) {
  console.error('How many tickets? A whole number from 1 to 5000.');
  process.exit(1);
}
const file = resolve(process.argv[3] ?? `sample-${count}-tickets.json`);

// Always the same numbers, so that two runs can be compared.
let seed = 20261;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
const chance = (of: number) => random() < of;

const SPRINT_DAYS = 14;
const SPRINTS = 8;
/** Counted from 0: four are over, and three are still to come. */
const CURRENT = 4;
const today = parseISODate(todayISO());
const planStart = today - CURRENT * SPRINT_DAYS - 5;
const sprintStart = (index: number) => planStart + index * SPRINT_DAYS;
const at = (day: number) => `${formatISODate(Math.min(day, today - 1))}T15:00:00.000Z`;

const programIncrements: ProgramIncrement[] = [0, 1].map((pi) => ({
  id: `pi-${pi + 1}`,
  name: `PI ${pi + 1}`,
  goal: pi === 0 ? 'Take the first customers live' : 'Handle ten times the orders',
  startDate: formatISODate(sprintStart(pi * 4)),
  sprints: [0, 1, 2, 3].map((n) => ({
    id: `sprint-${pi * 4 + n + 1}`,
    name: `Sprint ${pi * 4 + n + 1}`,
    durationDays: SPRINT_DAYS,
  })),
}));

const COLORS = ['#5b7cfa', '#0fa36b', '#f2994a', '#9061f9', '#f0578c', '#06b6d4'];
const members = [
  'Alex Rivera',
  'Priya Shah',
  'Jo Lindqvist',
  'Sam Okafor',
  'Mei Tanaka',
  'Luca Romano',
  'Noor Haddad',
  'Chris Novak',
  'Ines Duarte',
  'Tomasz Wolski',
].map((name, n) => ({
  id: `member-${n + 1}`,
  name,
  role: n % 4 === 3 ? 'QA' : 'Engineer',
  avatarColor: COLORS[n % COLORS.length],
  ptoSpans: [],
}));

const AREAS = [
  'Checkout',
  'Order history',
  'Inventory sync',
  'Customer accounts',
  'Notifications',
  'Search',
  'Reporting',
  'Payments',
  'Shipping',
  'Admin console',
  'Audit log',
  'Mobile app',
];
const WORK = [
  'Add pagination to the list',
  'Show an error when the service is down',
  'Validate the form before it is sent',
  'Cache the slow query',
  'Write the database migration',
  'Add an integration test',
  'Support keyboard navigation',
  'Export to CSV',
  'Retry when the connection drops',
  'Move the settings to their own page',
  'Record who made the change',
  'Remove the old endpoint',
];
const BUGS = [
  'Total is wrong after a refund',
  'Page is blank on a slow connection',
  'Date shows the wrong day in the evening',
  'Button can be pressed twice',
  'Filter is forgotten after going back',
  'Long names are cut off',
];
const TAGS = ['frontend', 'backend', 'security', 'tech-debt', 'customer-request', 'performance'];
const POINTS = [1, 2, 3, 5, 8];
const PRIORITIES = ['critical', 'high', 'high', 'medium', 'medium', 'medium', 'low', 'lowest'];

const items: RequirementItem[] = [];
const relationships: RequirementRelationship[] = [];
const relate = (typeId: string, fromItemId: string, toItemId: string) =>
  relationships.push({ id: `rel-${relationships.length + 1}`, typeId, fromItemId, toItemId });

AREAS.forEach((area, n) =>
  items.push({
    id: `EPIC-${n + 1}`,
    typeId: 'epic',
    title: area,
    body: `Everything about ${area.toLowerCase()} for this release.`,
    workPriorityId: pick(PRIORITIES),
  }),
);

/** Where a ticket stands, given its sprint: over, running, or ahead. */
function statusIn(sprint: number | null): string {
  if (sprint === null) return 'backlog';
  if (sprint < CURRENT) return chance(0.94) ? 'done' : pick(['in-progress', 'in-review']);
  if (sprint === CURRENT) return pick(['todo', 'in-progress', 'in-progress', 'in-review', 'done']);
  return 'todo';
}

function historyOf(sprint: number | null, status: string, points?: number): ItemHistoryEntry[] {
  const start = sprint === null ? today - 30 : sprintStart(sprint);
  const entries: Omit<ItemHistoryEntry, 'id'>[] = [
    { at: at(start - 20), field: 'created' },
    ...(points === undefined ? [] : [{ at: at(start - 10), field: 'points' as const, to: points }]),
  ];
  if (sprint !== null) {
    entries.push({ at: at(start - 2), field: 'sprint', to: `sprint-${sprint + 1}` });
    const path = ['backlog', 'todo', 'in-progress', 'in-review', 'done'];
    const steps = path.slice(1, path.indexOf(status) + 1);
    const days = [-2, 1, 4, 8];
    steps.forEach((to, n) =>
      entries.push({ at: at(start + days[n]), field: 'status', from: path[n], to }),
    );
  }
  return entries.map((entry, n) => ({ id: `h-${n + 1}`, ...entry }));
}

let previous: { id: string; sprint: number | null } | null = null;
const numbers = { ticket: 0, bug: 0 };
for (let n = 0; n < count; n++) {
  const typeId = chance(0.18) ? 'bug' : 'ticket';
  const id = `${typeId === 'bug' ? 'BUG' : 'TICKET'}-${++numbers[typeId]}`;
  const area = Math.floor(random() * AREAS.length);
  const sprint = chance(0.25) ? null : Math.floor(random() * SPRINTS);
  const status = statusIn(sprint);
  const points = sprint === null && chance(0.4) ? undefined : pick(POINTS);
  const what = pick(typeId === 'bug' ? BUGS : WORK);
  items.push({
    id,
    typeId,
    title: `${AREAS[area]}: ${what.charAt(0).toLowerCase()}${what.slice(1)} (${n + 1})`,
    body: chance(0.2)
      ? ''
      : `${what}, in ${AREAS[area].toLowerCase()}.\n\n- [${status === 'done' ? 'x' : ' '}] It works as described\n- [${status === 'done' ? 'x' : ' '}] There is a test for it`,
    status,
    points,
    ...(sprint === null ? {} : { sprintId: `sprint-${sprint + 1}` }),
    ...(chance(sprint === null ? 0.7 : 0.08) ? {} : { assigneeId: pick(members).id }),
    ...(chance(0.15) ? {} : { workPriorityId: pick(PRIORITIES) }),
    ...(chance(0.5) ? { tags: [pick(TAGS)] } : {}),
    history: historyOf(sprint, status, points),
  });
  if (chance(0.9)) relate('parent-of', `EPIC-${area + 1}`, id);
  // Only on something planned no later, so that few of them are in conflict.
  if (previous && chance(0.08) && (previous.sprint ?? SPRINTS) <= (sprint ?? SPRINTS)) {
    relate('blocks', previous.id, id);
  }
  previous = { id, sprint };
}

const document = toDiagramFile(
  `Sample: ${count} tickets`,
  [],
  [],
  [],
  {
    items,
    itemTypes: BUILT_IN_ITEM_TYPES,
    categories: [],
    relationshipTypes: BUILT_IN_RELATIONSHIP_TYPES,
    relationships,
    nextSequence: {
      epic: AREAS.length + 1,
      ticket: numbers.ticket + 1,
      bug: numbers.bug + 1,
    },
  },
  programIncrements,
  { members, settings: DEFAULT_TEAM_SETTINGS },
  [
    {
      id: 'release-1',
      type: 'release',
      name: 'First customers',
      version: '1.0',
      scheduledAt: formatISODate(sprintStart(CURRENT + 1) - 1),
      relatedItemIds: ['EPIC-1', 'EPIC-8'],
    },
  ],
);
writeFileSync(file, JSON.stringify(document));
const done = items.filter((item) => item.status === 'done').length;
console.log(`${file}\n${count} tickets (${done} done) under ${AREAS.length} epics.`);
