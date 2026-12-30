/**
 * A workspace's work as the store itself reads and changes it, for a service
 * account (automationRoutes.ts) and for GitLab (gitlabSync.ts). A person's
 * changes come as updates the store only keeps (workRoutes.ts).
 */
import * as Y from 'yjs';
import { workspaceWorkLogId } from '../documentCatalog.ts';
import { fail, type V2Context } from './context.ts';
import { isMissing } from './eventLog.ts';
import { workspaceLogChanged } from './teamRoutes.ts';
import { inTurn, recordWorkChange } from './workHistory.ts';

/** The most links one item has. */
export const MAX_LINKS = 20;

export interface Link {
  id: string;
  url: string;
  title?: string;
}

/** An item's links, as far as they are links. */
export function linksOf(raw: unknown): Link[] {
  if (!Array.isArray(raw)) return [];
  const links: Link[] = [];
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, url, title } = value as Record<string, unknown>;
    if (typeof id !== 'string' || typeof url !== 'string') continue;
    links.push({ id, url, ...(typeof title === 'string' && title !== '' ? { title } : {}) });
  }
  return links;
}

/** The workspace's work as it stands. */
export async function readWork(context: V2Context, workspaceId: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  try {
    const { blobs } = await context.deps.documents.read(workspaceWorkLogId(workspaceId));
    for (const blob of blobs) {
      try {
        Y.applyUpdate(doc, blob.bytes);
      } catch {
        // Not an update the store can read.
      }
    }
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return doc;
}

export const itemsOf = (work: Y.Doc): Y.Map<unknown>[] =>
  [...work.getMap<unknown>('items').values()].filter((item) => item instanceof Y.Map);

/** The workspace's work as it stands, and the item with that id in it. */
export async function workWith(
  context: V2Context,
  workspaceId: string,
  itemId: string,
): Promise<{ doc: Y.Doc; item: Y.Map<unknown> }> {
  const doc = await readWork(context, workspaceId);
  const item = itemsOf(doc).find((candidate) => candidate.get('id') === itemId);
  if (item) return { doc, item };
  fail(404, 'not-found', `This workspace has no item ${itemId}.`);
}

export const itemJson = (item: Y.Map<unknown>) => ({
  id: item.get('id') as string,
  title: typeof item.get('title') === 'string' ? (item.get('title') as string) : '',
  status: typeof item.get('status') === 'string' ? (item.get('status') as string) : null,
  links: linksOf(item.get('links')),
});

/**
 * Changes one item of a workspace's work, as whoever `context` says: in turn
 * with everyone else's changes, stored as one more change to the work, and
 * recorded like any other.
 */
export async function changeItem(
  context: V2Context,
  workspaceId: string,
  itemId: string,
  change: (item: Y.Map<unknown>) => boolean,
): Promise<ReturnType<typeof itemJson>> {
  return inTurn(workspaceId, async () => {
    const { doc, item } = await workWith(context, workspaceId, itemId);
    const before = Y.encodeStateVector(doc);
    let changed = false;
    doc.transact(() => {
      changed = change(item);
    });
    if (changed) {
      const logId = workspaceWorkLogId(workspaceId);
      const stored = await context.deps.documents.append({
        docId: logId,
        kind: 'update',
        bytes: Y.encodeStateAsUpdate(doc, before),
      });
      await recordWorkChange(context, workspaceId, stored.version);
      workspaceLogChanged(logId);
    }
    return itemJson(item);
  });
}
