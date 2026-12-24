import type { MarkdownImages } from '../../common/utils/markdownBundle';

/**
 * The question a Markdown export or a saved file with pictures asks: a zip,
 * or one file. Both are started from menus and buttons all over the editor,
 * so the dialog is mounted once (ExportImagesDialog.tsx) and asked through
 * this.
 */
export type ExportWithImages = 'markdown' | 'document';
export interface ExportImagesQuestion {
  about: ExportWithImages;
  answer(choice: MarkdownImages | null): void;
}

let pending: ExportImagesQuestion | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Asks. Resolves to null when the person decides not to export. */
function ask(about: ExportWithImages): Promise<MarkdownImages | null> {
  pending?.answer(null);
  return new Promise((resolve) => {
    pending = {
      about,
      answer(choice) {
        pending = null;
        changed();
        resolve(choice);
      },
    };
    changed();
  });
}

export const askMarkdownImages = () => ask('markdown');
export const askDocumentImages = () => ask('document');

export const exportImagesQuestion = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  getSnapshot: () => pending,
};
