/**
 * A workspace's cadence: its program increments, their sprints and capacity
 * reservations, and its milestones (docs/workspace-plan.md).
 *
 * A cadence used to be part of each document, so two documents in one
 * workspace could disagree about when a sprint ends. It is now held once,
 * by the workspace, and every document there plans against the same one.
 *
 * Unlike the workspace's team, which is a CRDT log the store never parses,
 * the cadence is rows the store understands: the workspace's official work
 * items refer to its sprints and milestones, and the store has to be able
 * to say which exist.
 *
 * A program increment is written whole, with its sprints and reservations:
 * the last write to an increment wins. A milestone is written whole too.
 * Every change raises the workspace's plan sequence (`seq`), which is what
 * a reader compares to know whether it is behind.
 *
 * This module stores the cadence and keeps it consistent. It does not check
 * who is asking; the route handlers do that before they call anything here.
 *
 * The in-memory store below and the PostgreSQL one in
 * postgresWorkspacePlan.ts have the same contract;
 * scripts/verify-workspace-plan-contract.ts runs one suite against both.
 */

export interface PlanSprint {
  id: string;
  name: string;
  /** Inclusive of its first and last day. A sprint's dates are not stored:
   * they follow from the increment's start and the sprints before it. */
  durationDays: number;
  goal?: string;
  notes?: string;
}

export interface PlanReservation {
  id: string;
  name: string;
  unit: 'percentage' | 'points';
  value: number;
  /** The one sprint it applies to. Absent: every sprint of the increment. */
  sprintId?: string;
  category?: string;
  note?: string;
}

export interface PlanIncrement {
  id: string;
  name: string;
  /** YYYY-MM-DD. */
  startDate: string;
  goal?: string;
  notes?: string;
  /** In order. */
  sprints: PlanSprint[];
  reservations: PlanReservation[];
}

export interface PlanMilestone {
  id: string;
  type: string;
  name: string;
  /** YYYY-MM-DD. */
  scheduledAt: string;
  version?: string;
  description?: string;
  color?: string;
  icon?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Cadence {
  /** The workspace's plan sequence when this was read. 0: never written. */
  seq: number;
  /** In the order they were first written. */
  increments: PlanIncrement[];
  /** In the order they were first written. */
  milestones: PlanMilestone[];
}

/** `conflict` is a sprint id that another increment already has. */
export type PlanErrorReason = 'not-found' | 'invalid' | 'conflict';

export class PlanError extends Error {
  reason: PlanErrorReason;
  constructor(message: string, reason: PlanErrorReason) {
    super(message);
    this.name = 'PlanError';
    this.reason = reason;
  }
}

export const MAX_PLAN_INCREMENTS = 200;
export const MAX_PLAN_SPRINTS_PER_INCREMENT = 100;
export const MAX_PLAN_RESERVATIONS_PER_INCREMENT = 100;
export const MAX_PLAN_MILESTONES = 1000;
export const MAX_PLAN_NAME_LENGTH = 200;
export const MAX_PLAN_TEXT_LENGTH = 20_000;
export const MAX_SPRINT_DURATION_DAYS = 366;

const ID = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,127}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const invalid = (message: string): never => {
  throw new PlanError(message, 'invalid');
};

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(`${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function planId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value)) {
    invalid(
      `${what} needs an id of letters, digits, and _ : . - (at most 128, starting with a letter or digit).`,
    );
  }
  return value as string;
}

function name(value: unknown, what: string): string {
  if (typeof value !== 'string') invalid(`${what} needs a name.`);
  const trimmed = (value as string).trim();
  if (trimmed === '') invalid(`${what} needs a name.`);
  if (trimmed.length > MAX_PLAN_NAME_LENGTH) {
    invalid(`${what}'s name can be at most ${MAX_PLAN_NAME_LENGTH} characters.`);
  }
  return trimmed;
}

/** A real calendar date, written YYYY-MM-DD. */
function isoDate(value: unknown, what: string): string {
  if (typeof value === 'string' && ISO_DATE.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d) {
      return value;
    }
  }
  return invalid(`${what} must be a date written YYYY-MM-DD.`);
}

