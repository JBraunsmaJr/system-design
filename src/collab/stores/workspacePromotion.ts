/**
 * Moving work between a document and its workspace (workspaceItems.ts):
 *
 *  - promoteItems: tickets, epics and objectives of a document become the
 *    workspace's;
 *  - referenceWorkspaceItems: a document takes a copy of workspace items it
 *    did not have, so it can plan and link to them;
 *  - refreshWorkspaceCopies: a document's copies are brought up to date;
 *  - moveWorkspaceLinks: links between workspace items go to the workspace.
 *
 * All of them work on the stores unwrapped: none is an undo step.
 */
import { createdEntry, historyNow, promotedEntry } from '../../domain/requirements/itemHistory.ts';
import type {
  RequirementItem,
  RequirementItemType,
  RequirementRelationship,
} from '../../domain/requirements/requirementsTypes.ts';
import {
  canPromote,
  copyRefresh,
  type Promotion,
  relationshipsAmong,
  withPromotedText,
  workspaceCopyOf,
} from '../../domain/requirements/workspaceItems.ts';
import {
  changedText,
  replaceDocumentLinks,
  withDocumentLinks,
} from '../../domain/requirements/documentReferences.ts';
import { isObjectiveType } from '../../domain/requirements/objectives.ts';
import { SECURITY_ITEM_TYPE } from '../../domain/requirements/requirementsRegistry.ts';
import type { RequirementsStore } from './requirementsStore.ts';

/**
 * The id of `type` in `target`: a built-in under its own id, any other by
 * its name, and added there when `target` has none by that name. A
 * workspace has one list of types; each document has its own; a name is
 * what they have in common. A type a team made for its objectives is the
 * other's Objective type, so that they stay objectives.
 */
export function ensureItemType(target: RequirementsStore, type: RequirementItemType): string {
  const isSecurity = type.id === SECURITY_ITEM_TYPE.id;
  const find = () => {
    const types = target.getSnapshot().itemTypes;
    if (type.isBuiltIn && types.some((t) => t.id === type.id)) return type.id;
    // Under its own id, which is what keeps a document from offering it.
    if (isSecurity) return undefined;
    const label = type.label.trim().toLowerCase();
    return (
      types.find((t) => t.label.trim().toLowerCase() === label) ??
      (isObjectiveType(type) ? types.find(isObjectiveType) : undefined)
    )?.id;
  };
  const found = find();
  if (found) return found;
  // A prefix another type has is refused: try the next.
  for (let n = 1; n < 50; n++) {
    const prefix = n === 1 ? type.prefix : `${type.prefix}${n}`;
    const id = isSecurity ? type.id : undefined;
    if (target.addCustomType(type.label, prefix, type.color, type.isWorkable, id)) break;
  }
  return find() ?? type.id;
}

/** A document as links to its items name it. */
export interface DocumentIdentity {
  docId: string;
  title(): string;
}

export interface PromoteOptions {
  /** The ids, in the document, of what to promote. */
  ids: readonly string[];
  /** The document's own items, and the workspace's. */
  document: RequirementsStore;
  work: RequirementsStore;
  /** Which document it is, for what the promoted text says of items that
   * stay in it. */
  source: DocumentIdentity;
  /** Takes that many ids from the workspace's sequence (the store's to
   * hand out, so no two browsers give out the same one). */
  takeIds(count: number): Promise<string[]>;
  /**
   * Called with the ids decided, before anything is written: what has to
   * succeed first (the comments moving in the store). If it fails nothing
   * is promoted.
   */
  beforeCommit?(promotions: readonly Promotion[]): Promise<void>;
  /** The instant it happens. */
  at?: string;
}

