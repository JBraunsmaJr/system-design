import { createContext, useContext, useMemo, useState } from 'react';
import {
  createImageLibrary,
  type ImageCache,
  type ImageLibrary,
  type ImageLibraryOptions,
  type ImagePlace,
} from '../../collab/trusted/imageLibrary';
import type { ToastType } from '../../common/components/toast/Toast';
import { prepareImage } from './prepareImage';

/** Where the images in the text on screen are found, and new ones kept. Null
 * where there are none to find. */
export const ImagesContext = createContext<ImageLibrary | null>(null);

export const useImages = (): ImageLibrary | null => useContext(ImagesContext);

/** Whose images an item's text shows: a workspace ticket's are kept with the
 * workspace, wherever the ticket is read. */
export const imagePlaceOf = (item: { workspace?: unknown }): ImagePlace =>
  item.workspace ? 'workspace' : 'document';

/** The library for a document or a workspace's view. Its identity is stable
 * while what it was given is. */
export function useImageLibrary({
  client,
  docId,
  workspaceId,
  images,
  editable,
  showToast,
}: Pick<ImageLibraryOptions, 'client' | 'docId' | 'workspaceId' | 'images' | 'editable'> & {
  showToast: (message: string, type?: ToastType, description?: string) => void;
}): ImageLibrary {
  const [cache] = useState<ImageCache>(() => new Map());
  return useMemo(
    () =>
      createImageLibrary({
        client,
        docId,
        workspaceId,
        images,
        editable,
        cache,
        prepare: prepareImage,
        report: (message, description) => showToast(message, 'error', description),
      }),
    [client, docId, workspaceId, images, editable, cache, showToast],
  );
}
