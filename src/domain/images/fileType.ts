/**
 * What a file is by how it begins, whatever it is called.
 */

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

/** The same for videos a browser may play. */
export function videoTypeOf(bytes: Uint8Array): string | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 4) === '\x1a\x45\xdf\xa3') return text(0, 64).includes('webm') ? 'video/webm' : null;
  // HEIC, AVIF and M4A audio are the same container, and are not videos.
  if (text(4, 8) !== 'ftyp' || /^(hei|hev|mif|msf|avi|M4A|M4B)/.test(text(8, 12))) return null;
  return 'video/mp4';
}

export const fileTypeOf = (bytes: Uint8Array): string =>
  imageTypeOf(bytes) ?? videoTypeOf(bytes) ?? 'application/octet-stream';
