import { useMemo, useSyncExternalStore } from 'react';
import type { PlanSnapshot, PlanSource } from './planSource.ts';

/** How the plan stands, kept up to date. */
export function usePlanSnapshot(source: PlanSource): PlanSnapshot {
  const { requirements: r, programIncrements: p, milestones: m, team: t } = source;
  const requirements = useSyncExternalStore(r.subscribe, r.getSnapshot, r.getSnapshot);
  const programIncrements = useSyncExternalStore(p.subscribe, p.getSnapshot, p.getSnapshot);
  const milestones = useSyncExternalStore(m.subscribe, m.getSnapshot, m.getSnapshot);
  const team = useSyncExternalStore(t.subscribe, t.getSnapshot, t.getSnapshot);
  return useMemo(
    () => ({ requirements, programIncrements, milestones, team }),
    [requirements, programIncrements, milestones, team],
  );
}
