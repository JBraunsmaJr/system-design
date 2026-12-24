/**
 * "#REQ-3" in the text of a workspace's item.
 *
 * An id like REQ-3 means something only within one document: another has a
 * REQ-3 of its own, and the workspace has none. So text that leaves its
 * document for the workspace takes each reference to an item staying behind
 * as an ordinary Markdown link that says which document it means:
 *
 *   [#REQ-3](?doc=<id>&item=REQ-3 "Refunds within 5 days, in Payments")
 *
 * The address is relative, so it holds wherever the notebook is served from,
 * and opens as any link to an item does (itemAddress.ts). In the document it
 * points into, the text is shown and edited with the plain "#REQ-3"
 * (workspaceItemsStore.ts), which there is the same thing.
 *
 * Pure: no React, no store.
 */
import { DOCUMENT_URL_PARAM } from '../storage/currentDocument.ts';
import { findAddressedItem } from './itemAddress.ts';
import { ITEM_MARKDOWN_FIELDS } from './requirementsRegistry.ts';
import type { RequirementItem } from './requirementsTypes.ts';

/** The document whose ids a text uses. */
export interface ReferencedDocument {
  docId: string;
  title: string;
  items: readonly Pick<RequirementItem, 'id' | 'title' | 'workspace' | 'formerIds'>[];
}

const LINK = new RegExp(
  `\\[#([A-Za-z][A-Za-z0-9]*-\\d+)\\]\\(\\?${DOCUMENT_URL_PARAM}=([^&\\s)]+)&item=\\1(?: "([^"\\n]*)")?\\)`,
  'g',
);

/** Code, links and addresses, which are left as they are; or a reference. */
const REFERENCE_OUTSIDE_LINKS =
  /```[\s\S]*?(?:```|$)|`[^`\n]*`|!?\[[^\]\n]*\]\([^)\s]*(?:\s+"[^"\n]*")?\)|https?:\/\/\S+|\\#|#([A-Za-z][A-Za-z0-9]*-\d+)\b/g;

const MAX_LABEL = 120;

/** Text as a link's title can hold it, whatever reads the link. */
const asLinkTitle = (text: string): string =>
  text
    .replace(/["\\()[\]<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL);

/** `text` with each "#ID" of one of the document's own items made a link
 * that says so. An id the document does not have is left as written. */
export function withDocumentLinks(text: string, document: ReferencedDocument): string {
  if (!text.includes('#')) return text;
  const own = new Map(
    document.items.filter((item) => !item.workspace).map((item) => [item.id, item]),
  );
  return text.replace(REFERENCE_OUTSIDE_LINKS, (match, id: string | undefined) => {
    const item = id ? own.get(id) : undefined;
    if (!item) return match;
    const name = asLinkTitle(item.title);
    const where = asLinkTitle(document.title) || 'another document';
    const title = name ? `${name}, in ${where}` : `In ${where}`;
    const address = `?${DOCUMENT_URL_PARAM}=${encodeURIComponent(document.docId)}&item=${item.id}`;
    return `[#${item.id}](${address} "${title}")`;
  });
}

/** `text` with each link into document `docId` replaced by what
 * `replacement` gives for the id it names; null leaves the link. */
export function replaceDocumentLinks(
  text: string,
  docId: string,
  replacement: (itemId: string) => string | null,
): string {
  const encoded = encodeURIComponent(docId);
  if (!text.includes(`?${DOCUMENT_URL_PARAM}=${encoded}&`)) return text;
  return text.replace(LINK, (match, itemId: string, linkedDocId: string) =>
    linkedDocId === encoded ? (replacement(itemId) ?? match) : match,
  );
}

/** `text` as the document its links point into shows it: "#ID" again, under
 * the id the item has now. A link to an item since deleted stays a link. */
export function withoutDocumentLinks(
  text: string,
  document: Pick<ReferencedDocument, 'docId' | 'items'>,
): string {
  return replaceDocumentLinks(text, document.docId, (itemId) => {
    const item = findAddressedItem(document.items, itemId);
    return item ? `#${item.id}` : null;
  });
}

/** `text` for a file that leaves the notebook, where such a link opens
 * nothing: "#REQ-3 (Refunds within 5 days, in Payments)". */
export function withDocumentLinksInWords(text: string): string {
  return text.replace(LINK, (_link, itemId: string, _docId: string, title?: string) =>
    title ? `#${itemId} (${title})` : `#${itemId}`,
  );
}

/** The text fields of `item` that `change` changes, or null for none. */
export function changedText(
  item: Partial<RequirementItem>,
  change: (text: string) => string,
): Partial<Pick<RequirementItem, (typeof ITEM_MARKDOWN_FIELDS)[number]>> | null {
  let patch: ReturnType<typeof changedText> = null;
  for (const field of ITEM_MARKDOWN_FIELDS) {
    const text = item[field];
    if (!text) continue;
    const next = change(text);
    if (next !== text) (patch ??= {})[field] = next;
  }
  return patch;
}