/** Optional text: absent, or empty, is left out. */
function text(value: unknown, what: string, max = MAX_PLAN_TEXT_LENGTH): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalid(`${what} must be text.`);
  const string = value as string;
  if (string.length > max) invalid(`${what} can be at most ${max} characters.`);
  return string.trim() === '' ? undefined : string;
}

function list(value: unknown, what: string, max: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) invalid(`${what} must be a list.`);
  const items = value as unknown[];
  if (items.length > max) invalid(`${what} can hold at most ${max}.`);
  return items;
}

/** Leaves out the keys whose value is undefined, so what is stored and what
 * is sent back never carries one. */
function compact<T extends object>(value: T): T {
  const result = {} as Record<string, unknown>;
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) result[key] = entry;
  }
  return result as T;
}

/**
 * A program increment as stored, from what a caller sent. Throws a
 * PlanError('invalid') saying what is wrong with it.
 */
export function normalizeIncrement(input: unknown): PlanIncrement {
  const raw = record(input, 'A program increment');
  const sprintIds = new Set<string>();
  const sprints = list(raw.sprints, 'Its sprints', MAX_PLAN_SPRINTS_PER_INCREMENT).map((entry) => {
    const sprint = record(entry, 'A sprint');
    const id = planId(sprint.id, 'A sprint');
    if (sprintIds.has(id)) invalid(`Two sprints have the id ${id}.`);
    sprintIds.add(id);
    const days = sprint.durationDays;
    if (
      typeof days !== 'number' ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > MAX_SPRINT_DURATION_DAYS
    ) {
      invalid(`A sprint lasts a whole number of days, from 1 to ${MAX_SPRINT_DURATION_DAYS}.`);
    }
    return compact<PlanSprint>({
      id,
      name: name(sprint.name, 'A sprint'),
      durationDays: days as number,
      goal: text(sprint.goal, "A sprint's goal"),
      notes: text(sprint.notes, "A sprint's notes"),
    });
  });
  const reservationIds = new Set<string>();
  const reservations = list(
    raw.reservations,
    'Its reservations',
    MAX_PLAN_RESERVATIONS_PER_INCREMENT,
  ).map((entry) => {
    const reservation = record(entry, 'A reservation');
    const id = planId(reservation.id, 'A reservation');
    if (reservationIds.has(id)) invalid(`Two reservations have the id ${id}.`);
    reservationIds.add(id);
    if (reservation.unit !== 'percentage' && reservation.unit !== 'points') {
      invalid("A reservation's unit is percentage or points.");
    }
    const value = reservation.value;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      invalid("A reservation's value is a number, zero or more.");
    }
    // '' is how the editor writes "every sprint".
    const sprintId =
      reservation.sprintId === undefined || reservation.sprintId === null
        ? undefined
        : typeof reservation.sprintId === 'string' && reservation.sprintId.trim() === ''
          ? undefined
          : planId(reservation.sprintId, "A reservation's sprint");
    if (sprintId !== undefined && !sprintIds.has(sprintId)) {
      invalid(`A reservation names the sprint ${sprintId}, which this increment does not have.`);
    }
    return compact<PlanReservation>({
      id,
      name: name(reservation.name, 'A reservation'),
      unit: reservation.unit as PlanReservation['unit'],
      value: value as number,
      sprintId,
      category: text(reservation.category, "A reservation's category", MAX_PLAN_NAME_LENGTH),
      note: text(reservation.note, "A reservation's note"),
    });
  });
  return compact<PlanIncrement>({
    id: planId(raw.id, 'A program increment'),
    name: name(raw.name, 'A program increment'),
    startDate: isoDate(raw.startDate, "A program increment's start"),
    goal: text(raw.goal, "A program increment's goal"),
    notes: text(raw.notes, "A program increment's notes"),
    sprints,
    reservations,
  });
}

/** What a caller sends for a milestone: everything but when it was written. */
export type PlanMilestoneInput = Omit<PlanMilestone, 'createdAt' | 'updatedAt'>;

