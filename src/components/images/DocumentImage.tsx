import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { ImageLoad, ImagePlace } from '../../collab/trusted/imageLibrary';
import { useImages } from './imagesContext';

/** How long after the store could not be reached it is asked again. */
const RETRY_MS = 15_000;

/**
 * An image the text shows, fetched with the person's session or read from
 * the document. One that cannot be had shows its name and why.
 */
export function DocumentImage({
  hash,
  name,
  place = 'document',
}: {
  hash: string;
  name: string;
  place?: ImagePlace;
}) {
  const images = useImages();
  const [answer, setAnswer] = useState<{ hash: string; load: ImageLoad } | null>(null);
  const current = answer?.hash === hash ? answer.load : null;
  const dataUrl = images?.peek(hash, place) ?? (current?.ok ? current.dataUrl : null);
  const isHere = dataUrl !== null;

  useEffect(() => {
    if (!images || isHere) return;
    let gone = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(retry);
      void images.load(hash, place).then((load) => {
        if (gone) return;
        setAnswer({ hash, load });
        if (!load.ok && load.reason === 'offline') retry = setTimeout(look, RETRY_MS);
      });
    };
    look();
    // It may be on its way from someone else in the session.
    const stop = images.subscribe(look);
    return () => {
      gone = true;
      clearTimeout(retry);
      stop();
    };
  }, [images, hash, place, isHere]);

  if (dataUrl) {
    return <img className="document-image" src={dataUrl} alt={name} draggable={false} />;
  }
  const failed = images === null || (current !== null && !current.ok);
  return (
    <span
      className={`document-image document-image--absent${failed ? '' : ' is-loading'}`}
      role="img"
      aria-label={failed ? `${name}: not available` : `${name}: loading`}
    >
      <ImageOff size={14} aria-hidden="true" />
      <span className="document-image__name">{name || 'image'}</span>
      <span>
        {failed
          ? current && !current.ok
            ? current.message
            : 'This image is not available here'
          : 'Loading…'}
      </span>
    </span>
  );
}
