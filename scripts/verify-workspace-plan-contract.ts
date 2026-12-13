/**
 * The workspace plan store's contract, against both implementations.
 *
 * store/src/workspacePlan.ts (in memory) and
 * store/src/postgresWorkspacePlan.ts must behave the same, because tests and
 * demonstrations run on the first and deployments on the second. One suite
 * runs against each: memory always, PostgreSQL when DATABASE_URL is set.
 *
 * It covers what is stored and in what order, what a refused write leaves
 * behind, when the plan sequence rises, and that a cadence is seeded once.
 * Who may call what is in verify-store-v2.ts.
 *
 * Run with: npx tsx scripts/verify-workspace-plan-contract.ts
 */
import {
  MAX_PLAN_INCREMENTS,
  PlanError,
  createMemoryWorkspacePlanStore,
  normalizeIncrement,
  normalizeMilestone,
  normalizeSeed,
  type PlanIncrement,
  type WorkspacePlanStore,
} from '../store/src/workspacePlan.ts';
import { createPostgresWorkspacePlanStore } from '../store/src/postgresWorkspacePlan.ts';
import { createPostgresStore } from '../store/src/postgresStore.ts';
import { createPostgresUserDirectory } from '../store/src/postgresUserDirectory.ts';
import { createPostgresWorkspaceStore } from '../store/src/postgresWorkspaces.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const DATABASE_URL = process.env.DATABASE_URL ?? '';

/** The PlanError reason `fn` failed with, or 'no-error' / 'other'. */
async function reasonOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
    return 'no-error';
  } catch (error) {
    return error instanceof PlanError ? error.reason : `other (${String(error)})`;
  }
}

const increment = (id: string, sprints: string[], extra: Partial<PlanIncrement> = {}) =>
  normalizeIncrement({
    id,
    name: `Increment ${id}`,
    startDate: '2027-01-04',
    sprints: sprints.map((sprintId) => ({ id: sprintId, name: sprintId, durationDays: 14 })),
    ...extra,
  });

