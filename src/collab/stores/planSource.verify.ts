/**
 * Run with: npx tsx --tsconfig tsconfig.app.json src/collab/stores/planSource.verify.ts
 */
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes';
import { BUILT_IN_ITEM_TYPES } from '../../domain/requirements/requirementsRegistry';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes';
import { createLocalMilestonesStore } from './milestonesStore';
import { documentPlanSource, planSnapshot, subscribeToPlan } from './planSource';
import { createLocalProgramIncrementsStore } from './programIncrementsStore';
import { createLocalRequirementsStore } from './requirementsStore';
import { createLocalTeamStore } from './teamStore';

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

const stores = {
  requirements: createLocalRequirementsStore({
    ...EMPTY_REQUIREMENTS_DOCUMENT,
    itemTypes: BUILT_IN_ITEM_TYPES,
  }),
  programIncrements: createLocalProgramIncrementsStore([]),
  milestones: createLocalMilestonesStore([]),
  team: createLocalTeamStore(EMPTY_TEAM_DOCUMENT),
};

const own = documentPlanSource(stores);
assert(
  own.origin.requirements === 'document' &&
    own.origin.schedule === 'document' &&
    own.origin.team === 'document',
  "a standalone document's plan is all its own",
);
const shared = documentPlanSource({ ...stores, teamOrigin: 'workspace' });
assert(
  shared.origin.team === 'workspace' && shared.origin.requirements === 'document',
  "in a workspace the team is the workspace's, the work still the document's",
);

let changes = 0;
const stop = subscribeToPlan(own, () => changes++);
const id = own.requirements.addItem('ticket');
own.programIncrements.addPI();
const afterTwo = changes;
assert(afterTwo >= 2, 'a change to any part of the plan is announced');
const now = planSnapshot(own);
assert(
  now.requirements.items.some((item) => item.id === id) &&
    now.programIncrements.length === 1 &&
    now.milestones.length === 0 &&
    now.team.members.length === 0,
  'its snapshot is the four parts as they stand',
);
stop();
own.requirements.addItem('ticket');
assert(changes === afterTwo, 'and no longer once unsubscribed');

if (failures > 0) console.error(`${failures} failure(s)`);
