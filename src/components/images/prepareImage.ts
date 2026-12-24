import type { PreparedImage, PrepareImage } from '../../collab/trusted/imageLibrary';

/** The most pixels an image has on its longer side. */
const MAX_SIDE = 2560;
/** Tried in turn until the image is small enough. */
const ATTEMPTS = [
  { side: MAX_SIDE, quality: 0.9 },
  { side: 1600, quality: 0.8 },
  { side: 1200, quality: 0.7 },
];

/** What an image is by how it begins, whatever its file is called. The store
 * decides the same way (store/src/v2/imageRoutes.ts). */
export function imageTypeOf(bytes: Uint8Array): string | null {
  const starts = (at: number, text: string) =>
    [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
  if (starts(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (starts(0, 'RIFF') && starts(8, 'WEBP')) return 'image/webp';
  if (starts(0, 'GIF87a') || starts(0, 'GIF89a')) return 'image/gif';
  return null;
}

async function drawnAt(bitmap: ImageBitmap, side: number, quality: number) {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  // A browser that cannot write WebP gives a PNG instead, which is as good.
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', quality),
  );
  if (!blob) return null;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type };
}

/**
 * An image as it is kept: at most 2560 pixels on its longer side, as WebP
 * where that is smaller, and smaller still if it has to be. A GIF is left as
 * it is, since it may be animated.
 */
export const prepareImage: PrepareImage = async (file, maxBytes) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = imageTypeOf(bytes);
  if (!mimeType) return null;
  const original: PreparedImage = { bytes, mimeType };
  if (mimeType === 'image/gif') return original;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }));
  } catch {
    // It begins like an image and is not one.
    return null;
  }
  try {
    const fits = Math.max(bitmap.width, bitmap.height) <= MAX_SIDE;
    let best: PreparedImage | null = fits ? original : null;
    for (const { side, quality } of ATTEMPTS) {
      const drawn = await drawnAt(bitmap, side, quality);
      if (drawn && (!best || drawn.bytes.length < best.bytes.length)) best = drawn;
      if (best && best.bytes.length <= maxBytes) break;
    }
    return best ?? original;
  } finally {
    bitmap.close();
  }
};
