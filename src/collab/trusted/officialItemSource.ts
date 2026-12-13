/**
 * What is known about an official work item beyond its fields: every change
 * made to it, with who made it, and the document it came from
 * (docs/workspace-plan.md). Asked of the store when someone looks, not
 * followed: a history is read rarely and can be long.
 */
import type { OfficialItem } from '../../domain/requirements/promotion.ts';
import type { ItemChange } from '../../domain/requirements/itemHistory.ts';

export interface ItemChangeBy extends ItemChange {
  /** The name of whoever made it, when the workspace knows them. */
  who: string | null;
}

export interface OfficialItemSource {
  /** Every change to the item, oldest first. Rejects when the store
   * cannot be asked. */
  history(number: number): Promise<ItemChangeBy[]>;
  /** The document the item came from, when it is not the one open here;
   * null for that one, and for an item made in the workspace. */
  origin(number: number): Promise<{ title: string; url: string } | null>;
  /** The name of the workspace's type, for a change of type. */
  typeName(typeId: string): string | undefined;
}

/** The part of the store client this uses. */
export interface OfficialItemSourceApi {
  workItemHistory(workspaceId: string, number: number): Promise<ItemChange[]>;
  mentionablePlanPeople(workspaceId: string): Promise<{ userId: string; displayName: string }[]>;
  listDocuments(workspaceId: string): Promise<{ docId: string; title: string }[]>;
}

export function createOfficialItemSource(options: {
  api: OfficialItemSourceApi;
  workspaceId: string;
  /** What the workspace holds now. */
  snapshot(): { items: OfficialItem[]; types: { id: string; name: string }[] };
  /** The document open here, whose own items need no link to it. */
  currentDocId?: string;
  /** Where a document is opened. */
  documentUrl(docId: string): string;
}): OfficialItemSource {
  const { api, workspaceId, snapshot, currentDocId, documentUrl } = options;
  // Asked once: names and titles change rarely, and a stale one is still
  // the right person and the right document.
  let people: Promise<Map<string, string>> | null = null;
  let documents: Promise<Map<string, string>> | null = null;
  const names = () =>
    (people ??= api
      .mentionablePlanPeople(workspaceId)
      .then((list) => new Map(list.map((person) => [person.userId, person.displayName])))
      .catch(() => {
        people = null;
        return new Map<string, string>();
      }));
  const titles = () =>
    (documents ??= api
      .listDocuments(workspaceId)
      .then((list) => new Map(list.map((document) => [document.docId, document.title])))
      .catch(() => {
        documents = null;
        return new Map<string, string>();
      }));

  return {
    async history(number) {
      const [changes, known] = await Promise.all([
        api.workItemHistory(workspaceId, number),
        names(),
      ]);
      return changes.map((change) => ({
        ...change,
        who: change.userId ? (known.get(change.userId) ?? null) : null,
      }));
    },
    async origin(number) {
      const docId = snapshot().items.find((item) => item.number === number)?.origin?.docId;
      if (!docId || docId === currentDocId) return null;
      const title = (await titles()).get(docId);
      // Not listed: deleted, or not this person's to see. No link to it.
      return title === undefined ? null : { title: title || 'Untitled', url: documentUrl(docId) };
    },
    typeName: (typeId) => snapshot().types.find((type) => type.id === typeId)?.name,
  };
}
