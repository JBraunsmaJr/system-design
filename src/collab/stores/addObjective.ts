import { isObjectiveType } from '../../domain/requirements/objectives.ts';
import type { RequirementsStore } from './requirementsStore.ts';

/**
 * Adds an objective, to a program increment when one is given. Returns its
 * id, or null when there is no Objective type to make one of, or no id for
 * it yet: a workspace's come from its store, which says so when asked too
 * soon (workspaceOwnStore.ts).
 */
export function addObjective(store: RequirementsStore, piId: string | null): string | null {
  const typeId = store.getSnapshot().itemTypes.find(isObjectiveType)?.id;
  const id = typeId ? store.addItem(typeId) : '';
  if (!id) return null;
  if (piId) store.updateItem(id, { objectivePiId: piId });
  return id;
}
