/**
 * Fetching the images an export shows before anything is written, so that
 * what leaves the editor has them in it.
 */
import type { ImageLibrary } from '../../collab/trusted/imageLibrary';
import {
  imageHashesIn,
  imageSegments,
  withFilesNoted,
  withImageNames,
  withImagesAs,
} from '../../domain/images/imageText';

export interface GatheredImages {
  /** Hash -> data URL. */
  found: Map<string, string>;
  /** The hashes of those that could not be had. */
  missing: string[];
}

/** How long an export waits for its images. A store that accepts a request
 * and never answers must not keep a file from being written. */
const PATIENCE_MS = 30_000;

export async function gatherImages(
  library: ImageLibrary | null,
  hashes: readonly string[],
  patienceMs = PATIENCE_MS,
): Promise<GatheredImages> {
  const found = new Map<string, string>();
  if (library && hashes.length > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, patienceMs);
    });
    const all = Promise.all(
      hashes.map(async (hash) => {
        const load = await library.load(hash, 'document');
        if (load.ok) found.set(hash, load.dataUrl);
      }),
    );
    await Promise.race([all, enough]);
    clearTimeout(timer);
  }
  // Copied: one that arrives late must not change what was given.
  const here = new Map(found);
  return { found: here, missing: hashes.filter((hash) => !here.has(hash)) };
}

/** Says which images an export would be without, and asks whether to go on. */
export function goOnWithoutImages(names: readonly string[]): boolean {
  if (names.length === 0) return true;
  const listed = names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '');
  return window.confirm(
    `${names.length === 1 ? 'One image' : `${names.length} images`} could not be fetched: ${listed}.\n\nOK exports with only the name in its place. Cancel to stop.`,
  );
}

/** What `text` calls the images in `hashes`. */
export function imageNames(text: string, hashes: readonly string[]): string[] {
  const names = new Map<string, string>();
  for (const part of imageSegments(text)) {
    if ('image' in part && !names.has(part.image)) names.set(part.image, part.name);
  }
  return hashes.map((hash) => names.get(hash) || 'image');
}

/** Markdown with its images written in and its attached files only named, for downloadMarkdown to embed or to
 * take out into files. Null when the person would rather stop. */
export const fillMarkdownImages =
  (library: ImageLibrary | null) =>
  async (text: string): Promise<string | null> => {
    const markdown = withFilesNoted(text);
    const hashes = imageHashesIn(markdown);
    if (hashes.length === 0) return markdown;
    const { found, missing } = await gatherImages(library, hashes);
    if (!goOnWithoutImages(imageNames(markdown, missing))) return null;
    return withImageNames(
      withImagesAs(markdown, (name, hash) => {
        const dataUrl = found.get(hash);
        return dataUrl ? `![${name}](${dataUrl})` : `![${name}](image:${hash})`;
      }),
    );
  };