/** A milestone as stored, from what a caller sent. */
export function normalizeMilestone(input: unknown): PlanMilestoneInput {
  const raw = record(input, 'A milestone');
  const type = raw.type === undefined || raw.type === null ? 'release' : raw.type;
  if (typeof type !== 'string' || type.trim() === '' || type.length > MAX_PLAN_NAME_LENGTH) {
    invalid(`A milestone's type is a word, at most ${MAX_PLAN_NAME_LENGTH} characters.`);
  }
  return compact<PlanMilestoneInput>({
    id: planId(raw.id, 'A milestone'),
    type: (type as string).trim(),
    name: name(raw.name, 'A milestone'),
    scheduledAt: isoDate(raw.scheduledAt, "A milestone's date"),
    version: text(raw.version, "A milestone's version", MAX_PLAN_NAME_LENGTH),
    description: text(raw.description, "A milestone's description"),
    color: text(raw.color, "A milestone's color", MAX_PLAN_NAME_LENGTH),
    icon: text(raw.icon, "A milestone's icon", MAX_PLAN_NAME_LENGTH),
  });
}

/** What a cadence is started from: a document's own, the first time one is
 * adopted into a workspace that has none. */
export interface CadenceSeed {
  increments: PlanIncrement[];
  milestones: PlanMilestoneInput[];
}

/** A seed as stored. No sprint may appear in two increments. */
export function normalizeSeed(input: unknown): CadenceSeed {
  const raw = record(input, 'A cadence');
  const increments = list(raw.increments, 'Its program increments', MAX_PLAN_INCREMENTS).map(
    normalizeIncrement,
  );
  const milestones = list(raw.milestones, 'Its milestones', MAX_PLAN_MILESTONES).map(
    normalizeMilestone,
  );
  const incrementIds = new Set<string>();
  const sprintIds = new Set<string>();
  for (const increment of increments) {
    if (incrementIds.has(increment.id)) {
      invalid(`Two program increments have the id ${increment.id}.`);
    }
    incrementIds.add(increment.id);
    for (const sprint of increment.sprints) {
      if (sprintIds.has(sprint.id)) invalid(`Two sprints have the id ${sprint.id}.`);
      sprintIds.add(sprint.id);
    }
  }
  const milestoneIds = new Set<string>();
  for (const milestone of milestones) {
    if (milestoneIds.has(milestone.id)) invalid(`Two milestones have the id ${milestone.id}.`);
    milestoneIds.add(milestone.id);
  }
  return { increments, milestones };
}

export interface WorkspacePlanStore {
  /** The workspace's cadence. One that was never written is empty, at 0. */
  cadence(workspaceId: string): Promise<Cadence>;
  /** The workspace's plan sequence alone. */
  seq(workspaceId: string): Promise<number>;

  /**
   * Writes a program increment whole: makes it, or replaces the one with
   * its id, sprints and reservations included. A sprint it no longer lists
   * is gone. `conflict` when one of its sprints belongs to another
   * increment; `invalid` when the workspace would hold too many.
   */
  putIncrement(workspaceId: string, increment: PlanIncrement): Promise<Cadence>;
  /** Removes one, with its sprints and reservations. Removing one that is
   * not there changes nothing, the sequence included. */
  deleteIncrement(workspaceId: string, incrementId: string): Promise<Cadence>;

  /** Makes a milestone, or replaces the one with its id. When it was first
   * written is kept. */
  putMilestone(workspaceId: string, milestone: PlanMilestoneInput): Promise<Cadence>;
  deleteMilestone(workspaceId: string, milestoneId: string): Promise<Cadence>;

  /**
   * Starts the cadence from a document's own - only if the workspace has
   * none: no increment and no milestone. Decided and written together, so
   * that of two people adopting at once exactly one seeds it. `seeded` says
   * whether this call did; either way the cadence as it now stands is
   * returned.
   */
  seed(workspaceId: string, seed: CadenceSeed): Promise<{ seeded: boolean; cadence: Cadence }>;
}

export interface MemoryWorkspacePlanStoreOptions {
  now?: () => Date;
  /**
   * Whether an id names a real workspace. PostgreSQL enforces this with a
   * foreign key; in memory it is this function. Defaults to accepting any.
   */
  workspaceExists?: (workspaceId: string) => boolean | Promise<boolean>;
}

interface MemoryPlan {
  seq: number;
  increments: Map<string, PlanIncrement>;
  milestones: Map<string, PlanMilestone>;
}

