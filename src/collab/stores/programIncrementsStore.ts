import type {
  CapacityReservation,
  PlanningDetailsPatch,
  ProgramIncrement,
} from '../../domain/timeline/programIncrements';
import {
  applyPlanningDetails,
  DEFAULT_SPRINT_DURATION_DAYS,
  getNextPIStartDate,
  updatePIStartDate,
  updateSprintEndDate,
} from '../../domain/timeline/programIncrements';

/**
 * ProgramIncrementsStore is the same kind of seam TeamStore and
 * RequirementsStore are (see teamStore.ts for the fuller rationale) - a
 * narrow, named-operation contract so a local implementation (this file)
 * and a collaborative, Yjs-backed one (yjsProgramIncrementsStore.ts) can
 * be swapped behind it without any consuming code needing to change.
 *
 * Unlike TeamDocument/RequirementsDocument, the top-level shape here is
 * a plain array (ProgramIncrement[]), not a wrapper object - getSnapshot
 * reflects that directly.
 */
export interface ProgramIncrementsStore {
  /**
   * Detaches every observer this store attached to the document (WS1 Step 1).
   *
   * The Yjs implementations register observeDeep handlers at construction and
   * previously had no way to remove them. That was survivable while a store
   * was built once per session, but the unified document model builds one per
   * DOCUMENT - so opening and closing documents would accumulate live
   * observers on documents still in memory, each rebuilding a snapshot on
   * every change.
   *
   * Safe to call more than once. Implementations that hold no document
   * resources may no-op.
   */
  destroy(): void;

  getSnapshot(): ProgramIncrement[];
  subscribe(listener: () => void): () => void;

  /** Creates a new PI with a single default first sprint and returns its
   * id. */
  addPI(): string;
  updatePIName(piId: string, name: string): void;
  updatePIStart(piId: string, startDate: string): void;
  deletePI(piId: string): void;

  /** Sets or clears the PI's goal and/or notes. Keys absent from the patch
   * are left alone; '' clears a field. */
  updatePIDetails(piId: string, patch: PlanningDetailsPatch): void;

  addSprint(piId: string): void;
  updateSprintName(piId: string, sprintId: string, name: string): void;

  /** Sets or clears a sprint's goal and/or notes - same patch semantics as
   * updatePIDetails. */
  updateSprintDetails(piId: string, sprintId: string, patch: PlanningDetailsPatch): void;
  /** Reuses the same updateSprintEndDate pure helper the app already
   * uses - converts the given end date into a new duration for this
   * sprint, silently no-op-ing on an invalid (zero or negative
   * duration) result, same as today. */
  updateSprintEnd(piId: string, sprintId: string, newEndDate: string): void;
  deleteSprint(piId: string, sprintId: string): void;
  moveSprint(piId: string, sprintId: string, direction: 'up' | 'down'): void;

  addReservation(piId: string, reservation: Omit<CapacityReservation, 'id'>): void;
  updateReservation(
    piId: string,
    reservationId: string,
    patch: Omit<CapacityReservation, 'id'>,
  ): void;
  deleteReservation(piId: string, reservationId: string): void;
}

/**
 * The map, in a document, of the workspaces whose cadence it has adopted:
 * workspace id -> true (collab/trusted/documentCadence.ts). Kept in the
 * document so that everyone who opens it agrees, and per workspace so that
 * a document moved to another adopts that one's too.
 */
export const WORKSPACE_CADENCE_ADOPTED_MAP = 'workspaceCadenceAdopted';

let idCounter = 0;
function defaultNextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export interface LocalProgramIncrementsStoreOptions {
  /**
   * How a new PI, sprint or reservation gets its id. The default is unique
   * in this page, which is all a store nobody else writes to needs; one
   * whose ids are shared with other people (the workspace's cadence) passes
   * its own.
   */
  newId?: (prefix: string) => string;
}

