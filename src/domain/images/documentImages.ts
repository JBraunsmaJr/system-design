/**
 * Images and attached files kept in a document itself (docs/store-images.md):
 * where there is no store to keep them, or it could not be reached. A file is
 * an entry like an image, told apart by its type.
 *
 * Everyone in a session receives them and every saved file carries them, so
 * they are limited in size, each and together.
 */
import { MAX_INLINE_IMAGE_BYTES } from '../demos/demoMedia.ts';
import { type DemoMedia, parseDemoMedia } from '../demos/demoTypes.ts';
import { mediaHashesIn } from './imageText.ts';

/** An image with its bytes, as a data URL. `id` is its hash. */
export type DocumentImage = DemoMedia & { dataUrl: string };
export type DocumentImages = Readonly<Record<string, DocumentImage>>;

export const NO_IMAGES: DocumentImages = {};

/** The largest image a store takes unless told otherwise
 * (store/src/v2/imageRoutes.ts). */
export const MAX_STORED_IMAGE_BYTES = 10 * 1024 * 1024;
/** The most a document takes in images altogether. */
export const MAX_DOCUMENT_IMAGES_BYTES = 20 * 1024 * 1024;
export const MAX_DOCUMENT_IMAGE_BYTES = MAX_INLINE_IMAGE_BYTES;
/** The most that is read into memory to be sent. What a store takes is its
 * own to say, and is less. */
export const MAX_SENT_FILE_BYTES = 512 * 1024 * 1024;

export function parseDocumentImages(raw: unknown): Record<string, DocumentImage> {
  const images: Record<string, DocumentImage> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return images;
  for (const [hash, value] of Object.entries(raw)) {
    const image = parseDemoMedia(value);
    // The key is the address; an entry filed under another id is not it.
    if (image?.dataUrl && image.id === hash) images[hash] = image as DocumentImage;
  }
  return images;
}

/**
 * Of `images`, those that `contents` still shows or has attached. An image stays in the
 * document when its text goes, since undo or another person's offline edit
 * can bring that back, but a file has no use for it.
 */
export function imagesShownIn(images: DocumentImages, contents: unknown): DocumentImages {
  if (Object.keys(images).length === 0) return NO_IMAGES;
  const shown: Record<string, DocumentImage> = {};
  for (const hash of mediaHashesIn(JSON.stringify(contents)).sort()) {
    if (images[hash]) shown[hash] = images[hash];
  }
  return shown;
}
