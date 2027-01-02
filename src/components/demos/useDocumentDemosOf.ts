import { useMemo, useState } from 'react';
import type { DemosStore } from '../../collab/stores/yjsDemosStore';
import {
  newDemo,
  newReleaseSegment,
  withReleaseNext,
  withReleaseSecurity,
  withSegmentAdded,
  withSegmentUpdated,
} from '../../domain/demos/demoEditing';
import type { DemosDocument } from '../../domain/demos/demoTypes';
import type { DocumentDemos } from '../requirements/documentDemosContext';
import { newDemoId } from './demoIds';

/** What the Demos tab was asked to show. Counted, so that asking for the
 * same thing again shows it again. */
export interface DemoToOpen {
  demoId: string;
  segmentId?: string;
  times: number;
}

/**
 * The demos kept beside a plan - a document's, or a workspace's own - for
 * what is outside the Demos tab: to list them, open one, and put a release
 * in one. Null while there is no store of them.
 */
export function useDocumentDemosOf({
  store,
  demos,
  canEdit,
  showTab,
}: {
  store: DemosStore | null;
  demos: DemosDocument;
  canEdit: boolean;
  /** Goes to the Demos tab. Must be stable. */
  showTab: () => void;
}): { documentDemos: DocumentDemos | null; demoToOpen: DemoToOpen | null } {
  const [demoToOpen, setDemoToOpen] = useState<DemoToOpen | null>(null);
  const documentDemos = useMemo<DocumentDemos | null>(() => {
    if (!store) return null;
    const open = (demoId: string, segmentId?: string) => {
      setDemoToOpen((last) => ({ demoId, segmentId, times: (last?.times ?? 0) + 1 }));
      showTab();
    };
    return {
      demos: demos.demos.map((demo) => ({
        id: demo.id,
        title: demo.title,
        releases: demo.segments.flatMap((segment) =>
          segment.kind === 'plan' && segment.view === 'release' && segment.releaseId
            ? [
                {
                  releaseId: segment.releaseId,
                  segmentId: segment.id,
                  next: { next: segment.next, nextReleaseId: segment.nextReleaseId },
                  security: { security: segment.security, resolved: segment.resolved },
                },
              ]
            : [],
        ),
      })),
      open,
      ...(canEdit
        ? {
            addRelease({ releaseId, next, security, demoId, title }) {
              // The demo as the store has it now, not as this render saw it.
              const existing = store.getSnapshot().demos.find((demo) => demo.id === demoId);
              const demo = existing ?? newDemo(newDemoId('demo'), title, new Date().toISOString());
              const segment = withReleaseSecurity(
                newReleaseSegment(newDemoId('seg'), releaseId, next),
                security,
              );
              store.setDemo(withSegmentAdded(demo, segment));
              open(demo.id, segment.id);
            },
            setReleaseSecurity(demoId, segmentId, security) {
              const demo = store.getSnapshot().demos.find((one) => one.id === demoId);
              if (!demo) return;
              store.setDemo(
                withSegmentUpdated(demo, segmentId, (segment) =>
                  segment.kind === 'plan' ? withReleaseSecurity(segment, security) : segment,
                ),
              );
            },
            setReleaseNext(demoId, segmentId, next) {
              const demo = store.getSnapshot().demos.find((one) => one.id === demoId);
              if (!demo) return;
              store.setDemo(
                withSegmentUpdated(demo, segmentId, (segment) =>
                  segment.kind === 'plan' ? withReleaseNext(segment, next) : segment,
                ),
              );
            },
          }
        : {}),
    };
  }, [store, demos.demos, canEdit, showTab]);
  return { documentDemos, demoToOpen };
}
