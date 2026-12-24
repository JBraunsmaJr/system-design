import {
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { ImagePlace } from '../../collab/trusted/imageLibrary';
import { formatBytes, INLINE_IMAGE_TYPES } from '../../domain/demos/demoMedia';
import {
  attachedNameFrom,
  fileMarkdown,
  imageMarkdown,
  imageNameFrom,
} from '../../domain/images/imageText';
import { FilePicker } from './FilePicker';
import { useImages } from './imagesContext';

export interface AddImages {
  /** Whether images can be added here at all. */
  enabled: boolean;
  /** Whether files of other kinds can be attached as well. */
  filesEnabled: boolean;
  /** One is being prepared or sent. */
  adding: boolean;
  /** Opens the file picker, for images to show. */
  choose(): void;
  /** Opens it for files to attach, images too: as they are, to download. */
  chooseFiles(): void;
  /**
   * Call when the textarea loses the focus, with what that ends. Choosing a
   * file takes the focus, and so may anything clicked while an image is on
   * its way; it is then done once the image is in the text.
   */
  whenDone(done: () => void): void;
  /** For the textarea. */
  textareaProps: {
    onPaste(event: ClipboardEvent<HTMLTextAreaElement>): void;
    onDragOver(event: DragEvent<HTMLTextAreaElement>): void;
    onDrop(event: DragEvent<HTMLTextAreaElement>): void;
  };
  /** The file input. Render it once, anywhere beside the textarea. */
  input: ReactNode;
}

/**
 * Pasting, dropping and choosing images and other files in a textarea of
 * Markdown. An image is shown and any other file attached. It
 * is kept first and the text changed after, so nobody ever sees text that
 * shows an image which is not there yet.
 */
export function useAddImages({
  textareaRef,
  value,
  onChange,
  place = 'document',
  files: filesAllowed = true,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  place?: ImagePlace;
  /** Off where the text is shown to an audience: a slide. */
  files?: boolean;
}): AddImages {
  const images = useImages();
  const enabled = images?.canAdd(place) ?? false;
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const busy = useRef(false);
  const choosing = useRef(false);
  const done = useRef<(() => void) | null>(null);

  // The text as it is when the image has arrived, not as it was when added.
  const latest = useRef({ value, onChange });
  useLayoutEffect(() => {
    latest.current = { value, onChange };
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Ends what a lost focus should have ended, unless it came back. */
  const settle = () => {
    const end = done.current;
    done.current = null;
    if (end && document.activeElement !== textareaRef.current) end();
  };

  const add = async (files: readonly File[], attach = false) => {
    if (!images || files.length === 0) return;
    if (busy.current) {
      images.report('Another file is still being added', 'Add this one once it is done.');
      return;
    }
    busy.current = true;
    setAdding(true);
    const added: string[] = [];
    try {
      for (const file of files) {
        const asImage = !attach && (INLINE_IMAGE_TYPES as readonly string[]).includes(file.type);
        if (!asImage && !filesAllowed) {
          images.report(
            `${file.name || 'The file'} was not added`,
            'Only PNG, JPEG, WebP and GIF images can be shown here.',
          );
          continue;
        }
        const kept = await (asImage ? images.add(file, place) : images.attach(file, place)).catch(
          () => ({ ok: false as const, message: 'It could not be read.' }),
        );
        if (!kept.ok) {
          images.report(`${file.name || 'The file'} was not added`, kept.message);
        } else if (asImage) {
          added.push(imageMarkdown(imageNameFrom(file.name), kept.media.id));
        } else {
          const { id, size } = kept.media;
          added.push(fileMarkdown(attachedNameFrom(file.name), id, formatBytes(size)));
        }
      }
    } finally {
      busy.current = false;
    }
    if (!mounted.current) {
      if (added.length > 0) {
        images.report('The file was not added', 'The text was closed before it had arrived.');
      }
      return;
    }
    setAdding(false);
    if (added.length > 0) {
      const { value: text, onChange: change } = latest.current;
      const textarea = textareaRef.current;
      const from = Math.min(textarea?.selectionStart ?? text.length, text.length);
      const to = Math.min(textarea?.selectionEnd ?? from, text.length);
      const inserted = added.join('\n');
      change(text.slice(0, from) + inserted + text.slice(to));
      const caret = from + inserted.length;
      requestAnimationFrame(() => {
        if (done.current === null) textarea?.focus();
        textarea?.setSelectionRange(caret, caret);
        settle();
      });
    } else {
      settle();
    }
  };

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

  const onPick = (files: File[] | null, attach: boolean) => {
    choosing.current = false;
    // The picker took the focus; nobody left the text.
    done.current = null;
    textareaRef.current?.focus();
    if (files) void add(files, attach);
  };

  return {
    enabled,
    filesEnabled: enabled && filesAllowed,
    adding,
    choose() {
      choosing.current = true;
      inputRef.current?.click();
    },
    chooseFiles() {
      choosing.current = true;
      fileInputRef.current?.click();
    },
    whenDone(end) {
      if (choosing.current || busy.current) done.current = end;
      else end();
    },
    textareaProps: {
      onPaste(event) {
        const files = [...event.clipboardData.files];
        // Copied from a spreadsheet or a word processor, text comes with a
        // picture of itself; the text is what was meant.
        if (!enabled || files.length === 0 || event.clipboardData.getData('text/plain')) return;
        event.preventDefault();
        void add(files);
      },
      onDragOver(event) {
        if (hasFiles(event)) event.preventDefault();
      },
      onDrop(event) {
        // Left alone, the browser would leave the page to show the file.
        if (!hasFiles(event)) return;
        event.preventDefault();
        if (enabled) void add([...event.dataTransfer.files]);
      },
    },
    input: enabled && (
      <>
        <FilePicker
          inputRef={inputRef}
          label="Choose images"
          accept={INLINE_IMAGE_TYPES.join(',')}
          onPick={(files) => onPick(files, false)}
        />
        {filesAllowed && (
          <FilePicker
            inputRef={fileInputRef}
            label="Choose files to attach"
            onPick={(files) => onPick(files, true)}
          />
        )}
      </>
    ),
  };
}
