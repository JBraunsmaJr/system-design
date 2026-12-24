/**
 * Images in text (docs/store-images.md).
 *
 * A description, a comment or a slide names an image it shows by the
 * SHA-256 of its bytes: `![name](image:<hash>)`. The text does not say where
 * the image is kept, so it stays right when the document is copied, saved to
 * a file or added to a workspace.
 */

const SCHEME = 'image:';
const HASH = /^[0-9a-f]{64}$/;
const HASHES = /\bimage:([0-9a-f]{64})\b/g;
const IN_MARKDOWN = /!\[([^\]\n]*)\]\(image:([0-9a-f]{64})\)/g;

/** The image an address names, or null when it is any other address. */
export function imageHashOf(address: string | undefined): string | null {
  if (!address?.startsWith(SCHEME)) return null;
  const hash = address.slice(SCHEME.length);
  return HASH.test(hash) ? hash : null;
}

/** What an image is called in the text: its file's name, less the ending and
 * anything Markdown or a #reference would read as its own. */
export function imageNameFrom(fileName: string): string {
  const name = fileName
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[[\]()\\`*_~<>!#@|\s]+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
  return name || 'image';
}

export const imageMarkdown = (name: string, hash: string): string => `![${name}](${SCHEME}${hash})`;

/** Every image `text` names, each once, in order. Text can be anything that
 * holds Markdown, a document written out as JSON included. */
export function imageHashesIn(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(HASHES), (match) => match[1]))];
}

export type ImageTextSegment = { text: string } | { image: string; name: string };

/** `text` cut where it shows an image, for text that is not Markdown
 * otherwise: comments. */
export function imageSegments(text: string): ImageTextSegment[] {
  const segments: ImageTextSegment[] = [];
  let from = 0;
  for (const match of text.matchAll(IN_MARKDOWN)) {
    if (match.index > from) segments.push({ text: text.slice(from, match.index) });
    segments.push({ image: match[2], name: match[1] });
    from = match.index + match[0].length;
  }
  if (from < text.length) segments.push({ text: text.slice(from) });
  return segments;
}

/** `text` with each image replaced by what `write` gives for it. */
export function withImagesAs(text: string, write: (name: string, hash: string) => string): string {
  return text.replace(IN_MARKDOWN, (_all, name: string, hash: string) => write(name, hash));
}

/** `text` with each image as its name in brackets, where none can be drawn. */
export const withImageNames = (text: string): string =>
  withImagesAs(text, (name) => `[${name || 'image'}]`);

/** The same for the beginning of a longer text, which may have been cut off
 * in the middle of an image. */
export const excerptWithImageNames = (excerpt: string): string =>
  withImageNames(excerpt).replace(/!\[([^\]\n]*)\]\([^)\s]*$/, '[$1]');