const copyIncrement = (increment: PlanIncrement): PlanIncrement => ({
  ...increment,
  sprints: increment.sprints.map((sprint) => ({ ...sprint })),
  reservations: increment.reservations.map((reservation) => ({ ...reservation })),
});

/** For tests and for a store run without PostgreSQL. */
export function createMemoryWorkspacePlanStore(
  options: MemoryWorkspacePlanStoreOptions = {},
): WorkspacePlanStore {
  const now = options.now ?? (() => new Date());
  const plans = new Map<string, MemoryPlan>();

  async function planOf(workspaceId: string): Promise<MemoryPlan> {
    if (options.workspaceExists && !(await options.workspaceExists(workspaceId))) {
      throw new PlanError(`No workspace ${workspaceId}.`, 'not-found');
    }
    let plan = plans.get(workspaceId);
    if (!plan) {
      plan = { seq: 0, increments: new Map(), milestones: new Map() };
      plans.set(workspaceId, plan);
    }
    return plan;
  }

  // Maps keep the order entries were first set in, and setting an existing
  // key keeps its place: the order both stores promise.
  const read = (plan: MemoryPlan): Cadence => ({
    seq: plan.seq,
    increments: [...plan.increments.values()].map(copyIncrement),
    milestones: [...plan.milestones.values()].map((milestone) => ({ ...milestone })),
  });

  function assertSprintsFree(plan: MemoryPlan, increment: PlanIncrement) {
    for (const other of plan.increments.values()) {
      if (other.id === increment.id) continue;
      for (const sprint of other.sprints) {
        if (increment.sprints.some((mine) => mine.id === sprint.id)) {
          throw new PlanError(
            `The sprint ${sprint.id} already belongs to another program increment.`,
            'conflict',
          );
        }
      }
    }
  }

  return {
    async cadence(workspaceId) {
      return read(await planOf(workspaceId));
    },

    async seq(workspaceId) {
      return (await planOf(workspaceId)).seq;
    },

    async putIncrement(workspaceId, increment) {
      const plan = await planOf(workspaceId);
      if (!plan.increments.has(increment.id) && plan.increments.size >= MAX_PLAN_INCREMENTS) {
        throw new PlanError(
          `A workspace can hold at most ${MAX_PLAN_INCREMENTS} program increments.`,
          'invalid',
        );
      }
      assertSprintsFree(plan, increment);
      plan.increments.set(increment.id, copyIncrement(increment));
      plan.seq += 1;
      return read(plan);
    },

    async deleteIncrement(workspaceId, incrementId) {
      const plan = await planOf(workspaceId);
      if (plan.increments.delete(incrementId)) plan.seq += 1;
      return read(plan);
    },

    async putMilestone(workspaceId, milestone) {
      const plan = await planOf(workspaceId);
      const current = plan.milestones.get(milestone.id);
      if (!current && plan.milestones.size >= MAX_PLAN_MILESTONES) {
        throw new PlanError(
          `A workspace can hold at most ${MAX_PLAN_MILESTONES} milestones.`,
          'invalid',
        );
      }
      const at = now().toISOString();
      plan.milestones.set(milestone.id, {
        ...milestone,
        createdAt: current?.createdAt ?? at,
        updatedAt: at,
      });
      plan.seq += 1;
      return read(plan);
    },

    async deleteMilestone(workspaceId, milestoneId) {
      const plan = await planOf(workspaceId);
      if (plan.milestones.delete(milestoneId)) plan.seq += 1;
      return read(plan);
    },

    async seed(workspaceId, seed) {
      const plan = await planOf(workspaceId);
      if (plan.increments.size > 0 || plan.milestones.size > 0) {
        return { seeded: false, cadence: read(plan) };
      }
      const at = now().toISOString();
      for (const increment of seed.increments) {
        plan.increments.set(increment.id, copyIncrement(increment));
      }
      for (const milestone of seed.milestones) {
        plan.milestones.set(milestone.id, { ...milestone, createdAt: at, updatedAt: at });
      }
      plan.seq += 1;
      return { seeded: true, cadence: read(plan) };
    },
  };
}
