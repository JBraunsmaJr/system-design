/**
 * Links on a work item: the pull or merge requests that carry the work, and
 * anything else worth one click - a design, a dashboard, a log.
 *
 * Added by hand. A link says where the work is and nothing about how far
 * along it is: a pull request may be a draft, and one being open does not
 * mean the ticket is in review. The status stays what the team set it to.
 *
 * Kept on the item as one value (RequirementItem.links), so they go where
 * the item goes.
 *
 * Pure: no React, no store.
 */
export interface ItemLink {
  /** Unique within the item. */
  id: string;
  url: string;
  /** What to call it. Without one it is named from its address. */
  title?: string;
}

export const MAX_ITEM_LINKS = 20;
export const MAX_LINK_TITLE = 120;
const MAX_URL = 2000;

/**
 * An address as it is kept, or null when it is not one a browser should be
 * sent to: only http and https. "github.com/acme/api/pull/7" is taken to
 * mean https.
 */
export function cleanLinkUrl(raw: string): string | null {
  const text = raw.trim();
  if (text === '' || text.length > MAX_URL || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export type ItemLinkKind = 'pull-request' | 'link';

/**
 * What a link is called when nobody named it. A pull or merge request is
 * recognized by its address on the hosts that have a pattern for one, and
 * named the way that host names it: "acme/api #7", "platform/web !45".
 * Anything else is its host and path.
 */
export function describeLink(link: Pick<ItemLink, 'url' | 'title'>): {
  kind: ItemLinkKind;
  label: string;
} {
  let kind: ItemLinkKind = 'link';
  let label = link.url;
  try {
    const url = new URL(link.url);
    const path = url.pathname.replace(/\/+$/, '');
    const github = /^\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(path);
    const gitlab = /^\/(.+?)\/-\/merge_requests\/(\d+)/.exec(path);
    const bitbucket = /^\/([^/]+\/[^/]+)\/pull-requests\/(\d+)/.exec(path);
    const azure = /\/_git\/([^/]+)\/pullrequest\/(\d+)/.exec(path);
    if (github) {
      kind = 'pull-request';
      label = `${github[1]} #${github[2]}`;
    } else if (gitlab) {
      kind = 'pull-request';
      label = `${gitlab[1]} !${gitlab[2]}`;
    } else if (bitbucket) {
      kind = 'pull-request';
      label = `${bitbucket[1]} #${bitbucket[2]}`;
    } else if (azure) {
      kind = 'pull-request';
      label = `${azure[1]} !${azure[2]}`;
    } else {
      label = `${url.host}${path}`;
    }
  } catch {
    // Not an address: shown as it was written.
  }
  const title = link.title?.trim();
  return { kind, label: title ? title : label };
}

let counter = 0;
const newLinkId = (): string => {
  counter = (counter + 1) % 1_000_000;
  return `l-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
};

/**
 * `links` with one more, or as they were when the address is not one, is
 * already there, or there is no room.
 */
export function withLinkAdded(
  links: readonly ItemLink[] | undefined,
  rawUrl: string,
  title?: string,
): ItemLink[] {
  const current = [...(links ?? [])];
  const url = cleanLinkUrl(rawUrl);
  if (!url || current.length >= MAX_ITEM_LINKS || current.some((link) => link.url === url)) {
    return current;
  }
  const name = title?.trim().slice(0, MAX_LINK_TITLE);
  return [...current, { id: newLinkId(), url, ...(name ? { title: name } : {}) }];
}

export function withLinkRemoved(links: readonly ItemLink[] | undefined, id: string): ItemLink[] {
  return (links ?? []).filter((link) => link.id !== id);
}

/**
 * Links read from a file or a peer: only real addresses, no duplicates,
 * bounded. Undefined when there are none, so an item without links has no
 * `links` key at all.
 */
export function parseItemLinks(raw: unknown): ItemLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ItemLink[] = [];
  const ids = new Set<string>();
  const urls = new Set<string>();
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, url, title } = value as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || ids.has(id)) continue;
    const clean = typeof url === 'string' ? cleanLinkUrl(url) : null;
    if (!clean || urls.has(clean)) continue;
    ids.add(id);
    urls.add(clean);
    const name = typeof title === 'string' ? title.trim().slice(0, MAX_LINK_TITLE) : '';
    out.push({ id, url: clean, ...(name ? { title: name } : {}) });
    if (out.length >= MAX_ITEM_LINKS) break;
  }
  return out.length > 0 ? out : undefined;
}
