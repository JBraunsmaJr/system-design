/**
 * The images a document's text shows, where the document itself keeps them
 * (domain/images/documentImages.ts).
 *
 * One map, `images`: content hash -> the image. An entry never changes,
 * since the key is the hash of the bytes, and none is ever removed: undo,
 * history and someone's offline edits can all bring back text that shows
 * one. For the same reason adding one is not an undo step.
 */
import * as Y from 'yjs';
import {
  type DocumentImage,
  type DocumentImages,
  NO_IMAGES,
  parseDocumentImages,
} from '../../domain/images/documentImages.ts';

export const IMAGES_MAP = 'images';

export interface ImagesStore {
  getSnapshot(): DocumentImages;
  subscribe(listener: () => void): () => void;
  add(image: DocumentImage): void;
  destroy(): void;
}

export function createYjsImagesStore(doc: Y.Doc): ImagesStore {
  const images = doc.getMap<unknown>(IMAGES_MAP);
  const listeners = new Set<() => void>();
  let cached: DocumentImages | null = null;
  const onChange = () => {
    cached = null;
    for (const listener of listeners) listener();
  };
  images.observe(onChange);
  return {
    getSnapshot: () =>
      (cached ??= images.size === 0 ? NO_IMAGES : parseDocumentImages(images.toJSON())),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(image) {
      if (!images.has(image.id)) images.set(image.id, image);
    },
    destroy() {
      images.unobserve(onChange);
      listeners.clear();
    },
  };
}

/** Adds the images the document does not have yet. */
export function seedYjsImages(doc: Y.Doc, initial: DocumentImages): void {
  const images = doc.getMap<unknown>(IMAGES_MAP);
  const missing = Object.values(initial).filter((image) => !images.has(image.id));
  if (missing.length === 0) return;
  doc.transact(() => {
    for (const image of missing) images.set(image.id, image);
  });
}
