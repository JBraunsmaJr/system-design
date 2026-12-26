/**
 * PI objectives and their business value, following SAFe.
 *
 * An Objective is a summary of what a team intends to deliver in one program
 * increment (PI). At PI planning the business owners give each objective a
 * business value from 1 to 10. At the end of the PI they score what was
 * actually delivered, from 0 to 10, and may note why. The two numbers are
 * simply two fields: nothing is locked, and the realized value is left
 * empty until someone enters it.
 *
 * An objective is either committed or a stretch (SAFe calls the latter
 * "uncommitted"): work the team will attempt but does not count on. That
 * difference is what makes the totals meaningful -
 *
 *   planned  = the business value of the committed objectives
 *   realized = the realized value of every objective, stretch included
 *   achieved = realized / planned
 *
 * - so delivering a stretch objective can take a PI above 100%, and not
 * delivering one costs nothing. This is SAFe's predictability measure.
 *
 * What an objective is delivered by (epics, tickets) is recorded with the
 * "Parent of" relationship, not here (see breakdown.ts).
 *
 * Like the decision and verification fields these are flat optional fields
 * on the item, each written on its own, so two people changing different
 * ones both keep their change. An objective whose PI has been deleted keeps
 * its values and reads as belonging to no PI.
 *
 * Pure: no React, no store.
 */
import type {
  ObjectiveCommitment,
  RequirementItem,
  RequirementItemType,
  RequirementsDocument,
} from './requirementsTypes.ts';

export const OBJECTIVE_ITEM_TYPE_ID = 'objective';
export const OBJECTIVE_PREFIX = 'OBJ';

export const MIN_BUSINESS_VALUE = 1;
export const MAX_BUSINESS_VALUE = 10;
export const MIN_REALIZED_BUSINESS_VALUE = 0;
export const MAX_BUSINESS_VALUE_NOTE = 2000;

/**
 * Whether a type is the Objective type: the built-in one, or a team's own
 * type that uses the OBJ prefix. A document that already had such a type
 * before the built-in existed never gains the built-in (two types cannot
 * share a prefix - see builtInTypesToAdd), so its own type is treated as
 * the objective type and gets the same fields. Nothing else about it
 * changes.
 */
export function isObjectiveType(type: Pick<RequirementItemType, 'id' | 'prefix'>): boolean {
  return (
    type.id === OBJECTIVE_ITEM_TYPE_ID || (type.prefix ?? '').toUpperCase() === OBJECTIVE_PREFIX
  );
}

export function isObjectiveItem(
  doc: Pick<RequirementsDocument, 'itemTypes'>,
  item: Pick<RequirementItem, 'typeId'>,
): boolean {
  if (item.typeId === OBJECTIVE_ITEM_TYPE_ID) return true;
  const type = doc.itemTypes.find((t) => t.id === item.typeId);
  return type ? isObjectiveType(type) : false;
}

export interface ObjectiveCommitmentMeta {
  id: ObjectiveCommitment;
  label: string;
  color: string;
  description: string;
}

export const OBJECTIVE_COMMITMENTS: ObjectiveCommitmentMeta[] = [
  {
    id: 'committed',
    label: 'Committed',
    color: '#0FA36B',
    description: 'The team commits to delivering this in the PI. Counts toward planned value.',
  },
  {
    id: 'stretch',
    label: 'Stretch',
    color: '#9061F9',
    description:
      'Uncommitted: attempted if there is room. Counts toward realized value only, never planned.',
  },
];

/** A missing commitment reads as committed: that is what an objective is
 * unless someone says otherwise. */
export function getObjectiveCommitmentMeta(
  commitment: ObjectiveCommitment | undefined,
): ObjectiveCommitmentMeta {
  return OBJECTIVE_COMMITMENTS.find((c) => c.id === commitment) ?? OBJECTIVE_COMMITMENTS[0];
}

function wholeNumberWithin(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}

/** An objective's business value if it is a whole number from 1 to 10,
 * otherwise undefined - values arrive from files and peers too. */
export function businessValueOf(item: Pick<RequirementItem, 'businessValue'>): number | undefined {
  return wholeNumberWithin(item.businessValue, MIN_BUSINESS_VALUE, MAX_BUSINESS_VALUE);
}

/** The realized value if it is a whole number from 0 to 10. Zero is a real
 * score (nothing was delivered) and is not the same as not evaluated. */
export function realizedBusinessValueOf(
  item: Pick<RequirementItem, 'realizedBusinessValue'>,
): number | undefined {
  return wholeNumberWithin(
    item.realizedBusinessValue,
    MIN_REALIZED_BUSINESS_VALUE,
    MAX_BUSINESS_VALUE,
  );
}

