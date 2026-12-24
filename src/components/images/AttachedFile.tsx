import { type ReactNode, useState } from 'react';
import { Paperclip } from 'lucide-react';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { downloadFile } from '../../common/utils/download';
import { useImages } from './imagesContext';

/**
 * A file attached to the text: its name and size, and a click downloads it.
 * It is fetched only then, with the person's session, and is never opened
 * here, whatever is in it.
 */
export function AttachedFile({
  hash,
  name,
  size,
  place = 'document',
  children,
}: {
  hash: string;
  /** What it is called when it is downloaded. */
  name: string;
  size?: string;
  place?: ImagePlace;
  /** How the name is shown, where it is not plain text. */
  children?: ReactNode;
}) {
  const images = useImages();
  const [fetching, setFetching] = useState(false);
  const download = async () => {
    if (!images || fetching) return;
    setFetching(true);
    const load = await images.loadFile(hash, place).catch(() => ({
      ok: false as const,
      message: 'The file could not be read.',
    }));
    setFetching(false);
    if (load.ok) downloadFile(load.blob, name || 'file');
    else images.report(`${name || 'The file'} was not downloaded`, load.message);
  };
  return (
    <button
      type="button"
      className="attached-file"
      onClick={(event) => {
        event.stopPropagation();
        void download();
      }}
      // Around text that is edited with a double click.
      onDoubleClick={(event) => event.stopPropagation()}
      disabled={!images}
      title={`Download ${name}`}
    >
      <Paperclip size={12} aria-hidden="true" />
      <span className="attached-file__name">{children ?? name}</span>
      {(fetching || size) && (
        <span className="attached-file__size">{fetching ? 'Downloading…' : size}</span>
      )}
    </button>
  );
}
