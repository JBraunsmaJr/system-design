import { useEffect } from 'react';
import type * as Y from 'yjs';
import { moveImagesToStore } from '../../collab/trusted/moveImages';
import type { TrustedStoreClient } from '../../collab/trusted/trustedStoreClient';
import { DEMO_MEDIA_MAP } from '../../collab/stores/yjsDemosStore';
import { IMAGES_MAP } from '../../collab/stores/yjsImagesStore';

/** Long enough for text and the image it shows to have been sent together. */
const SETTLE_MS = 2000;

export interface UseMoveImagesToStoreOptions {
  client: TrustedStoreClient | null;
  /** The open document. */
  doc: Y.Doc;
  /** Its id in the store, or null when its images are its own to keep. */
  docId: string | null;
  /** The store holds the document as it is, and this person may change it. */
  ready: boolean;
}

/**
 * Hands the images a document keeps itself to the store once it is in a
 * workspace: those from before it joined, and any added while the store was
 * out of reach.
 *
 * Performance contract (see src/app/README.md): this hook runs inside App's
 * render and returns nothing, so it adds no component, render or commit.
 */
export function useMoveImagesToStore({ client, doc, docId, ready }: UseMoveImagesToStoreOptions) {
  useEffect(() => {
    if (!client || !docId || !ready) return;
    const maps = [doc.getMap(IMAGES_MAP), doc.getMap(DEMO_MEDIA_MAP)];
    let stopped = false;
    let moving = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      if (stopped || moving || maps.every((map) => map.size === 0)) return;
      timer = setTimeout(() => {
        moving = true;
        void moveImagesToStore(client, doc, docId, () => stopped).finally(() => {
          moving = false;
        });
      }, SETTLE_MS);
    };
    soon();
    for (const map of maps) map.observe(soon);
    return () => {
      stopped = true;
      clearTimeout(timer);
      for (const map of maps) map.unobserve(soon);
    };
  }, [client, doc, docId, ready]);
}