export function createLocalProgramIncrementsStore(
  initial: ProgramIncrement[] = [],
  options: LocalProgramIncrementsStoreOptions = {},
): ProgramIncrementsStore {
  const nextId = options.newId ?? defaultNextId;
  let pis: ProgramIncrement[] = initial;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => pis,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    addPI: () => {
      const newPI: ProgramIncrement = {
        id: nextId('pi'),
        name: `PI ${pis.length + 1}`,
        startDate: getNextPIStartDate(pis),
        sprints: [
          { id: nextId('sprint'), name: 'Sprint 1', durationDays: DEFAULT_SPRINT_DURATION_DAYS },
        ],
      };
      pis = [...pis, newPI];
      notify();
      return newPI.id;
    },

    updatePIName: (piId, name) => {
      pis = pis.map((pi) => (pi.id === piId ? { ...pi, name } : pi));
      notify();
    },

    updatePIStart: (piId, startDate) => {
      pis = pis.map((pi) => (pi.id === piId ? updatePIStartDate(pi, startDate) : pi));
      notify();
    },

    deletePI: (piId) => {
      pis = pis.filter((pi) => pi.id !== piId);
      notify();
    },

    updatePIDetails: (piId, patch) => {
      pis = pis.map((pi) => (pi.id === piId ? applyPlanningDetails(pi, patch) : pi));
      notify();
    },

    addSprint: (piId) => {
      pis = pis.map((pi) =>
        pi.id === piId
          ? {
              ...pi,
              sprints: [
                ...pi.sprints,
                {
                  id: nextId('sprint'),
                  name: `Sprint ${pi.sprints.length + 1}`,
                  durationDays: DEFAULT_SPRINT_DURATION_DAYS,
                },
              ],
            }
          : pi,
      );
      notify();
    },

    updateSprintName: (piId, sprintId, name) => {
      pis = pis.map((pi) =>
        pi.id === piId
          ? { ...pi, sprints: pi.sprints.map((s) => (s.id === sprintId ? { ...s, name } : s)) }
          : pi,
      );
      notify();
    },

    updateSprintDetails: (piId, sprintId, patch) => {
      pis = pis.map((pi) =>
        pi.id === piId
          ? {
              ...pi,
              sprints: pi.sprints.map((s) =>
                s.id === sprintId ? applyPlanningDetails(s, patch) : s,
              ),
            }
          : pi,
      );
      notify();
    },

    updateSprintEnd: (piId, sprintId, newEndDate) => {
      pis = pis.map((pi) => (pi.id === piId ? updateSprintEndDate(pi, sprintId, newEndDate) : pi));
      notify();
    },

    deleteSprint: (piId, sprintId) => {
      pis = pis.map((pi) =>
        pi.id === piId ? { ...pi, sprints: pi.sprints.filter((s) => s.id !== sprintId) } : pi,
      );
      notify();
    },

    moveSprint: (piId, sprintId, direction) => {
      pis = pis.map((pi) => {
        if (pi.id !== piId) return pi;
        const index = pi.sprints.findIndex((s) => s.id === sprintId);
        const swapWith = direction === 'up' ? index - 1 : index + 1;
        if (index === -1 || swapWith < 0 || swapWith >= pi.sprints.length) return pi;
        const sprints = [...pi.sprints];
        [sprints[index], sprints[swapWith]] = [sprints[swapWith], sprints[index]];
        return { ...pi, sprints };
      });
      notify();
    },

    addReservation: (piId, reservation) => {
      const newReservation: CapacityReservation = { ...reservation, id: nextId('cres') };
      pis = pis.map((pi) =>
        pi.id === piId ? { ...pi, reservations: [...(pi.reservations ?? []), newReservation] } : pi,
      );
      notify();
    },

    updateReservation: (piId, reservationId, patch) => {
      pis = pis.map((pi) =>
        pi.id === piId
          ? {
              ...pi,
              reservations: (pi.reservations ?? []).map((r) =>
                r.id === reservationId ? { ...patch, id: r.id } : r,
              ),
            }
          : pi,
      );
      notify();
    },

    deleteReservation: (piId, reservationId) => {
      pis = pis.map((pi) =>
        pi.id === piId
          ? { ...pi, reservations: (pi.reservations ?? []).filter((r) => r.id !== reservationId) }
          : pi,
      );
      notify();
    },
  };
}

/**
 * A ProgramIncrementsStore that owns no state of its own - same purpose
 * and reasoning as createAdapterTeamStore/createAdapterRequirementsStore.
 * `programIncrements` stays exactly where it already lives in App.tsx's
 * undoable DiagramSnapshot, updated through the same setProgramIncrements
 * function as before - only the shape of the call sites changes (named
 * operations instead of inline transforms).
 */