console.log('=== What is stored, from what was sent ===');
{
  const normalized = normalizeIncrement({
    id: 'pi-1',
    name: '  PI 1  ',
    startDate: '2027-01-04',
    goal: '   ',
    notes: 'Keep',
    sprints: [{ id: 's-1', name: ' Sprint 1 ', durationDays: 14, goal: '' }],
    reservations: [{ id: 'r-1', name: 'Bugs', unit: 'points', value: 3, sprintId: '' }],
    somethingElse: true,
  });
  check(
    normalized.name === 'PI 1' && normalized.sprints[0].name === 'Sprint 1',
    'names are trimmed',
  );
  check(
    !('goal' in normalized) && normalized.notes === 'Keep' && !('goal' in normalized.sprints[0]),
    'text that is empty is left out; text that is not is kept as written',
  );
  check(
    !('sprintId' in normalized.reservations[0]),
    "a reservation's empty sprint means every sprint, and is left out",
  );
  check(!('somethingElse' in normalized), 'a field the store does not know is not kept');
  check(
    normalizeIncrement({ id: 'pi-1', name: 'x', startDate: '2027-01-04' }).sprints.length === 0,
    'an increment may be sent with no sprints',
  );

  const bad: [string, unknown][] = [
    ['is not an object', 'pi-1'],
    ['has no id', { name: 'x', startDate: '2027-01-04' }],
    ['has an id with a space in it', { id: 'pi 1', name: 'x', startDate: '2027-01-04' }],
    ['has no name', { id: 'pi-1', name: '   ', startDate: '2027-01-04' }],
    [
      'has a name of 201 characters',
      { id: 'pi-1', name: 'x'.repeat(201), startDate: '2027-01-04' },
    ],
    [
      'starts on a date that is not written YYYY-MM-DD',
      { id: 'pi-1', name: 'x', startDate: '4 Jan' },
    ],
    ['starts on February 30', { id: 'pi-1', name: 'x', startDate: '2027-02-30' }],
    [
      'has a sprint of half a day',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        sprints: [{ id: 's', name: 's', durationDays: 0.5 }],
      },
    ],
    [
      'has a sprint of 367 days',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        sprints: [{ id: 's', name: 's', durationDays: 367 }],
      },
    ],
    [
      'lists a sprint twice',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        sprints: [
          { id: 's', name: 'a', durationDays: 1 },
          { id: 's', name: 'b', durationDays: 1 },
        ],
      },
    ],
    [
      'has a reservation in a unit that is not one',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        reservations: [{ id: 'r', name: 'r', unit: 'hours', value: 1 }],
      },
    ],
    [
      'has a reservation of less than nothing',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        reservations: [{ id: 'r', name: 'r', unit: 'points', value: -1 }],
      },
    ],
    [
      'has a reservation for a sprint it does not list',
      {
        id: 'pi-1',
        name: 'x',
        startDate: '2027-01-04',
        reservations: [{ id: 'r', name: 'r', unit: 'points', value: 1, sprintId: 'elsewhere' }],
      },
    ],
  ];
  for (const [what, input] of bad) {
    check(
      (await reasonOf(() => normalizeIncrement(input))) === 'invalid',
      `an increment that ${what} is refused`,
    );
  }

  const milestone = normalizeMilestone({ id: 'm-1', name: ' Release ', scheduledAt: '2027-02-01' });
  check(
    milestone.name === 'Release' && milestone.type === 'release',
    "a milestone's name is trimmed, and its type is release unless it says otherwise",
  );
  check(
    (await reasonOf(() => normalizeMilestone({ id: 'm-1', name: 'x', scheduledAt: 'soon' }))) ===
      'invalid' &&
      (await reasonOf(() => normalizeMilestone({ id: 'm-1', scheduledAt: '2027-02-01' }))) ===
        'invalid',
    'a milestone with no real date, or no name, is refused',
  );
  check(
    (await reasonOf(() =>
      normalizeSeed({ increments: [increment('a', ['s-1']), increment('b', ['s-1'])] }),
    )) === 'invalid' &&
      (await reasonOf(() =>
        normalizeSeed({ increments: [increment('a', []), increment('a', [])] }),
      )) === 'invalid',
    'a seed in which two increments share a sprint, or an id, is refused',
  );
}

