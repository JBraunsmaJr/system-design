import { createContext, useContext } from 'react';

/**
 * The open document's demos, for a release's demo outline to link to
 * (ReleaseDemoModal). Null where there is no document to hold demos: the
 * workspace's own view.
 */
export interface DocumentDemos {
  demos: readonly { id: string; title: string }[];
  /** Goes to the Demos tab with that demo chosen. */
  open(demoId: string): void;
}

export const DocumentDemosContext = createContext<DocumentDemos | null>(null);

export const useDocumentDemos = (): DocumentDemos | null => useContext(DocumentDemosContext);
