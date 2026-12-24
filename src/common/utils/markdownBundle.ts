/**
 * Markdown with pictures, as something to open and read: a zip of the text
 * and an `images` folder beside it, or one file with the pictures embedded
 * in the text. The person exporting chooses. Embedded, a picture is hundreds
 * of kilobytes on one line, which few editors take well and some viewers do
 * not show, but there is only one file to send.
 *
 * Without pictures it stays a single Markdown file.
 */
import { downloadFile } from './download.ts';
import { sanitizeFileName } from './string.ts';

export interface BundledImage {
  /** Relative to the Markdown file, as the text links to it. */
  path: string;
  bytes: Uint8Array;
}

/** Where an export's pictures go. */
export type MarkdownImages = 'zip' | 'embedded';
/** Asks which. Null is not to export after all. */
export type ChooseMarkdownImages = () => Promise<MarkdownImages | null>;

export interface MarkdownBundle {
  markdown: string;
  images: BundledImage[];
}

const EXTENSIONS: Readonly<Record<string, string>> = { jpeg: 'jpg', 'svg+xml': 'svg' };
const EMBEDDED =
  /!\[([^\]\n]*)\]\((data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+))((?:\s+"[^"\n]*")?)\)/g;
/** An opening or closing code fence. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const MAX_NAME = 60;

function decode(base64: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Takes the pictures embedded in `markdown` out into files, named after what
 * the text calls them. One used twice is one file. Code blocks are left as
 * they are, and so is a picture that cannot be read.
 */
export function extractImages(markdown: string): MarkdownBundle {
  const images: BundledImage[] = [];
  const pathByUri = new Map<string, string>();
  const taken = new Set<string>();

  const fileFor = (alt: string, uri: string, type: string, base64: string): string | null => {
    const known = pathByUri.get(uri);
    if (known) return known;
    const bytes = decode(base64);
    if (!bytes) return null;
    const name = sanitizeFileName(alt.slice(0, MAX_NAME), 'image');
    const extension = EXTENSIONS[type] ?? type;
    let path = `images/${name}.${extension}`;
    for (let n = 2; taken.has(path); n++) path = `images/${name}-${n}.${extension}`;
    taken.add(path);
    pathByUri.set(uri, path);
    images.push({ path, bytes });
    return path;
  };

  let fence: string | null = null;
  const lines = markdown.split('\n').map((line) => {
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      // Closed by at least as many of the same mark, with nothing after.
      if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
      return line;
    }
    if (mark) {
      fence = mark;
      return line;
    }
    if (!line.includes('data:image/')) return line;
    return line.replace(
      EMBEDDED,
      (whole, alt: string, uri: string, type: string, base64: string, title: string) => {
        const path = fileFor(alt, uri, type, base64);
        return path ? `![${alt}](${path}${title})` : whole;
      },
    );
  });
  return { markdown: lines.join('\n'), images };
}

/** The zip: everything in one folder, so that unpacking it scatters nothing. */
export async function zipMarkdown(bundle: MarkdownBundle, name: string): Promise<Uint8Array> {
  const { strToU8, zipSync } = await import('fflate');
  return zipSync({
    [`${name}/${name}.md`]: [strToU8(bundle.markdown), { level: 6 }],
    // Stored, not deflated: pictures are already compressed.
    ...Object.fromEntries(
      bundle.images.map((image) => [`${name}/${image.path}`, [image.bytes, { level: 0 }] as const]),
    ),
  } as Parameters<typeof zipSync>[0]);
}

/** Writes in the images the text only names. Null is not to export after all. */
export type FillMarkdownImages = (markdown: string) => Promise<string | null>;

/** Downloads `name`.md or, when it has pictures and that is the choice,
 * `name`.zip. Asks only when there are pictures. */
export async function downloadMarkdown(
  markdown: string,
  name: string,
  choose: ChooseMarkdownImages,
  fill: FillMarkdownImages = async (text) => text,
): Promise<void> {
  const filled = await fill(markdown);
  if (filled === null) return;
  const bundle = extractImages(filled);
  const choice = bundle.images.length === 0 ? 'embedded' : await choose();
  if (choice === null) return;
  if (choice === 'embedded') {
    downloadFile(filled, `${name}.md`, 'text/markdown;charset=utf-8');
    return;
  }
  const zip = await zipMarkdown(bundle, name);
  downloadFile(
    new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    `${name}.zip`,
  );
}