/**
 * Promotes items: each gets an id of the workspace's, arrives there with
 * everything it had - its history too, followed by an entry saying it was
 * promoted - and is replaced in the document by its copy. Links among the
 * promoted items, and between them and items promoted before, go to the
 * workspace when it knows the kind of link; every other link stays in the
 * document, now naming the new ids.
 *
 * What their text says of items that stay behind ("#ADR-2") becomes a link
 * to that item in this document (documentReferences.ts), and links already
 * in the workspace's text to an item promoted now name its new id.
 *
 * Items that cannot be promoted (workspaceItems.canPromote) are left out.
 * Returns the old and new id of each one that was.
 */
export async function promoteItems(options: PromoteOptions): Promise<Promotion[]> {
  const { document, work } = options;
  const before = document.getSnapshot();
  const typeOf = new Map(before.itemTypes.map((type) => [type.id, type]));
  const chosen = before.items.filter(
    (item) => options.ids.includes(item.id) && canPromote(item, typeOf.get(item.typeId)),
  );
  if (chosen.length === 0) return [];
  const taken = await options.takeIds(chosen.length);
  if (taken.length < chosen.length) throw new Error('The store gave out too few ids.');

  const planned = chosen.map((item, index): Promotion => ({ from: item.id, to: taken[index] }));
  await options.beforeCommit?.(planned);

  // The document may have changed while the store was asked.
  const doc = document.getSnapshot();
  const current = new Map(doc.items.map((item) => [item.id, item]));
  const at = options.at ?? historyNow();
  const promotions: Promotion[] = [];
  const arriving: RequirementItem[] = [];
  const categoryLabel = new Map(doc.categories.map((c) => [c.id, c.label]));
  const categories: { id: string; label: string }[] = [];
  for (const { from, to } of planned) {
    const item = current.get(from);
    const type = item ? typeOf.get(item.typeId) : undefined;
    if (!item || !type || !canPromote(item, type)) continue;
    promotions.push({ from, to });
    const { categoryId, ...rest } = item;
    arriving.push({
      ...rest,
      id: to,
      typeId: ensureItemType(work, type),
      history: [...(item.history ?? []), promotedEntry(from, to, at)],
      formerIds: [...(item.formerIds ?? []), from],
    });
    const label = categoryId ? categoryLabel.get(categoryId) : undefined;
    if (label) categories.push({ id: to, label });
  }
  if (promotions.length === 0) return [];

  const newIdOf = new Map(promotions.map((p) => [p.from, p.to]));
  // The links among them arrive in the same write as they do; those to items
  // promoted before follow (moveWorkspaceLinks).
  const known = new Set(work.getSnapshot().relationshipTypes.map((type) => type.id));
  const moving = relationshipsAmong(doc.relationships, new Set(newIdOf.keys())).filter((r) =>
    known.has(r.typeId),
  );
  const staying = {
    docId: options.source.docId,
    title: options.source.title(),
    items: doc.items.filter((item) => !newIdOf.has(item.id)),
  };
  const relinked = work.getSnapshot().items.flatMap((item) => {
    const patch = changedText(item, (text) =>
      replaceDocumentLinks(text, staying.docId, (id) => {
        const to = newIdOf.get(id);
        return to ? `#${to}` : null;
      }),
    );
    return patch ? [{ id: item.id, patch }] : [];
  });
  work.importItems(
    arriving.map((item) => {
      const renamed = withPromotedText(item, promotions);
      return { ...renamed, ...changedText(renamed, (text) => withDocumentLinks(text, staying)) };
    }),
    moving.map((r) => ({
      ...r,
      fromItemId: newIdOf.get(r.fromItemId)!,
      toItemId: newIdOf.get(r.toItemId)!,
    })),
  );
  if (relinked.length > 0) work.updateItems(relinked);
  for (const { id, label } of categories) work.createAndAssignCategory(id, label);
  document.markPromoted(
    promotions,
    at,
    moving.map((r) => r.id),
  );
  moveWorkspaceLinks(document, work);
  return promotions;
}

/**
 * Moves the links a document holds between two workspace items to the
 * workspace, where they belong: a ticket's to its epic, when the two were
 * promoted at different times. Until then the workspace, and every other
 * document, does not know of them. A link keeps its id, so two people
 * doing this at once make one link. Returns how many left the document.
 */
