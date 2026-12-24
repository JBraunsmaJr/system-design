/**
 * Images kept in the document for demos.
 *
 * Where there is no store to keep it (docs/store-images.md) an image lives
 * inline in the document, so it is limited in size: every participant in a
 * session receives it, and it is written into every saved file.
 */
import { sha256Hex } from '../../crypto/contentHash.ts';
import type { DemoMedia } from './demoTypes.ts';

/** The largest image a document will take, in bytes. */
export const MAX_INLINE_IMAGE_BYTES = 1024 * 1024;

/** What the browser can draw and a document can safely carry. SVG is left
 * out: it can hold script and references to outside the file. */
export const INLINE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

/** What a demo can play. Whether a browser can play one of these depends on
 * what is inside it, and is found out by trying. */
export const VIDEO_TYPES = ['video/mp4', 'video/webm'] as const;

export type MediaRejection = 'not-an-image' | 'too-large' | 'unreadable';

export function describeMediaRejection(reason: MediaRejection): string {
  switch (reason) {
    case 'not-an-image':
      return 'Choose a PNG, JPEG, WebP or GIF image.';
    case 'too-large':
      return `Images are limited to ${formatBytes(MAX_INLINE_IMAGE_BYTES)} while they are kept in the document.`;
    case 'unreadable':
      return 'The image could not be read.';
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

/** Why an image of this type and size is refused, or null when it is not. */
export function checkInlineImage(mimeType: string, size: number): MediaRejection | null {
  if (!(INLINE_IMAGE_TYPES as readonly string[]).includes(mimeType)) return 'not-an-image';
  if (size > MAX_INLINE_IMAGE_BYTES) return 'too-large';
  return null;
}

/** Lowercase hex SHA-256: the address of a piece of media. */
export const hashBytes = sha256Hex;

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  // In chunks: spreading a large array into one call overflows the stack.
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** An image as the document keeps it, or the reason it cannot be kept. */
export async function createInlineMedia(
  name: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<
  { ok: true; media: DemoMedia & { dataUrl: string } } | { ok: false; reason: MediaRejection }
> {
  const rejection = checkInlineImage(mimeType, bytes.length);
  if (rejection) return { ok: false, reason: rejection };
  try {
    return {
      ok: true,
      media: {
        id: await hashBytes(bytes),
        name,
        mimeType,
        size: bytes.length,
        dataUrl: bytesToDataUrl(bytes, mimeType),
      },
    };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}
