import { createContext, useContext } from 'react';
import type { Milestone } from '../../domain/timeline/milestones';

/**
 * The markers of the plan the open document works by, for everything that
 * shows or offers a release (releases.ts). A context for the reason the
 * workflow is one: a ticket's release is shown deep inside views that have
 * no other reason to know the schedule.
 */
export const MarkersContext = createContext<readonly Milestone[]>([]);

export const useMarkers = (): readonly Milestone[] => useContext(MarkersContext);
