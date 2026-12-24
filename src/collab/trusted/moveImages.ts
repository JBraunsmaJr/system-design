/**
 * Images and attached files following the text they are in (docs/store-images.md): a ticket moved to
 * its workspace, and a document that has joined one.
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import { DEMO_MEDIA_MAP } from '../stores/yjsDemosStore.ts';
import { IMAGES_MAP } from '../stores/yjsImagesStore.ts';
import { bytesToDataUrl, INLINE_IMAGE_TYPES } from '../../domain/demos/demoMedia.ts';
import { type DemoMedia, parseDemoMedia } from '../../domain/demos/demoTypes.ts';
import type { ImagesOf, TrustedStoreClient } from './trustedStoreClient.ts';

type Client = Pick<TrustedStoreClient, 'putImage' | 'putFile' | 'copyImage'>;

/** Sends one the document keeps, as the image or the file it is. */
async function send(client: Client, to: ImagesOf, hash: string, dataUrl: string): Promise<void> {
  const blob = blobOfDataUrl(dataUrl);
  if ((INLINE_IMAGE_TYPES as readonly string[]).includes(blob.type)) {
    await client.putImage(to, hash, blob);
  } else {
    await client.putFile(to, hash, blob);
  }
}

/** The bytes in a data URL, without the network: a content policy may keep
 * fetch() from reading one. */
export function blobOfDataUrl(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',', 2);
  const type = /^data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
  return new Blob([Uint8Array.from(atob(body), (char) => char.charCodeAt(0))], { type });
}

/**
 * Gives a workspace's tickets the images `hashes` names, from the document
 * they were in. One the document does not have either is passed over: the
 * text has lost nothing by moving. Anything else that goes wrong is thrown,
 * so that the ticket stays where its images are.
 */
export async function copyImagesToWorkspace(
  client: Client,
  doc: Y.Doc,
  docId: string,
  workspaceId: string,
  hashes: readonly string[],
): Promise<void> {
  const own = doc.getMap<unknown>(IMAGES_MAP);
  const to: ImagesOf = { workspaceId };
  for (const hash of hashes) {
    const image = parseDemoMedia(own.get(hash));
    if (image?.dataUrl) {
      await send(client, to, hash, image.dataUrl);
      continue;
    }
    try {
      await client.copyImage(to, docId, hash);
    } catch (error) {
      if (!(error instanceof StoreClientError && error.status === 404)) throw error;
    }
  }
}

/**
 * The images in `hashes` that the store has for a document, for a copy kept
 * in this browser. What cannot be had is left out: the copy names it still.
 */
export async function fetchStoredImages(
  client: Pick<TrustedStoreClient, 'findDocument' | 'getImage'>,
  docId: string,
  hashes: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const document = await client.findDocument(docId).catch(() => null);
  if (!document) return found;
  const places: ImagesOf[] = [docId, { workspaceId: document.workspaceId }];
  await Promise.all(
    hashes.map(async (hash) => {
      for (const place of places) {
        const blob = await client.getImage(place, hash).catch(() => null);
        if (!blob) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        found.set(hash, bytesToDataUrl(bytes, blob.type || 'image/png'));
        return;
      }
    }),
  );
  return found;
}

/**
 * Moves the images a document keeps itself to the store, now that it is in a
 * workspace. Its text names them by hash and does not change. Each is taken
 * out of the document only once the store has it, so stopping halfway loses
 * nothing; the rest are moved next time. Returns how many were moved.
 *
 * Not an undo step: nothing that anyone sees changes.
 */
export async function moveImagesToStore(
  client: Client,
  doc: Y.Doc,
  docId: string,
  stopped: () => boolean = () => false,
): Promise<number> {
  let moved = 0;
  const images = doc.getMap<unknown>(IMAGES_MAP);
  const media = doc.getMap<unknown>(DEMO_MEDIA_MAP);
  const sent = async (image: DemoMedia | null, key: string) => {
    if (stopped() || !image?.dataUrl || image.id !== key) return false;
    try {
      await send(client, docId, key, image.dataUrl);
    } catch (error) {
      const reason = error instanceof StoreClientError ? error.reason : null;
      // Out of reach or signed out: none of the others would go either.
      if (reason === 'offline' || reason === 'unauthenticated') throw error;
      return false;
    }
    if (stopped()) return false;
    moved++;
    return true;
  };
  try {
    for (const key of [...images.keys()]) {
      if (await sent(parseDemoMedia(images.get(key)), key)) images.delete(key);
    }
    for (const key of [...media.keys()]) {
      const image = parseDemoMedia(media.get(key));
      if (!(await sent(image, key)) || !media.has(key)) continue;
      const { dataUrl: _moved, ...rest } = image!;
      void _moved;
      media.set(key, rest);
    }
  } catch {
    // The rest go when the store is back.
  }
  return moved;
}
