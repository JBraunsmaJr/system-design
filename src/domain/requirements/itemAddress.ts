/**
 * An item's address: a link that opens the notebook on one ticket,
 * requirement or other item.
 *
 *   ?doc=<id>&item=REQ-3            an item of a document
 *   ?workspace=<id>&item=PLAT-12    an item of a workspace, in its own view
 *
 * `&comment=<id>` brings one of the item's comments into view: a
 * notification adds it when its document has to be opened first.
 *
 * Pure: no React, no store, no window.
 */
import { DOCUMENT_URL_PARAM } from '../storage/currentDocument.ts';
import type { RequirementItem } from './requirementsTypes.ts';

const WORKSPACE_PARAM = 'workspace';
const ITEM_PARAM = 'item';
const COMMENT_PARAM = 'comment';
const MAX_VALUE = 200;

/** An item to go to, and perhaps a comment on it. */
export interface ItemTarget {
  itemId: string;
  commentId: string | null;
}

export interface ItemAddress extends ItemTarget {
  /** Set when the item is to be opened in its workspace's own view. */
  workspaceId: string | null;
}

function parse(href: string): URL | null {
  try {
    return new URL(href);
  } catch {
    return null;
  }
}

/** The item `href` points at, or null when it points at none. */
export function readItemAddress(href: string): ItemAddress | null {
  const params = parse(href)?.searchParams;
  const read = (name: string) => {
    const value = params?.get(name)?.trim() ?? '';
    return value !== '' && value.length <= MAX_VALUE ? value : null;
  };
  const itemId = read(ITEM_PARAM);
  if (!itemId) return null;
  return { itemId, commentId: read(COMMENT_PARAM), workspaceId: read(WORKSPACE_PARAM) };
}

/** `href` pointing at no item, everything else left as it was. */
export function withoutItemAddress(href: string): string {
  const url = parse(href);
  if (!url || ![WORKSPACE_PARAM, ITEM_PARAM, COMMENT_PARAM].some((p) => url.searchParams.has(p))) {
    return href;
  }
  for (const param of [WORKSPACE_PARAM, ITEM_PARAM, COMMENT_PARAM]) url.searchParams.delete(param);
  return url.toString();
}

/** `base` with no parameters or hash of its own. A folder keeps its closing
 * slash, without which some servers answer with a redirect. */
function bare(base: string): URL {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  if (!/(\/|\.[^/]*)$/.test(url.pathname)) url.pathname += '/';
  return url;
}

/** The address of an item in a document. `base` is where the editor is. */
export function documentItemHref(base: string, docId: string, target: ItemTarget): string {
  const url = bare(base);
  url.searchParams.set(DOCUMENT_URL_PARAM, docId);
  url.searchParams.set(ITEM_PARAM, target.itemId);
  if (target.commentId) url.searchParams.set(COMMENT_PARAM, target.commentId);
  return url.toString();
}

/** The address of an item in its workspace's own view. */
export function workspaceItemHref(base: string, workspaceId: string, itemId: string): string {
  const url = bare(base);
  url.searchParams.set(WORKSPACE_PARAM, workspaceId);
  url.searchParams.set(ITEM_PARAM, itemId);
  return url.toString();
}

/**
 * The item an address means: the one with that id or, failing that, the one
 * that had it before moving to the workspace - so a link made before the
 * move still opens it.
 */
export function findAddressedItem<T extends Pick<RequirementItem, 'id' | 'formerIds'>>(
  items: readonly T[],
  itemId: string,
): T | null {
  return (
    items.find((item) => item.id === itemId) ??
    items.find((item) => item.formerIds?.includes(itemId)) ??
    null
  );
}