export function moveWorkspaceLinks(document: RequirementsStore, work: RequirementsStore): number {
  const doc = document.getSnapshot();
  const ws = work.getSnapshot();
  const there = new Set(ws.items.map((item) => item.id));
  const both = new Set(
    doc.items.filter((item) => item.workspace && there.has(item.id)).map((item) => item.id),
  );
  const kinds = new Set(ws.relationshipTypes.map((type) => type.id));
  const moving = relationshipsAmong(doc.relationships, both).filter((r) => kinds.has(r.typeId));
  if (moving.length === 0) return 0;
  const keyOf = (r: RequirementRelationship) => `${r.typeId}|${r.fromItemId}|${r.toItemId}`;
  const known = new Set(ws.relationships.map(keyOf));
  const missing = moving.filter((r) => !known.has(keyOf(r)));
  if (missing.length > 0) work.importItems([], missing);
  // Together: there can be hundreds the first time.
  document.markPromoted(
    [],
    historyNow(),
    moving.map((r) => r.id),
  );
  return moving.length;
}

/**
 * Gives a document a copy of workspace items it does not have yet, filed
 * under its own type of the same name. Returns the ids copied.
 */
export function referenceWorkspaceItems(
  ids: readonly string[],
  document: RequirementsStore,
  work: RequirementsStore,
  at: string = historyNow(),
): string[] {
  const ws = work.getSnapshot();
  const typeOf = new Map(ws.itemTypes.map((type) => [type.id, type]));
  const have = new Set(document.getSnapshot().items.map((item) => item.id));
  const copies: RequirementItem[] = [];
  for (const item of ws.items) {
    if (!ids.includes(item.id) || have.has(item.id)) continue;
    const type = typeOf.get(item.typeId);
    if (!type) continue;
    copies.push(workspaceCopyOf(item, ensureItemType(document, type), at));
  }
  if (copies.length > 0) document.importItems(copies);
  return copies.map((copy) => copy.id);
}

/**
 * Brings a document's copies up to date with the workspace's items, so
 * that what it shows without the store is what it last knew. Returns how
 * many changed.
 */
export interface CreateWorkspaceItemOptions {
  work: RequirementsStore;
  /** The type, as the workspace knows it. */
  typeId: string;
  title?: string;
  /** What it starts with: a template's text (itemTemplates.ts). */
  body?: string;
  takeIds(count: number): Promise<string[]>;
  at?: string;
}

/**
 * Makes a new ticket or epic that belongs to the workspace from the start,
 * under an id of the workspace's. Returns the id, or null when the
 * workspace has no such type.
 */
export async function createWorkspaceItem(
  options: CreateWorkspaceItemOptions,
): Promise<string | null> {
  const type = options.work.getSnapshot().itemTypes.find((t) => t.id === options.typeId);
  if (!type) return null;
  const [id] = await options.takeIds(1);
  if (!id) throw new Error('The store gave out no id.');
  options.work.importItems([
    {
      id,
      typeId: type.id,
      title: options.title?.trim() ?? '',
      body: options.body ?? '',
      ...(type.isWorkable ? { status: 'todo' as const } : {}),
      history: [createdEntry(options.at ?? historyNow())],
    },
  ]);
  return id;
}

export function refreshWorkspaceCopies(
  document: RequirementsStore,
  work: RequirementsStore,
  at: string = historyNow(),
): number {
  const live = new Map(work.getSnapshot().items.map((item) => [item.id, item]));
  const updates: { id: string; patch: Partial<RequirementItem> }[] = [];
  for (const copy of document.getSnapshot().items) {
    if (!copy.workspace) continue;
    const item = live.get(copy.id);
    const patch = item ? copyRefresh(copy, item, at) : null;
    if (patch) updates.push({ id: copy.id, patch });
  }
  if (updates.length > 0) document.updateItems(updates);
  return updates.length;
}