export function createAdapterProgramIncrementsStore(
  getSnapshot: () => ProgramIncrement[],
  setSnapshot: (updater: (prev: ProgramIncrement[]) => ProgramIncrement[]) => void,
): ProgramIncrementsStore {
  const nextId = defaultNextId;
  return {
    getSnapshot,

    /** Holds no document resources, so there is nothing to detach. Present so
     * every implementation of the seam has the same shape. */
    destroy: () => {},
    subscribe: () => () => {},

    addPI: () => {
      const currentPis = getSnapshot();
      const newPI: ProgramIncrement = {
        id: nextId('pi'),
        name: `PI ${currentPis.length + 1}`,
        startDate: getNextPIStartDate(currentPis),
        sprints: [
          { id: nextId('sprint'), name: 'Sprint 1', durationDays: DEFAULT_SPRINT_DURATION_DAYS },
        ],
      };
      setSnapshot((prev) => [...prev, newPI]);
      return newPI.id;
    },

    updatePIName: (piId, name) => {
      setSnapshot((prev) => prev.map((pi) => (pi.id === piId ? { ...pi, name } : pi)));
    },

    updatePIStart: (piId, startDate) => {
      setSnapshot((prev) =>
        prev.map((pi) => (pi.id === piId ? updatePIStartDate(pi, startDate) : pi)),
      );
    },

    deletePI: (piId) => {
      setSnapshot((prev) => prev.filter((pi) => pi.id !== piId));
    },

    updatePIDetails: (piId, patch) => {
      setSnapshot((prev) =>
        prev.map((pi) => (pi.id === piId ? applyPlanningDetails(pi, patch) : pi)),
      );
    },

    addSprint: (piId) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? {
                ...pi,
                sprints: [
                  ...pi.sprints,
                  {
                    id: nextId('sprint'),
                    name: `Sprint ${pi.sprints.length + 1}`,
                    durationDays: DEFAULT_SPRINT_DURATION_DAYS,
                  },
                ],
              }
            : pi,
        ),
      );
    },

    updateSprintName: (piId, sprintId, name) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? { ...pi, sprints: pi.sprints.map((s) => (s.id === sprintId ? { ...s, name } : s)) }
            : pi,
        ),
      );
    },

    updateSprintDetails: (piId, sprintId, patch) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? {
                ...pi,
                sprints: pi.sprints.map((s) =>
                  s.id === sprintId ? applyPlanningDetails(s, patch) : s,
                ),
              }
            : pi,
        ),
      );
    },

    updateSprintEnd: (piId, sprintId, newEndDate) => {
      setSnapshot((prev) =>
        prev.map((pi) => (pi.id === piId ? updateSprintEndDate(pi, sprintId, newEndDate) : pi)),
      );
    },

    deleteSprint: (piId, sprintId) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId ? { ...pi, sprints: pi.sprints.filter((s) => s.id !== sprintId) } : pi,
        ),
      );
    },

    moveSprint: (piId, sprintId, direction) => {
      setSnapshot((prev) =>
        prev.map((pi) => {
          if (pi.id !== piId) return pi;
          const index = pi.sprints.findIndex((s) => s.id === sprintId);
          const swapWith = direction === 'up' ? index - 1 : index + 1;
          if (index === -1 || swapWith < 0 || swapWith >= pi.sprints.length) return pi;
          const sprints = [...pi.sprints];
          [sprints[index], sprints[swapWith]] = [sprints[swapWith], sprints[index]];
          return { ...pi, sprints };
        }),
      );
    },

    addReservation: (piId, reservation) => {
      const newReservation: CapacityReservation = { ...reservation, id: nextId('cres') };
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? { ...pi, reservations: [...(pi.reservations ?? []), newReservation] }
            : pi,
        ),
      );
    },

    updateReservation: (piId, reservationId, patch) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? {
                ...pi,
                reservations: (pi.reservations ?? []).map((r) =>
                  r.id === reservationId ? { ...patch, id: r.id } : r,
                ),
              }
            : pi,
        ),
      );
    },

    deleteReservation: (piId, reservationId) => {
      setSnapshot((prev) =>
        prev.map((pi) =>
          pi.id === piId
            ? { ...pi, reservations: (pi.reservations ?? []).filter((r) => r.id !== reservationId) }
            : pi,
        ),
      );
    },
  };
}
