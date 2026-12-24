/**
 * The images in documents and in workspaces' tickets, and the files attached
 * to them (docs/store-images.md). Here a file is an image like any other;
 * only the routes tell them apart.
 *
 * An image belongs to one owner: a document, or a workspace's work, by the
 * id of its log. It is addressed by the SHA-256 of its bytes, within that
 * owner: the same picture in two documents is kept twice, so that removing
 * one document can never break another.
 *
 * What is known about an image is a row. Its bytes are in the bucket when
 * there is one, and in PostgreSQL otherwise. The two cannot be written
 * together, so the order is what keeps them straight: bytes before the row,
 * and the row gone before the bytes. A failure leaves at worst bytes nobody
 * can reach, which `removeOrphans` clears.
 *
 * Rows go with their owner (a foreign key, in PostgreSQL), however it is
 * purged, so retention and legal holds apply to images without a word here.
 */
import type { Bucket } from './bucket.ts';

export interface ImageInfo {
  hash: string;
  mimeType: string;
  size: number;
}

export interface NewImage extends ImageInfo {
  bytes: Uint8Array;
  /** User id. */
  addedBy: string;
}

export interface ImageStore {
  /** Keeps it. One already there is left as it is. */
  put(ownerId: string, image: NewImage): Promise<void>;
  info(ownerId: string, hash: string): Promise<ImageInfo | null>;
  bytes(ownerId: string, hash: string): Promise<Uint8Array | null>;
  /** Removes bytes that belong to nothing any more; returns how many.
   * `ownerId` looks at one owner's only. */
  removeOrphans(options?: { ownerId?: string; now?: Date }): Promise<number>;
}

/** The rows, and the bytes when there is no bucket. */
export interface ImageRows {
  /** `bytes` is null when the bucket has them. */
  add(ownerId: string, image: Omit<NewImage, 'bytes'>, bytes: Uint8Array | null): Promise<void>;
  find(ownerId: string, hash: string): Promise<ImageInfo | null>;
  bytes(ownerId: string, hash: string): Promise<Uint8Array | null>;
  /** Which of these have a row, and which of their owners still exist. */
  known(
    images: readonly { ownerId: string; hash: string }[],
  ): Promise<{ images: ReadonlySet<string>; owners: ReadonlySet<string> }>;
}

const PREFIX = 'images/';
/** An upload writes its bytes before its row. Bytes younger than this may
 * be one still on its way. */
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

export const imageKey = (ownerId: string, hash: string) =>
  `${PREFIX}${encodeURIComponent(ownerId)}/${hash}`;
export const imageRef = (ownerId: string, hash: string) => `${hash}@${ownerId}`;

function parseKey(key: string): { ownerId: string; hash: string } | null {
  const [owner, hash, ...rest] = key.slice(PREFIX.length).split('/');
  if (!owner || !hash || rest.length > 0) return null;
  try {
    return { ownerId: decodeURIComponent(owner), hash };
  } catch {
    return null;
  }
}

export function createImageStore({
  rows,
  bucket,
}: {
  rows: ImageRows;
  bucket: Bucket | null;
}): ImageStore {
  return {
    async put(ownerId, { bytes, ...image }) {
      if (await rows.find(ownerId, image.hash)) return;
      await bucket?.put(imageKey(ownerId, image.hash), bytes, image.mimeType);
      await rows.add(ownerId, image, bucket ? null : bytes);
    },
    info: (ownerId, hash) => rows.find(ownerId, hash),
    async bytes(ownerId, hash) {
      // Either place: a store given a bucket later still has the ones from
      // before in PostgreSQL.
      const kept = await rows.bytes(ownerId, hash);
      return kept ?? (await bucket?.get(imageKey(ownerId, hash))) ?? null;
    },
    async removeOrphans({ ownerId: only, now = new Date() } = {}) {
      if (!bucket) return 0;
      let removed = 0;
      for await (const page of bucket.list(only === undefined ? PREFIX : imageKey(only, ''))) {
        const objects = page.flatMap((object) => {
          const parsed = parseKey(object.key);
          return parsed ? [{ ...object, ...parsed }] : [];
        });
        if (objects.length === 0) continue;
        const known = await rows.known(objects);
        for (const { key, ownerId, hash, modifiedAt } of objects) {
          if (known.images.has(imageRef(ownerId, hash))) continue;
          // An upload needs its owner to be there, so with the owner purged
          // there is nothing to wait for.
          const waiting = now.getTime() - modifiedAt.getTime() < ORPHAN_AGE_MS;
          if (waiting && known.owners.has(ownerId)) continue;
          await bucket.delete(key);
          removed++;
        }
      }
      return removed;
    },
  };
}

/** For tests, and for a store run without PostgreSQL. */
export function createMemoryImageRows(
  ownerExists: (ownerId: string) => Promise<boolean>,
): ImageRows {
  const rows = new Map<string, { info: ImageInfo; ownerId: string; bytes: Uint8Array | null }>();
  // PostgreSQL's foreign key, done by asking.
  const row = async (ownerId: string, hash: string) => {
    const found = rows.get(imageRef(ownerId, hash));
    if (found && !(await ownerExists(ownerId))) {
      for (const [ref, { ownerId: owner }] of rows) if (owner === ownerId) rows.delete(ref);
      return null;
    }
    return found ?? null;
  };
  return {
    async add(ownerId, { hash, mimeType, size }, bytes) {
      rows.set(imageRef(ownerId, hash), { info: { hash, mimeType, size }, ownerId, bytes });
    },
    find: async (ownerId, hash) => (await row(ownerId, hash))?.info ?? null,
    bytes: async (ownerId, hash) => (await row(ownerId, hash))?.bytes ?? null,
    async known(images) {
      const known = { images: new Set<string>(), owners: new Set<string>() };
      for (const { ownerId, hash } of images) {
        if (await ownerExists(ownerId)) known.owners.add(ownerId);
        if (await row(ownerId, hash)) known.images.add(imageRef(ownerId, hash));
      }
      return known;
    },
  };
}
