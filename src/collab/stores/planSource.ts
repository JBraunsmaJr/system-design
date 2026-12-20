/**
 * Where a plan's work and schedule come from.
 *
 * The Plan tab - Board, Gantt, Retro, Features, Dependencies, Team - and the
 * Requirements view read and write four things: the work items, the program
 * increments and their sprints, the markers, and the team. Today all four
 * are the open document's, except the team, which is the workspace's when
 * the document is in one. As tickets, epics and the schedule move into the
 * workspace (docs/workspace-ticketing.md), which store answers for each
 * changes - and nothing that shows a plan should have to know.
 *
 * So the views are handed one PlanSource, built in one place. Its `origin`
 * says, for each of the four, whether it is the document's own or the
 * workspace's - for the few things that must say so on screen.
 */
import type { Milestone } from '../../domain/timeline/milestones.ts';
import type { ProgramIncrement } from '../../domain/timeline/programIncrements.ts';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes.ts';
import type { TeamDocument } from '../../domain/timeline/teamTypes.ts';
import type { MilestonesStore } from './milestonesStore.ts';
import type { ProgramIncrementsStore } from './programIncrementsStore.ts';
import type { RequirementsStore } from './requirementsStore.ts';
import type { TeamStore } from './teamStore.ts';

export type PlanOrigin = 'document' | 'workspace';

export interface PlanSource {
  requirements: RequirementsStore;
  programIncrements: ProgramIncrementsStore;
  milestones: MilestonesStore;
  team: TeamStore;
  /** Whose each of them is. */
  origin: {
    requirements: PlanOrigin;
    schedule: PlanOrigin;
    team: PlanOrigin;
  };
}

/** How a plan stands at one moment. */
export interface PlanSnapshot {
  requirements: RequirementsDocument;
  programIncrements: ProgramIncrement[];
  milestones: Milestone[];
  team: TeamDocument;
}

export interface DocumentPlanStores {
  requirements: RequirementsStore;
  programIncrements: ProgramIncrementsStore;
  milestones: MilestonesStore;
  team: TeamStore;
  /** The team is the workspace's when the document is in one. */
  teamOrigin?: PlanOrigin;
  /** So is the schedule, once the document plans against the workspace's. */
  scheduleOrigin?: PlanOrigin;
}

/** The plan of a document that keeps its own work and schedule. */
export function documentPlanSource(stores: DocumentPlanStores): PlanSource {
  return {
    requirements: stores.requirements,
    programIncrements: stores.programIncrements,
    milestones: stores.milestones,
    team: stores.team,
    origin: {
      requirements: 'document',
      schedule: stores.scheduleOrigin ?? 'document',
      team: stores.teamOrigin ?? 'document',
    },
  };
}

export function planSnapshot(source: PlanSource): PlanSnapshot {
  return {
    requirements: source.requirements.getSnapshot(),
    programIncrements: source.programIncrements.getSnapshot(),
    milestones: source.milestones.getSnapshot(),
    team: source.team.getSnapshot(),
  };
}

/** Calls `listener` when any part of the plan changes. */
export function subscribeToPlan(source: PlanSource, listener: () => void): () => void {
  const stops = [
    source.requirements.subscribe(listener),
    source.programIncrements.subscribe(listener),
    source.milestones.subscribe(listener),
    source.team.subscribe(listener),
  ];
  return () => stops.forEach((stop) => stop());
}
