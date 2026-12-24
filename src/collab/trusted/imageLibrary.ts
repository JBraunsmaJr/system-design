/**
 * The images the open document's text shows, or a workspace's tickets': where
 * each is found, and where a new one goes (docs/store-images.md).
 *
 * With a store, an image is kept there, with the document or with the
 * workspace's work. Without one, or when it cannot be reached, a document
 * keeps small ones itself. Text names an image only by its hash, so finding
 * it means looking in each place it could be.
 */
import type { ImagesStore } from '../stores/yjsImagesStore.ts';
import { StoreClientError } from '../access/storeErrors.ts';
import type { ImagesOf, TrustedStoreClient } from './trustedStoreClient.ts';
import { bytesToDataUrl, formatBytes, hashBytes } from '../../domain/demos/demoMedia.ts';
import type { DemoMedia } from '../../domain/demos/demoTypes.ts';
import {
  type DocumentImage,
  MAX_DOCUMENT_IMAGE_BYTES,
  MAX_DOCUMENT_IMAGES_BYTES,
  MAX_STORED_IMAGE_BYTES,
} from '../../domain/images/documentImages.ts';

/** Whose text shows the image: the document's, or a workspace ticket's. In a
 * workspace's own view there is no document, and both are the workspace. */
export type ImagePlace = 'document' | 'workspace';

export interface PreparedImage {
  bytes: Uint8Array;
  mimeType: string;
}
/** Makes a chosen file ready to keep: scaled down, and under `maxBytes` when
 * that can be done. Null when it is not an image that can be shown. */
export type PrepareImage = (file: Blob, maxBytes: number) => Promise<PreparedImage | null>;

export type ImageLoad =
  | { ok: true; dataUrl: string }
  /** `offline`: it may be there when the store is back. */
  | { ok: false; reason: 'missing' | 'offline'; message: string };

export type KeptImage =
  /** With its bytes (`dataUrl`) when the document has to keep them. */
  { ok: true; media: DemoMedia } | { ok: false; message: string };

export interface ImageLibrary {
  /** Whether images can be added to text in this place, by this person. */
  canAdd(place: ImagePlace): boolean;
  /** The image, if it is already here. */
  peek(hash: string, place: ImagePlace): string | null;
  load(hash: string, place: ImagePlace): Promise<ImageLoad>;
  /** Puts an image in the store. Where there is none it comes back with its
   * bytes, for the caller to keep in the document. */
  keep(file: File, place: ImagePlace): Promise<KeptImage>;
  /** keep, and in the document's images if it has to be. */
  add(file: File, place: ImagePlace): Promise<KeptImage>;
  /** Called when the document's own images change. */
  subscribe(listener: () => void): () => void;
  /** Tells the person something about their image. */
  report(message: string, description?: string): void;
}

/** What has been fetched. Kept apart from the library, which is made anew
 * when what the person may do changes. */
export type ImageCache = Map<string, string>;

export interface ImageLibraryOptions {
  client: TrustedStoreClient | null;
  /** The document as the store knows it; null when it is not in a workspace,
   * and in a workspace's own view. */
  docId: string | null;
  workspaceId: string | null;
  /** The document's own images; null in a workspace's own view. */
  images: ImagesStore | null;
  /** This person may change the text. */
  editable: boolean;
  prepare: PrepareImage;
  cache: ImageCache;
  report: ImageLibrary['report'];
}

