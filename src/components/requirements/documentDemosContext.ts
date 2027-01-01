import { createContext, useContext } from 'react';
import type { ReleaseNext } from '../../domain/demos/planViews';

/**
 * The demos kept beside the plan being shown - the open document's, or the
 * workspace's in its own view - for a release to be put in one
 * (ReleaseDemoModal). Null where there are none to keep.
 */
export interface DocumentDemos {
  demos: readonly {
    id: string;
    title: string;
    /** The releases it shows, and where in it. */
    releases: readonly {
      releaseId: string;
      segmentId: string;
      next: ReleaseNext;
      security?: false;
    }[];
  }[];
  /** Goes to the Demos tab with that demo chosen, at that segment. */
  open(demoId: string, segmentId?: string): void;
  /** Puts a release at the end of a demo, or in a new one called `title`,
   * and opens it. Absent for someone who may not change the demos. */
  addRelease?(options: {
    releaseId: string;
    /** What it ends on. */
    next: ReleaseNext;
    /** False to leave security out. */
    security?: false;
    demoId?: string;
    title: string;
  }): void;
  /** Changes what a release in a demo ends on. Absent like `addRelease`. */
  /** Shows security in a release in a demo, or leaves it out. */
  setReleaseSecurity?(demoId: string, segmentId: string, shown: boolean): void;
  setReleaseNext?(demoId: string, segmentId: string, next: ReleaseNext): void;
}

export const DocumentDemosContext = createContext<DocumentDemos | null>(null);

export const useDocumentDemos = (): DocumentDemos | null => useContext(DocumentDemosContext);
