import { markingFilePrefix } from '../classification/marking';
import { BUILTIN_SRD_TEMPLATES } from './srdTemplatePresets';
import type { SrdDataContext, SrdTemplateConfig } from './srdTypes';

/** Lowercases, collapses non-alphanumerics to '-', and trims leading/trailing dashes. */
function slugifyFilenamePart(value: string | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The SRD's PDF file name, shared by every renderer so exports are named
 * the same whichever one produced them. `marking` is the classification it
 * has from its workspace, if any. */
export function srdPdfFileName(srdData: SrdDataContext, marking = ''): string {
  const safeTitle = slugifyFilenamePart(srdData.metadata.title) || 'document';
  const safeVersion = slugifyFilenamePart(srdData.metadata.version);
  const name = safeVersion ? `srd-${safeTitle}-v${safeVersion}.pdf` : `srd-${safeTitle}.pdf`;
  return markingFilePrefix(marking) + name;
}

/** Whether the document has a banner of its own. The one a template comes
 * with is filler that nobody chose. */
export function hasOwnBanner({ headersAndFooters }: SrdTemplateConfig): boolean {
  const banner = headersAndFooters.classificationBanner?.trim();
  return (
    !!banner &&
    !BUILTIN_SRD_TEMPLATES.some((t) => t.headersAndFooters.classificationBanner === banner)
  );
}
