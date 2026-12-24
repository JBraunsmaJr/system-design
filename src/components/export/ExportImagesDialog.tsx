import { useSyncExternalStore } from 'react';
import { FileArchive, FileText } from 'lucide-react';
import { BaseModal } from '../../common/components/modal/BaseModal';
import { exportImagesQuestion, type ExportWithImages } from './exportImagesQuestion';

const WORDS: Record<
  ExportWithImages,
  { title: string; zip: string; oneFile: string; embedded: string }
> = {
  markdown: {
    title: 'This export has images',
    zip: 'The Markdown file, with its images in a folder beside it. Best for a repository, a wiki or editing further.',
    oneFile: 'One Markdown file',
    embedded:
      'The images are written into the text (base64). One file to send, but a larger one, and GitHub and some other viewers do not show images stored this way.',
  },
  document: {
    title: 'This document has images',
    zip: 'The document, with its images in a folder beside it, where any program can open them. Open the zip here to get everything back.',
    oneFile: 'One .json file',
    embedded:
      'The images are written into the file (base64). Larger, and the images can only be seen by opening the document here.',
  },
};

/** "How should the images be included?", when a Markdown export or a saved
 * document has any. */
export function ExportImagesDialog() {
  const question = useSyncExternalStore(
    exportImagesQuestion.subscribe,
    exportImagesQuestion.getSnapshot,
  );
  if (!question) return null;
  const { answer } = question;
  const words = WORDS[question.about];
  return (
    <BaseModal
      isOpen
      onClose={() => answer(null)}
      title={words.title}
      className="markdown-images"
      width={460}
      maxWidth="calc(100vw - 32px)"
    >
      <button
        type="button"
        autoFocus
        className="markdown-images__option"
        onClick={() => answer('zip')}
      >
        <FileArchive size={18} aria-hidden />
        <span>
          <strong>Zip file</strong>
          <span>{words.zip}</span>
        </span>
      </button>
      <button type="button" className="markdown-images__option" onClick={() => answer('embedded')}>
        <FileText size={18} aria-hidden />
        <span>
          <strong>{words.oneFile}</strong>
          <span>{words.embedded}</span>
        </span>
      </button>
    </BaseModal>
  );
}
