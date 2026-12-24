/**
 * A saved document with its images (docs/store-images.md): one `.json` with
 * them written in, or a zip of the `.json` and an `images` folder. Either
 * opens again anywhere, with no store and nobody signed in.
 *
 * In the zip, an image's entry in the document says which file it is
 * (`file`) in place of its bytes. The text names images by hash either way.
 */
import type { DiagramFile } from '../canvas/serialization.ts';
import { bytesToDataUrl, hashBytes } from '../demos/demoMedia.ts';
import { imageHashesIn, imageSegments } from '../images/imageText.ts';
import { sanitizeFileName } from '../../common/utils/string.ts';

/** The images a file shows and does not carry: the ones a store has. */
export function imagesNotIn(file: DiagramFile): string[] {
  const { images = {}, demoMedia = {}, ...contents } = file;
  const inText = imageHashesIn(JSON.stringify(contents)).filter((hash) => !images[hash]);
  const inDemos = Object.values(demoMedia)
    .filter((media) => !media.dataUrl)
    .map((media) => media.id);
  return [...new Set([...inText, ...inDemos])];
}

export const hasImages = (file: DiagramFile): boolean =>
  Object.keys(file.images ?? {}).length > 0 ||
  Object.values(file.demoMedia ?? {}).some((media) => media.dataUrl);

const typeOf = (dataUrl: string) => /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/png';
/** The bytes behind a base64 data URL, without decoding it. */
const sizeOf = (dataUrl: string) => {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((base64.length * 3) / 4) - (/=*$/.exec(base64)?.[0].length ?? 0);
};

/** `file` carrying the images in `found` (hash -> data URL) that it shows. */
export function withImages(file: DiagramFile, found: ReadonlyMap<string, string>): DiagramFile {
  if (found.size === 0) return file;
  const { images = {}, demoMedia, ...contents } = file;
  const all = { ...images };
  for (const hash of imageHashesIn(JSON.stringify(contents))) {
    const dataUrl = found.get(hash);
    if (!dataUrl || all[hash]) continue;
    all[hash] = {
      id: hash,
      name: 'image',
      mimeType: typeOf(dataUrl),
      size: sizeOf(dataUrl),
      dataUrl,
    };
  }
  return {
    ...file,
    ...(Object.keys(all).length > 0 ? { images: all } : {}),
    ...(demoMedia
      ? {
          demoMedia: Object.fromEntries(
            Object.entries(demoMedia).map(([id, media]) => {
              const dataUrl = media.dataUrl ?? found.get(id);
              return [id, dataUrl ? { ...media, dataUrl } : media];
            }),
          ),
        }
      : {}),
  };
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const bytesOf = (dataUrl: string) =>
  Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0));

/** What the text calls each image, for naming its file. */
function namesIn(value: unknown, names = new Map<string, string>()): Map<string, string> {
  if (typeof value === 'string') {
    if (value.includes('](image:')) {
      for (const part of imageSegments(value)) {
        if ('image' in part && !names.has(part.image)) names.set(part.image, part.name);
      }
    }
  } else if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) namesIn(inner, names);
  }
  return names;
}

/** The zip: everything in one folder, so that unpacking it scatters nothing. */
export async function zipSavedFile(file: DiagramFile, name: string): Promise<Uint8Array> {
  const { strToU8, zipSync } = await import('fflate');
  const { images = {}, demoMedia = {}, ...contents } = file;
  const names = namesIn(contents);
  const files = new Map<string, Uint8Array>();
  const pathOf = new Map<string, string>();
  const taken = new Set<string>();
  const filed = (entries: DiagramFile['demoMedia'] & object) =>
    Object.fromEntries(
      Object.entries(entries).map(([hash, { dataUrl, ...rest }]) => {
        if (!dataUrl) return [hash, rest];
        let path = pathOf.get(hash);
        if (!path) {
          const base = sanitizeFileName(
            (names.get(hash) ?? rest.name.replace(/\.[a-z0-9]{1,5}$/i, '')).slice(0, 60),
            'image',
          );
          const extension = EXTENSIONS[rest.mimeType] ?? 'png';
          path = `images/${base}.${extension}`;
          for (let n = 2; taken.has(path); n++) path = `images/${base}-${n}.${extension}`;
          taken.add(path);
          pathOf.set(hash, path);
          files.set(path, bytesOf(dataUrl));
        }
        return [hash, { ...rest, file: path }];
      }),
    );
  const json = JSON.stringify(
    {
      ...file,
      ...(file.images ? { images: filed(images) } : {}),
      ...(file.demoMedia ? { demoMedia: filed(demoMedia) } : {}),
    },
    null,
    2,
  );
  return zipSync({
    [`${name}/${name}.json`]: [strToU8(json), { level: 6 }],
    // Stored, not deflated: images are already compressed.
    ...Object.fromEntries(
      [...files].map(([path, bytes]) => [`${name}/${path}`, [bytes, { level: 0 }] as const]),
    ),
  } as Parameters<typeof zipSync>[0]);
}

const isZip = (bytes: Uint8Array) =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/**
 * The document's JSON from a saved file, zip or not. A zip's images are put
 * back into it; one that is missing or is not the image it is said to be is
 * left out, and shows as not available.
 */
export async function readSavedFile(bytes: Uint8Array): Promise<string> {
  if (!isZip(bytes)) return new TextDecoder().decode(bytes);
  const { strFromU8, unzipSync } = await import('fflate');
  const entries = unzipSync(bytes, {
    filter: ({ name }) =>
      !name.startsWith('__MACOSX/') && (/\.json$/i.test(name) || /(^|\/)images\/[^/]+$/.test(name)),
  });
  // The document is the .json nearest the top.
  const depth = (path: string) => path.split('/').length;
  const [path] = Object.keys(entries)
    .filter((name) => /\.json$/i.test(name))
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  if (!path) throw new Error('The zip has no document in it.');
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  const file = JSON.parse(strFromU8(entries[path])) as Record<string, unknown>;
  for (const key of ['images', 'demoMedia']) {
    const list = file[key];
    if (!list || typeof list !== 'object') continue;
    for (const [hash, entry] of Object.entries(list as Record<string, Record<string, unknown>>)) {
      if (typeof entry?.file !== 'string') continue;
      const image = entries[folder + entry.file];
      const type = EXTENSIONS[String(entry.mimeType)] ? String(entry.mimeType) : 'image/png';
      if (image && (await hashBytes(image)) === hash) entry.dataUrl = bytesToDataUrl(image, type);
      delete entry.file;
    }
  }
  return JSON.stringify(file);
}
