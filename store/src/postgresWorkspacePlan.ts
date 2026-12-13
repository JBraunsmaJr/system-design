/**
 * A workspace's cadence in PostgreSQL. The same contract as the in-memory
 * store in workspacePlan.ts; scripts/verify-workspace-plan-contract.ts runs
 * one suite against both.
 *
 * Every write takes the workspace's plan sequence first
 * (`UPDATE workspaces SET plan_seq = plan_seq + 1`), which locks the
 * workspace's row until the transaction ends: two people writing to one
 * plan take turns, and what each reads back is the plan as their own write
 * left it.
 */
import pg from 'pg';
import {
  MAX_PLAN_INCREMENTS,
  MAX_PLAN_MILESTONES,
  PlanError,
  type Cadence,
  type PlanIncrement,
  type PlanMilestone,
  type PlanReservation,
  type PlanSprint,
  type WorkspacePlanStore,
} from './workspacePlan.ts';

interface IncrementRow {
  pi_id: string;
  name: string;
  start_date: string;
  goal: string | null;
  notes: string | null;
}

interface SprintRow {
  sprint_id: string;
  pi_id: string;
  name: string;
  duration_days: number;
  goal: string | null;
  notes: string | null;
}

interface ReservationRow {
  pi_id: string;
  reservation_id: string;
  name: string;
  unit: PlanReservation['unit'];
  value: number;
  sprint_id: string | null;
  category: string | null;
  note: string | null;
}

interface MilestoneRow {
  milestone_id: string;
  type: string;
  name: string;
  scheduled_at: string;
  version: string | null;
  description: string | null;
  color: string | null;
  icon: string | null;
  created_at: Date;
  updated_at: Date;
}

/** Leaves out what the database holds as NULL. */
function present<T extends object>(value: { [K in keyof T]: T[K] | null }): T {
  const result = {} as Record<string, unknown>;
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null) result[key] = entry;
  }
  return result as T;
}

const toSprint = (row: SprintRow): PlanSprint =>
  present<PlanSprint>({
    id: row.sprint_id,
    name: row.name,
    durationDays: row.duration_days,
    goal: row.goal,
    notes: row.notes,
  });

const toReservation = (row: ReservationRow): PlanReservation =>
  present<PlanReservation>({
    id: row.reservation_id,
    name: row.name,
    unit: row.unit,
    value: row.value,
    sprintId: row.sprint_id,
    category: row.category,
    note: row.note,
  });

const toMilestone = (row: MilestoneRow): PlanMilestone =>
  present<PlanMilestone>({
    id: row.milestone_id,
    type: row.type,
    name: row.name,
    scheduledAt: row.scheduled_at,
    version: row.version,
    description: row.description,
    color: row.color,
    icon: row.icon,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });

type Queryable = Pick<pg.PoolClient, 'query'>;

export interface PostgresWorkspacePlanStoreOptions {
  now?: () => Date;
}

