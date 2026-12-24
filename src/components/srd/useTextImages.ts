import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RequirementsDocument } from '../../domain/requirements/requirementsTypes';
import type { SrdTextImage } from '../../domain/srd/srdTypes';
import { imageHashesIn } from '../../domain/images/imageText';
import { gatherImages, imageNames } from '../images/gatherImages';
import { useImages } from '../images/imagesContext';

export type SrdTextImages = Record<string, SrdTextImage>;

const NONE: SrdTextImages = {};

/** An image as the PDF library can draw it. It knows PNG and JPEG only;
 * anything else is drawn again as a JPEG on the page's white. */
async function forPdf(dataUrl: string): Promise<SrdTextImage | null> {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    return null;
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (/^data:image\/(png|jpeg)[;,]/.test(dataUrl)) return { dataUrl, width, height };
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.92), width, height };
}

/**
 * The images the SRD's text shows, ready for its PDF. The preview is drawn
 * without them until they are here; an export waits for `gather`.
 */
export function useTextImages(requirements: RequirementsDocument, description: string | undefined) {
  const library = useImages();
  const text = useMemo(
    () => [description ?? '', ...requirements.items.map((item) => item.body)].join('\n'),
    [requirements.items, description],
  );
  // As one string, so that typing elsewhere in the text gathers nothing.
  const wanted = useMemo(() => imageHashesIn(text).join(' '), [text]);
  const [made] = useState(() => new Map<string, SrdTextImage>());

  const gather = useCallback(async () => {
    const hashes = wanted ? wanted.split(' ') : [];
    const { found, missing } = await gatherImages(
      library,
      hashes.filter((hash) => !made.has(hash)),
    );
    for (const [hash, dataUrl] of found) {
      const image = await forPdf(dataUrl);
      if (image) made.set(hash, image);
      else missing.push(hash);
    }
    const images: SrdTextImages = {};
    for (const hash of hashes) {
      const image = made.get(hash);
      if (image) images[hash] = image;
    }
    return { images, missing };
  }, [library, wanted, made]);

  const [shown, setShown] = useState<SrdTextImages>(NONE);
  useEffect(() => {
    let stale = false;
    void gather().then(({ images }) => {
      if (stale) return;
      const same = (before: SrdTextImages) =>
        Object.keys(before).sort().join() === Object.keys(images).sort().join();
      setShown((before) => (same(before) ? before : images));
    });
    return () => {
      stale = true;
    };
  }, [gather]);

  return {
    /** Those ready now, for the preview. */
    shown,
    gather,
    namesOf: (hashes: readonly string[]) => imageNames(text, hashes),
  };
}
