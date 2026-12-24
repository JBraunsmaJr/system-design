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
import { INLINE_IMAGE_TYPES } from '../../domain/demos/demoMedia';
import { imageMarkdown, imageNameFrom } from '../../domain/images/imageText';
import { useImages } from './imagesContext';

export interface AddImages {
  /** Whether images can be added here at all. */
  enabled: boolean;
  /** One is being prepared or sent. */
  adding: boolean;
  /** Opens the file picker. */
  choose(): void;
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
 * Pasting, dropping and choosing images in a textarea of Markdown. The image
 * is kept first and the text changed after, so nobody ever sees text that
 * shows an image which is not there yet.
 */
export function useAddImages({
  textareaRef,
  value,
  onChange,
  place = 'document',
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  place?: ImagePlace;
}): AddImages {
  const images = useImages();
  const enabled = images?.canAdd(place) ?? false;
  const inputRef = useRef<HTMLInputElement>(null);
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

  const add = async (files: readonly File[]) => {
    if (!images || files.length === 0) return;
    if (busy.current) {
      images.report('Another image is still being added', 'Add this one once it is done.');
      return;
    }
    busy.current = true;
    setAdding(true);
    const added: string[] = [];
    try {
      for (const file of files) {
        const kept = await images.add(file, place).catch(() => ({
          ok: false as const,
          message: 'The image could not be read.',
        }));
        if (kept.ok) added.push(imageMarkdown(imageNameFrom(file.name), kept.media.id));
        else images.report(`${file.name || 'The image'} was not added`, kept.message);
      }
    } finally {
      busy.current = false;
    }
    if (!mounted.current) {
      if (added.length > 0) {
        images.report('The image was not added', 'The text was closed before it had arrived.');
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

  return {
    enabled,
    adding,
    choose() {
      choosing.current = true;
      inputRef.current?.click();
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
      <input
        ref={(element) => {
          inputRef.current = element;
          // React has no onCancel for a file input.
          if (!element) return;
          const onCancel = () => {
            choosing.current = false;
            done.current = null;
            textareaRef.current?.focus();
          };
          element.addEventListener('cancel', onCancel);
          return () => element.removeEventListener('cancel', onCancel);
        }}
        type="file"
        multiple
        accept={INLINE_IMAGE_TYPES.join(',')}
        hidden
        aria-label="Choose images"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Cleared so choosing the same file again still counts.
          event.target.value = '';
          choosing.current = false;
          // The picker took the focus; nobody left the text.
          done.current = null;
          textareaRef.current?.focus();
          void add(files);
        }}
      />
    ),
  };
}