async function run(
  label: string,
  store: WorkspacePlanStore,
  workspaceIds: { one: string; two: string; full: string; raced: string; missing: string },
) {
  console.log(`\n=== ${label} ===`);
  const { one, two, full, raced, missing } = workspaceIds;

  const empty = await store.cadence(one);
  check(
    empty.seq === 0 && empty.increments.length === 0 && empty.milestones.length === 0,
    'a workspace that was never written to has an empty cadence, at sequence 0',
  );
  check((await store.seq(one)) === 0, 'and its sequence alone says the same');
  check(
    (await reasonOf(() => store.cadence(missing))) === 'not-found' &&
      (await reasonOf(() => store.putIncrement(missing, increment('pi-1', [])))) === 'not-found',
    'a workspace that does not exist has no cadence to read or write',
  );

  const first = await store.putIncrement(one, increment('pi-b', ['s-1', 's-2'], { goal: 'Ship' }));
  check(
    first.seq === 1 &&
      first.increments.length === 1 &&
      first.increments[0].goal === 'Ship' &&
      first.increments[0].sprints.map((s) => s.id).join() === 's-1,s-2',
    'an increment is written with its sprints, in the order given, and the sequence rises',
  );
  const second = await store.putIncrement(one, increment('pi-a', ['s-3']));
  check(
    second.seq === 2 && second.increments.map((i) => i.id).join() === 'pi-b,pi-a',
    'increments are listed in the order they were first written, not by id',
  );
  const replaced = await store.putIncrement(
    one,
    normalizeIncrement({
      id: 'pi-b',
      name: 'Replanned',
      startDate: '2027-01-11',
      sprints: [
        { id: 's-2', name: 'Second, now first', durationDays: 7 },
        { id: 's-4', name: 'New', durationDays: 7, notes: 'n' },
      ],
      reservations: [{ id: 'r-1', name: 'Bugs', unit: 'percentage', value: 20, sprintId: 's-4' }],
    }),
  );
  const replanned = replaced.increments[0];
  check(
    replaced.increments.map((i) => i.id).join() === 'pi-b,pi-a' &&
      replanned.name === 'Replanned' &&
      replanned.startDate === '2027-01-11' &&
      !('goal' in replanned) &&
      replanned.sprints.map((s) => s.id).join() === 's-2,s-4' &&
      replanned.sprints[1].notes === 'n' &&
      replanned.reservations.length === 1 &&
      replanned.reservations[0].sprintId === 's-4',
    'writing an increment again replaces it whole and keeps its place',
  );
  check(
    (await store.putIncrement(one, increment('pi-a', ['s-3', 's-1']))).increments[1].sprints
      .length === 2,
    'a sprint id an increment let go of is free for another to take',
  );

  check(
    (await reasonOf(() => store.putIncrement(one, increment('pi-a', ['s-3', 's-2'])))) ===
      'conflict' &&
      (await reasonOf(() => store.putIncrement(one, increment('pi-new', ['s-4'])))) === 'conflict',
    'a sprint that belongs to another increment is refused, for an old increment and a new one',
  );
  const afterRefusal = await store.cadence(one);
  check(
    afterRefusal.seq === 4 &&
      afterRefusal.increments.length === 2 &&
      afterRefusal.increments[1].sprints.map((s) => s.id).join() === 's-3,s-1',
    'and a refused write leaves the cadence, and its sequence, as they were',
  );

  const withMilestone = await store.putMilestone(
    one,
    normalizeMilestone({ id: 'm-b', name: 'Release', scheduledAt: '2027-02-01', version: '1.0' }),
  );
  const written = withMilestone.milestones[0];
  check(
    withMilestone.seq === 5 &&
      written.version === '1.0' &&
      written.createdAt === written.updatedAt &&
      !Number.isNaN(Date.parse(written.createdAt)),
    'a milestone is written, with when',
  );
  await store.putMilestone(
    one,
    normalizeMilestone({ id: 'm-a', name: 'Freeze', scheduledAt: '2027-01-25' }),
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  const renamed = await store.putMilestone(
    one,
    normalizeMilestone({ id: 'm-b', name: 'Release 1', scheduledAt: '2027-02-02' }),
  );
  check(
    renamed.milestones.map((m) => m.id).join() === 'm-b,m-a' &&
      renamed.milestones[0].name === 'Release 1' &&
      !('version' in renamed.milestones[0]) &&
      renamed.milestones[0].createdAt === written.createdAt &&
      renamed.milestones[0].updatedAt > written.updatedAt,
    'writing it again replaces it whole, and keeps its place and when it was first written',
  );

  const seqBefore = renamed.seq;
  const removed = await store.deleteMilestone(one, 'm-a');
  check(
    removed.seq === seqBefore + 1 && removed.milestones.map((m) => m.id).join() === 'm-b',
    'a milestone is removed',
  );
  const removedAgain = await store.deleteMilestone(one, 'm-a');
  check(removedAgain.seq === seqBefore + 1, 'removing one that is not there changes nothing');
  const without = await store.deleteIncrement(one, 'pi-b');
  check(
    without.seq === seqBefore + 2 && without.increments.map((i) => i.id).join() === 'pi-a',
    'an increment is removed',
  );
  check(
    (await store.deleteIncrement(one, 'pi-b')).seq === seqBefore + 2,
    'removing one that is not there changes nothing',
  );
  check(
    (await store.putIncrement(one, increment('pi-c', ['s-2', 's-4']))).increments.length === 2,
    'and the sprints of a removed increment are free to take',
  );

  const other = await store.cadence(two);
  check(other.seq === 0 && other.increments.length === 0, "another workspace's cadence is its own");
  check(
    (await store.putIncrement(two, increment('pi-a', ['s-1']))).increments.length === 1,
    'and may use the same ids',
  );

  // Seeding.
  const refusedSeed = await store.seed(two, normalizeSeed({ increments: [increment('pi-z', [])] }));
  check(
    !refusedSeed.seeded &&
      refusedSeed.cadence.seq === 1 &&
      refusedSeed.cadence.increments[0].id === 'pi-a',
    'a workspace that has a cadence is not seeded, and says what it has',
  );
  const seedOf = (tag: string) =>
    normalizeSeed({
      increments: [
        increment(`pi-${tag}-2`, [`s-${tag}-2`]),
        increment(`pi-${tag}-1`, [`s-${tag}-1`]),
      ],
      milestones: [
        { id: `m-${tag}-2`, name: 'Second', scheduledAt: '2027-03-01' },
        { id: `m-${tag}-1`, name: 'First', scheduledAt: '2027-02-01' },
      ],
    });
  const outcomes = await Promise.all(
    ['a', 'b', 'c', 'd'].map((tag) => store.seed(raced, seedOf(tag))),
  );
  const winners = outcomes.filter((outcome) => outcome.seeded);
  const settled = await store.cadence(raced);
  const winner = settled.increments[0]?.id.split('-')[1];
  check(winners.length === 1, 'of four people seeding at once, exactly one does');
  check(
    settled.seq === 1 &&
      settled.increments.map((i) => i.id).join() === `pi-${winner}-2,pi-${winner}-1` &&
      settled.milestones.map((m) => m.id).join() === `m-${winner}-2,m-${winner}-1`,
    "and the cadence is that one's, whole, in the order it gave",
  );
  const later = await store.putIncrement(raced, increment('pi-later', ['s-later']));
  check(
    later.increments[later.increments.length - 1].id === 'pi-later',
    'what is written after a seed is listed after it',
  );

  // The limit.
  for (let index = 0; index < MAX_PLAN_INCREMENTS; index++) {
    await store.putIncrement(full, increment(`pi-${index}`, []));
  }
  check(
    (await reasonOf(() => store.putIncrement(full, increment('pi-one-too-many', [])))) ===
      'invalid',
    `a workspace holds at most ${MAX_PLAN_INCREMENTS} increments`,
  );
  check(
    (await store.putIncrement(full, increment('pi-0', ['s-0']))).increments[0].sprints.length === 1,
    'one it already has can still be rewritten',
  );
}

await run(
  'memory',
  createMemoryWorkspacePlanStore({ workspaceExists: (id) => id !== 'ws-missing' }),
  {
    one: 'ws-one',
    two: 'ws-two',
    full: 'ws-full',
    raced: 'ws-raced',
    missing: 'ws-missing',
  },
);

if (DATABASE_URL) {
  const store = createPostgresStore({ connectionString: DATABASE_URL });
  await store.migrate();
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const cleanUp = async () => {
    // The plan's rows go with their workspace.
    await pool.query(`DELETE FROM workspaces WHERE name LIKE 'WPC %'`);
    await pool.query('DELETE FROM users WHERE issuer = $1', ['https://plan-contract.test']);
  };
  await cleanUp();
  try {
    const directory = createPostgresUserDirectory(pool);
    const owner = await directory.upsertUser({
      issuer: 'https://plan-contract.test',
      subject: 'owner',
      displayName: 'Owner',
    });
    const workspaces = createPostgresWorkspaceStore(pool);
    const make = async (name: string) =>
      (await workspaces.createWorkspace({ name: `WPC ${name}`, createdBy: owner.userId }))
        .workspaceId;
    await run('PostgreSQL', createPostgresWorkspacePlanStore(pool), {
      one: await make('one'),
      two: await make('two'),
      full: await make('full'),
      raced: await make('raced'),
      missing: 'ws_no-such-workspace',
    });
  } finally {
    await cleanUp();
    await pool.end();
    await store.close();
  }
} else {
  console.log('\n(DATABASE_URL is not set: PostgreSQL is not covered by this run)');
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll workspace plan contract checks passed.');