export function createImageLibrary(options: ImageLibraryOptions): ImageLibrary {
  const { client, docId, workspaceId, images, editable, prepare, cache, report } = options;
  const loading = new Map<string, Promise<ImageLoad>>();

  const ofWorkspace: ImagesOf | null = workspaceId ? { workspaceId } : null;
  /** Where the store may have it, likeliest first. Text is copied between a
   * document and its tickets, so each is tried for the other's. */
  const placesFor = (place: ImagePlace): ImagesOf[] =>
    (place === 'workspace' ? [ofWorkspace, docId] : [docId, ofWorkspace]).filter(
      (of): of is ImagesOf => of !== null,
    );
  const ownerOf = (place: ImagePlace): ImagesOf | null =>
    place === 'workspace' ? ofWorkspace : (docId ?? (images ? null : ofWorkspace));

  // One hash is one image wherever it was found, so the cache needs no place.
  const peek = (hash: string) => images?.getSnapshot()[hash]?.dataUrl ?? cache.get(hash) ?? null;

  async function fetchImage(hash: string, place: ImagePlace): Promise<ImageLoad> {
    let offline = false;
    for (const of of client ? placesFor(place) : []) {
      try {
        const blob = await client!.getImage(of, hash);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = bytesToDataUrl(bytes, blob.type || 'image/png');
        cache.set(hash, dataUrl);
        return { ok: true, dataUrl };
      } catch (error) {
        if (error instanceof StoreClientError && error.reason === 'offline') offline = true;
      }
    }
    return offline
      ? { ok: false, reason: 'offline', message: 'The store cannot be reached' }
      : { ok: false, reason: 'missing', message: 'This image is not available here' };
  }

  const keep: ImageLibrary['keep'] = async (file, place) => {
    if (!editable) return { ok: false, message: 'You can view this but not change it.' };
    const owner = client ? ownerOf(place) : null;
    const name = file.name || 'image';
    const unusable = { ok: false, message: 'Choose a PNG, JPEG, WebP or GIF image.' } as const;
    if (owner) {
      const image = await prepare(file, MAX_STORED_IMAGE_BYTES);
      if (!image) return unusable;
      const id = await hashBytes(image.bytes);
      const { mimeType } = image;
      const size = image.bytes.length;
      try {
        await client!.putImage(
          owner,
          id,
          new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: mimeType }),
        );
        cache.set(id, bytesToDataUrl(image.bytes, mimeType));
        return { ok: true, media: { id, name, mimeType, size } };
      } catch (error) {
        const known = error instanceof StoreClientError ? error : null;
        if (known?.reason === 'too-large') {
          return {
            ok: false,
            message: `It is ${formatBytes(size)}, which is more than this store takes.`,
          };
        }
        // Out of reach, or a store from before it kept images: the document
        // can keep it. A ticket of the workspace has nowhere else.
        const absent = known?.status === 404 && known.reason === 'store-error';
        if (known?.reason !== 'offline' && !absent) {
          return { ok: false, message: known?.message ?? 'The store did not take it.' };
        }
        if (place === 'workspace' || !images) {
          return {
            ok: false,
            message: absent
              ? 'This store does not keep images yet.'
              : 'The store cannot be reached. Try again when it is back.',
          };
        }
      }
    } else if (place === 'workspace' || !images) {
      return { ok: false, message: 'The store cannot be reached. Try again when it is back.' };
    }

    const image = await prepare(file, MAX_DOCUMENT_IMAGE_BYTES);
    if (!image) return unusable;
    const size = image.bytes.length;
    if (size > MAX_DOCUMENT_IMAGE_BYTES) {
      return {
        ok: false,
        message: `It is ${formatBytes(size)}. Images kept in the document are limited to ${formatBytes(MAX_DOCUMENT_IMAGE_BYTES)}.`,
      };
    }
    const id = await hashBytes(image.bytes);
    const already = images.getSnapshot();
    const total = Object.values(already).reduce((sum, one) => sum + one.size, 0);
    if (!already[id] && total + size > MAX_DOCUMENT_IMAGES_BYTES) {
      return {
        ok: false,
        message: `This document already keeps ${formatBytes(total)} of images, and takes ${formatBytes(MAX_DOCUMENT_IMAGES_BYTES)}. Add it to a workspace to keep more.`,
      };
    }
    const { mimeType } = image;
    const dataUrl = bytesToDataUrl(image.bytes, mimeType);
    return { ok: true, media: { id, name, mimeType, size, dataUrl } };
  };

  return {
    canAdd: (place) => editable && (place === 'document' || ofWorkspace !== null),
    peek,
    load(hash, place) {
      const here = peek(hash);
      if (here) return Promise.resolve({ ok: true, dataUrl: here });
      const key = `${place}:${hash}`;
      let asked = loading.get(key);
      if (!asked) {
        asked = fetchImage(hash, place).finally(() => loading.delete(key));
        loading.set(key, asked);
      }
      return asked;
    },
    keep,
    async add(file, place) {
      const kept = await keep(file, place);
      if (kept.ok && kept.media.dataUrl) images?.add(kept.media as DocumentImage);
      return kept;
    },
    subscribe: (listener) => images?.subscribe(listener) ?? (() => {}),
    report,
  };
}