/** The values offered for business value: 10 down to 1, highest first. */
export const BUSINESS_VALUE_CHOICES: readonly number[] = Array.from(
  { length: MAX_BUSINESS_VALUE - MIN_BUSINESS_VALUE + 1 },
  (_, i) => MAX_BUSINESS_VALUE - i,
);

/** The values offered for realized value: 10 down to 0. */
export const REALIZED_BUSINESS_VALUE_CHOICES: readonly number[] = Array.from(
  { length: MAX_BUSINESS_VALUE - MIN_REALIZED_BUSINESS_VALUE + 1 },
  (_, i) => MAX_BUSINESS_VALUE - i,
);

/** The PI an objective belongs to, or undefined when it has none that
 * still exists. */
export function objectivePiIdOf(
  item: Pick<RequirementItem, 'objectivePiId'>,
  existingPiIds: ReadonlySet<string>,
): string | undefined {
  return item.objectivePiId && existingPiIds.has(item.objectivePiId)
    ? item.objectivePiId
    : undefined;
}

export interface ObjectivesSummary {
  /** The PI's objectives, committed first, each group in document order. */
  objectives: RequirementItem[];
  committedCount: number;
  stretchCount: number;
  /** Business value of the committed objectives that have one. */
  plannedValue: number;
  /** Realized value of every evaluated objective, stretch included. */
  realizedValue: number;
  /** How many objectives have a realized value. */
  evaluatedCount: number;
  /** realized / planned as a whole percentage. Undefined until something
   * has been evaluated, and when nothing committed has a business value
   * (there is nothing to measure against). */
  achievedPercent: number | undefined;
}

/** The objectives of one PI and what they add up to. */
export function summarizeObjectives(
  doc: Pick<RequirementsDocument, 'itemTypes' | 'items'>,
  piId: string,
): ObjectivesSummary {
  const all = doc.items.filter((i) => i.objectivePiId === piId && isObjectiveItem(doc, i));
  const isStretch = (i: RequirementItem) =>
    getObjectiveCommitmentMeta(i.objectiveCommitment).id === 'stretch';
  const committed = all.filter((i) => !isStretch(i));
  const stretch = all.filter(isStretch);

  let plannedValue = 0;
  for (const item of committed) plannedValue += businessValueOf(item) ?? 0;
  let realizedValue = 0;
  let evaluatedCount = 0;
  for (const item of all) {
    const realized = realizedBusinessValueOf(item);
    if (realized === undefined) continue;
    realizedValue += realized;
    evaluatedCount++;
  }

  return {
    objectives: [...committed, ...stretch],
    committedCount: committed.length,
    stretchCount: stretch.length,
    plannedValue,
    realizedValue,
    evaluatedCount,
    achievedPercent:
      evaluatedCount > 0 && plannedValue > 0
        ? Math.round((realizedValue / plannedValue) * 100)
        : undefined,
  };
}

/** "Planned 24 · Realized 20 · 83% achieved (3 of 4 evaluated)" - the
 * totals in one line, for the board and the exports. */
export function describeObjectivesSummary(summary: ObjectivesSummary): string {
  const count = summary.objectives.length;
  const parts = [`Planned ${summary.plannedValue}`];
  if (summary.evaluatedCount > 0) {
    parts.push(`Realized ${summary.realizedValue}`);
    if (summary.achievedPercent !== undefined) parts.push(`${summary.achievedPercent}% achieved`);
  }
  const evaluated =
    summary.evaluatedCount === 0
      ? 'not yet evaluated'
      : summary.evaluatedCount === count
        ? 'all evaluated'
        : `${summary.evaluatedCount} of ${count} evaluated`;
  return `${parts.join(' · ')} (${evaluated})`;
}

/** "PI 2026.1 · Committed · Business value 8 · Realized 6" - what is set on
 * an objective in one line, for the export. Parts not set are left out. */
export function describeObjective(
  item: RequirementItem,
  piNameById: ReadonlyMap<string, string>,
): string {
  const pi = item.objectivePiId ? piNameById.get(item.objectivePiId) : undefined;
  const planned = businessValueOf(item);
  const realized = realizedBusinessValueOf(item);
  return [
    pi,
    getObjectiveCommitmentMeta(item.objectiveCommitment).label,
    planned !== undefined && `Business value ${planned}`,
    realized !== undefined && `Realized ${realized}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A note as it is kept: trimmed and bounded; undefined when empty. */
export function cleanBusinessValueNote(note: string): string | undefined {
  return note.trim().slice(0, MAX_BUSINESS_VALUE_NOTE) || undefined;
}
