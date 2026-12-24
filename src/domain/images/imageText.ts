/**
 * Images and attached files in text (docs/store-images.md).
 *
 * A description, a comment or a slide names an image it shows by the
 * SHA-256 of its bytes: `![name](image:<hash>)`. The text does not say where
 * the image is kept, so it stays right when the document is copied, saved to
 * a file or added to a workspace.
 *
 * A file of any other kind is attached the same way, as a link:
 * `[trace.zip](attachment:<hash> "2.3 MB")`.
 */

const SCHEME = 'image:';
const FILE_SCHEME = 'attachment:';
const HASH = /^[0-9a-f]{64}$/;
const HASHES = /\bimage:([0-9a-f]{64})\b/g;
const ATTACHED_HASHES = /\battachment:([0-9a-f]{64})\b/g;
const ATTACHED = /(?<!!)\[([^\]\n]*)\]\(attachment:([0-9a-f]{64})(?:[ \t]+"([^"\n]*)")?\)/g;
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

/** Every attached file `text` names, each once, in order. */
export function fileHashesIn(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(ATTACHED_HASHES), (match) => match[1]))];
}

/** Both: everything that has to go where the text goes. */
export const mediaHashesIn = (text: string): string[] => [
  ...new Set([...imageHashesIn(text), ...fileHashesIn(text)]),
];

/** The attached file an address names, or null. */
export function fileHashOf(address: string | undefined): string | null {
  if (!address?.startsWith(FILE_SCHEME)) return null;
  const hash = address.slice(FILE_SCHEME.length);
  return HASH.test(hash) ? hash : null;
}

/** What an attached file is called in the text: its name with its ending,
 * less anything Markdown or a #reference would read as its own. It is also
 * what the file is called when it is downloaded. */
export function attachedNameFrom(fileName: string): string {
  const name = fileName
    .replace(/[[\]()\\/`*~<>!#@|"&\s]+/g, ' ')
    .replace(/ (\.[^. ]{1,10})$/, '$1')
    // Underscores make text italic only at the edge of a word.
    .replace(/(^|[^\p{L}\p{N}_])_+|_+(?=$|[^\p{L}\p{N}_])/gu, '$1')
    .trim();
  if (name.length <= 80) return name || 'file';
  const ending = /\.[^. ]{1,10}$/.exec(name)?.[0] ?? '';
  return name.slice(0, 80 - ending.length).trim() + ending;
}

export const fileMarkdown = (name: string, hash: string, size: string): string =>
  `[${name}](${FILE_SCHEME}${hash} "${size}")`;

export type TextSegment = ImageTextSegment | { file: string; name: string; size: string };

/** imageSegments, cut where a file is attached as well. */
export function mediaSegments(text: string): TextSegment[] {
  return imageSegments(text).flatMap((part): TextSegment[] => {
    if (!('text' in part)) return [part];
    const segments: TextSegment[] = [];
    let from = 0;
    for (const match of part.text.matchAll(ATTACHED)) {
      if (match.index > from) segments.push({ text: part.text.slice(from, match.index) });
      segments.push({ file: match[2], name: match[1], size: match[3] ?? '' });
      from = match.index + match[0].length;
    }
    if (from < part.text.length) segments.push({ text: part.text.slice(from) });
    return segments;
  });
}

/** What an export has in place of an attached file: exports carry images
 * and no other files. */
export const attachedFileNote = (name: string): string => `${name || 'file'} (attached file)`;

/** `text` with each attached file as that. */
export const withFilesNoted = (text: string): string =>
  text.replace(ATTACHED, (_all, name: string) => attachedFileNote(name));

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
 * in the middle of an image or an attached file. */
export const excerptWithImageNames = (excerpt: string): string =>
  withImageNames(excerpt)
    .replace(/!\[([^\]\n]*)\]\([^)\s]*$/, '[$1]')
    .replace(ATTACHED, '[$1]')
    .replace(/\[([^\]\n]*)\]\(attachment:[^)\n]*$/, '[$1]');