export function createPostgresWorkspacePlanStore(
  pool: pg.Pool,
  options: PostgresWorkspacePlanStoreOptions = {},
): WorkspacePlanStore {
  const now = options.now ?? (() => new Date());

  async function currentSeq(db: Queryable, workspaceId: string): Promise<number> {
    const result = await db.query<{ plan_seq: string }>(
      'SELECT plan_seq FROM workspaces WHERE workspace_id = $1',
      [workspaceId],
    );
    if (result.rowCount === 0) throw new PlanError(`No workspace ${workspaceId}.`, 'not-found');
    return Number(result.rows[0].plan_seq);
  }

  async function read(db: Queryable, workspaceId: string, seq: number): Promise<Cadence> {
    const [increments, sprints, reservations, milestones] = [
      await db.query<IncrementRow>(
        `SELECT pi_id, name, start_date, goal, notes FROM plan_increments
          WHERE workspace_id = $1 ORDER BY position, pi_id`,
        [workspaceId],
      ),
      await db.query<SprintRow>(
        `SELECT sprint_id, pi_id, name, duration_days, goal, notes FROM plan_sprints
          WHERE workspace_id = $1 ORDER BY position, sprint_id`,
        [workspaceId],
      ),
      await db.query<ReservationRow>(
        `SELECT pi_id, reservation_id, name, unit, value, sprint_id, category, note
           FROM plan_reservations
          WHERE workspace_id = $1 ORDER BY position, reservation_id`,
        [workspaceId],
      ),
      await db.query<MilestoneRow>(
        `SELECT milestone_id, type, name, scheduled_at, version, description, color, icon,
                created_at, updated_at
           FROM plan_milestones
          WHERE workspace_id = $1 ORDER BY position, milestone_id`,
        [workspaceId],
      ),
    ];
    return {
      seq,
      increments: increments.rows.map((row) => ({
        ...present<Omit<PlanIncrement, 'sprints' | 'reservations'>>({
          id: row.pi_id,
          name: row.name,
          startDate: row.start_date,
          goal: row.goal,
          notes: row.notes,
        }),
        sprints: sprints.rows.filter((sprint) => sprint.pi_id === row.pi_id).map(toSprint),
        reservations: reservations.rows
          .filter((reservation) => reservation.pi_id === row.pi_id)
          .map(toReservation),
      })),
      milestones: milestones.rows.map(toMilestone),
    };
  }

  /**
   * Runs `work` in a transaction that holds the workspace's plan. `work`
   * says whether it changed anything; only then is the sequence raised.
   * Returns the cadence as the transaction left it.
   */
  async function writing(
    workspaceId: string,
    work: (db: Queryable, nextSeq: number) => Promise<boolean>,
  ): Promise<{ changed: boolean; cadence: Cadence }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query<{ plan_seq: string }>(
        'SELECT plan_seq FROM workspaces WHERE workspace_id = $1 FOR UPDATE',
        [workspaceId],
      );
      if (locked.rowCount === 0) throw new PlanError(`No workspace ${workspaceId}.`, 'not-found');
      const before = Number(locked.rows[0].plan_seq);
      const changed = await work(client, before + 1);
      if (changed) {
        await client.query('UPDATE workspaces SET plan_seq = $2 WHERE workspace_id = $1', [
          workspaceId,
          before + 1,
        ]);
      }
      const cadence = await read(client, workspaceId, changed ? before + 1 : before);
      await client.query('COMMIT');
      return { changed, cadence };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** The increment's own row is expected to be there already. */
  async function writeParts(db: Queryable, workspaceId: string, increment: PlanIncrement) {
    await db.query('DELETE FROM plan_sprints WHERE workspace_id = $1 AND pi_id = $2', [
      workspaceId,
      increment.id,
    ]);
    await db.query('DELETE FROM plan_reservations WHERE workspace_id = $1 AND pi_id = $2', [
      workspaceId,
      increment.id,
    ]);
    // After this increment's own sprints are gone, one of its ids that is
    // still there belongs to another increment.
    if (increment.sprints.length > 0) {
      const taken = await db.query<{ sprint_id: string }>(
        `SELECT sprint_id FROM plan_sprints
          WHERE workspace_id = $1 AND sprint_id = ANY($2::text[]) LIMIT 1`,
        [workspaceId, increment.sprints.map((sprint) => sprint.id)],
      );
      if ((taken.rowCount ?? 0) > 0) {
        throw new PlanError(
          `The sprint ${taken.rows[0].sprint_id} already belongs to another program increment.`,
          'conflict',
        );
      }
    }
    for (const [position, sprint] of increment.sprints.entries()) {
      await db.query(
        `INSERT INTO plan_sprints
           (workspace_id, sprint_id, pi_id, name, duration_days, goal, notes, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          workspaceId,
          sprint.id,
          increment.id,
          sprint.name,
          sprint.durationDays,
          sprint.goal ?? null,
          sprint.notes ?? null,
          position,
        ],
      );
    }
    for (const [position, reservation] of increment.reservations.entries()) {
      await db.query(
        `INSERT INTO plan_reservations
           (workspace_id, pi_id, reservation_id, name, unit, value, sprint_id, category, note,
            position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          workspaceId,
          increment.id,
          reservation.id,
          reservation.name,
          reservation.unit,
          reservation.value,
          reservation.sprintId ?? null,
          reservation.category ?? null,
          reservation.note ?? null,
          position,
        ],
      );
    }
  }

  async function insertIncrement(
    db: Queryable,
    workspaceId: string,
    increment: PlanIncrement,
    position: number,
  ) {
    await db.query(
      `INSERT INTO plan_increments (workspace_id, pi_id, name, start_date, goal, notes, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        workspaceId,
        increment.id,
        increment.name,
        increment.startDate,
        increment.goal ?? null,
        increment.notes ?? null,
        position,
      ],
    );
    await writeParts(db, workspaceId, increment);
  }

  async function insertMilestone(
    db: Queryable,
    workspaceId: string,
    milestone: Omit<PlanMilestone, 'createdAt' | 'updatedAt'>,
    at: Date,
    position: number,
  ) {
    await db.query(
      `INSERT INTO plan_milestones
         (workspace_id, milestone_id, type, name, scheduled_at, version, description, color,
          icon, created_at, updated_at, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11)`,
      [
        workspaceId,
        milestone.id,
        milestone.type,
        milestone.name,
        milestone.scheduledAt,
        milestone.version ?? null,
        milestone.description ?? null,
        milestone.color ?? null,
        milestone.icon ?? null,
        at,
        position,
      ],
    );
  }

  const count = async (db: Queryable, table: string, workspaceId: string) =>
    Number(
      (
        await db.query<{ count: string }>(
          `SELECT count(*) AS count FROM ${table} WHERE workspace_id = $1`,
          [workspaceId],
        )
      ).rows[0].count,
    );

  return {
    async cadence(workspaceId) {
      // One snapshot for the sequence and the rows, so the two agree.
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const cadence = await read(client, workspaceId, await currentSeq(client, workspaceId));
        await client.query('COMMIT');
        return cadence;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    seq: (workspaceId) => currentSeq(pool, workspaceId),

    async putIncrement(workspaceId, increment) {
      const { cadence } = await writing(workspaceId, async (db, nextSeq) => {
        const updated = await db.query(
          `UPDATE plan_increments SET name = $3, start_date = $4, goal = $5, notes = $6
            WHERE workspace_id = $1 AND pi_id = $2`,
          [
            workspaceId,
            increment.id,
            increment.name,
            increment.startDate,
            increment.goal ?? null,
            increment.notes ?? null,
          ],
        );
        if ((updated.rowCount ?? 0) > 0) {
          await writeParts(db, workspaceId, increment);
          return true;
        }
        if ((await count(db, 'plan_increments', workspaceId)) >= MAX_PLAN_INCREMENTS) {
          throw new PlanError(
            `A workspace can hold at most ${MAX_PLAN_INCREMENTS} program increments.`,
            'invalid',
          );
        }
        await insertIncrement(db, workspaceId, increment, nextSeq);
        return true;
      });
      return cadence;
    },

    async deleteIncrement(workspaceId, incrementId) {
      const { cadence } = await writing(workspaceId, async (db) => {
        const removed = await db.query(
          'DELETE FROM plan_increments WHERE workspace_id = $1 AND pi_id = $2',
          [workspaceId, incrementId],
        );
        return (removed.rowCount ?? 0) > 0;
      });
      return cadence;
    },

    async putMilestone(workspaceId, milestone) {
      const at = now();
      const { cadence } = await writing(workspaceId, async (db, nextSeq) => {
        const updated = await db.query(
          `UPDATE plan_milestones
              SET type = $3, name = $4, scheduled_at = $5, version = $6, description = $7,
                  color = $8, icon = $9, updated_at = $10
            WHERE workspace_id = $1 AND milestone_id = $2`,
          [
            workspaceId,
            milestone.id,
            milestone.type,
            milestone.name,
            milestone.scheduledAt,
            milestone.version ?? null,
            milestone.description ?? null,
            milestone.color ?? null,
            milestone.icon ?? null,
            at,
          ],
        );
        if ((updated.rowCount ?? 0) > 0) return true;
        if ((await count(db, 'plan_milestones', workspaceId)) >= MAX_PLAN_MILESTONES) {
          throw new PlanError(
            `A workspace can hold at most ${MAX_PLAN_MILESTONES} milestones.`,
            'invalid',
          );
        }
        await insertMilestone(db, workspaceId, milestone, at, nextSeq);
        return true;
      });
      return cadence;
    },

    async deleteMilestone(workspaceId, milestoneId) {
      const { cadence } = await writing(workspaceId, async (db) => {
        const removed = await db.query(
          'DELETE FROM plan_milestones WHERE workspace_id = $1 AND milestone_id = $2',
          [workspaceId, milestoneId],
        );
        return (removed.rowCount ?? 0) > 0;
      });
      return cadence;
    },

    async seed(workspaceId, seed) {
      const at = now();
      const { changed, cadence } = await writing(workspaceId, async (db, nextSeq) => {
        const holds =
          (await count(db, 'plan_increments', workspaceId)) +
          (await count(db, 'plan_milestones', workspaceId));
        if (holds > 0) return false;
        // Listed in the order given. A row written later takes its position
        // from a later sequence, so the seeded rows take the whole numbers
        // just below this one and everything after them sorts after them.
        const total = seed.increments.length + seed.milestones.length;
        let position = nextSeq - total;
        for (const increment of seed.increments) {
          await insertIncrement(db, workspaceId, increment, position++);
        }
        for (const milestone of seed.milestones) {
          await insertMilestone(db, workspaceId, milestone, at, position++);
        }
        return true;
      });
      return { seeded: changed, cadence };
    },
  };
}
