import { parseReleaseId } from '../../domain/timeline/releases.ts';
import {
  COPIED_FIELDS,
  parseFormerIds,
  parseWorkspaceCopy,
} from '../../domain/requirements/workspaceItems';
import { parseItemLinks } from '../../domain/requirements/itemLinks';
import {
  createdEntry,
  entriesForChange,
  type ItemHistoryEntry,
  MAX_HISTORY_ENTRIES,
  parseItemHistory,
  withHistoryReason,
} from '../../domain/requirements/itemHistory';
import * as Y from 'yjs';
import { orderIdSet, pushIfAbsent } from '../sync/seedGuards.ts';
import type {
  RelationshipType,
  RequirementCategory,
  RequirementItem,
  RequirementItemType,
  RequirementRelationship,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import {
  commentWithChange,
  type ItemComment,
  parseItemComment,
  parseItemComments,
} from '../../domain/requirements/comments';
import {
  addRelationship as addRelationshipPure,
  BUILT_IN_ITEM_TYPES,
  BUILT_IN_RELATIONSHIP_TYPES,
  builtInTypesToAdd,
  securityTypeToAdd,
  defaultStatusForType,
  generateRelationshipId,
  isPrefixTaken,
  ITEM_MARKDOWN_FIELDS,
  PARENT_OF_RELATIONSHIP_TYPE_ID,
  updateItemReferencesInText,
  withBlockerSide,
} from '../../domain/requirements/requirementsRegistry';
import { mergedPatches, type RequirementsStore } from './requirementsStore';
import { normalizeTags } from '../../domain/requirements/requirementTags';
import { isItemScope } from '../../domain/requirements/scope';
import { normalizeChampionIds, statedFeatureStatus } from '../../domain/requirements/champions';

/** Item storage keys are purely internal - never displayed, never
 * referenced by anything outside this file (see this file's top doc
 * comment on the storage-key/display-id split) - so, same reasoning as
 * program increments' and the diagram's own ids, there's no reason not
 * to make them fully collision-resistant from the start. */
function collisionResistantId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** The item fields only some items carry: an architecture decision's
 * sections, and a requirement's verification and attributes (see
 * RequirementItem). */
const OPTIONAL_ITEM_FIELDS = [
  'decisionStatus',
  'decisionOptions',
  'decisionOutcome',
  'decisionConsequences',
  'verificationMethod',
  'verificationStatus',
  'verificationNote',
  'priority',
  'lifecycle',
  'ownerId',
  'ownerName',
  'targetMilestoneId',
  'releaseId',
  'foundInReleaseId',
  'securityServiceId',
  'securityFindings',
  'workPriorityId',
  'scope',
  'scopeNote',
  'objectivePiId',
  'objectiveCommitment',
  'businessValue',
  'realizedBusinessValue',
  'businessValueNote',
  'featureStatus',
  'featureStatusNote',
  'featureStatusSetAt',
] as const satisfies readonly (keyof RequirementItem)[];

/**
 * Populates a Y.Doc directly from an existing, already-populated
 * RequirementsDocument - the inverse of this file's own buildSnapshot.
 * Unlike every public RequirementsStore operation (addItem,
 * addCustomType, createAndAssignCategory, etc.), which always generate
 * a fresh id for whatever's being created, this preserves every
 * existing id EXACTLY as it already is - essential, since items
 * reference categories, relationships reference items, and so on
 * throughout the whole document; regenerating any of those ids during
 * seeding would silently break those references.
 *
 * Meant to be called on a brand-new, empty Y.Doc, BEFORE
 * createYjsRequirementsStore(doc) is ever constructed against it - that
 * constructor's own "seed built-in types if empty" check will correctly
 * see the doc is no longer empty and skip injecting its own defaults,
 * since this function's own item type seeding already covers built-ins
 * (they're just regular entries in `initial.itemTypes`, same as any
 * custom type).
 *
 * Items still get the same collision-resistant internal storage key
 * every item created through the normal addItem path gets (see this
 * file's own top-level doc comment for why that split exists) - only
 * the human-readable "id" field is preserved from the original data,
 * which is the only part anything else in the app actually references.
 */
/**
 * Comment id -> one comment on an item (comments.ts), where comments are
 * kept in the document. Whole plain values, so two people commenting at
 * once both keep theirs. Deliberately not in the undo manager's tracked
 * maps: a comment is not taken back with Ctrl+Z.
 */
export const REQUIREMENT_COMMENTS_MAP = 'requirementComments';

export function seedYjsRequirementsDoc(doc: Y.Doc, initial: RequirementsDocument): void {
  const itemTypeOrder = doc.getArray<string>('itemTypeOrder');
  const itemTypesMap = doc.getMap<Y.Map<unknown>>('itemTypes');
  const categoryOrder = doc.getArray<string>('categoryOrder');
  const categoriesMap = doc.getMap<RequirementCategory>('categories');
  const itemOrder = doc.getArray<string>('itemOrder');
  const itemsMap = doc.getMap<Y.Map<unknown>>('items');
  const relationshipTypesMap = doc.getMap<RelationshipType>('relationshipTypes');
  const relationshipsMap = doc.getMap<RequirementRelationship>('relationships');
  const nextSequenceMap = doc.getMap<number>('nextSequence');
  const seenItemTypes = orderIdSet(itemTypeOrder);
  const seenCategories = orderIdSet(categoryOrder);
  // Items are keyed by a generated storage key rather than by their own id,
  // so presence has to be checked against the id INSIDE each stored map.
  // Checking the storage key would never match and every re-seed would
  // duplicate the entire backlog.
  const seenItemIds = new Set<string>();
  for (const key of itemOrder.toArray()) {
    const existing = itemsMap.get(key);
    const id = existing?.get('id');
    if (typeof id === 'string') seenItemIds.add(id);
  }

  doc.transact(() => {
    for (const t of initial.itemTypes) {
      if (seenItemTypes.has(t.id) || itemTypesMap.has(t.id)) continue;
      const m = new Y.Map<unknown>();
      m.set('label', t.label);
      m.set('prefix', t.prefix);
      m.set('color', t.color);
      m.set('isBuiltIn', t.isBuiltIn);
      m.set('isWorkable', t.isWorkable);
      itemTypesMap.set(t.id, m);
      pushIfAbsent(itemTypeOrder, seenItemTypes, t.id);
    }
    for (const c of initial.categories) {
      if (seenCategories.has(c.id) || categoriesMap.has(c.id)) continue;
      categoriesMap.set(c.id, c);
      pushIfAbsent(categoryOrder, seenCategories, c.id);
    }
    for (const item of initial.items) {
      if (seenItemIds.has(item.id)) continue;
      const storageKey = collisionResistantId('item');
      const m = new Y.Map<unknown>();
      m.set('id', item.id);
      m.set('typeId', item.typeId);
      m.set('title', item.title);
      m.set('body', item.body);
      m.set('categoryId', item.categoryId);
      m.set('sprintId', item.sprintId);
      m.set('assigneeId', item.assigneeId);
      m.set('points', item.points);
      m.set('status', item.status);
      // Only when present, so seeding an ordinary item writes exactly the
      // keys it always has.
      for (const field of OPTIONAL_ITEM_FIELDS) {
        if (item[field] !== undefined) m.set(field, item[field]);
      }
      // Same: only when the item has tags.
      if (item.tags && item.tags.length > 0) m.set('tags', [...item.tags]);
      // And only when the item has champions.
      if (item.championIds && item.championIds.length > 0) {
        m.set('championIds', [...item.championIds]);
      }
      const history = parseItemHistory(item.history);
      if (history) m.set(HISTORY_KEY, Y.Array.from(history));
      const links = parseItemLinks(item.links);
      if (links) m.set('links', links);
      const workspace = parseWorkspaceCopy(item.workspace);
      if (workspace) m.set('workspace', workspace);
      const formerIds = parseFormerIds(item.formerIds);
      if (formerIds) m.set('formerIds', formerIds);
      itemsMap.set(storageKey, m);
      itemOrder.push([storageKey]);
      seenItemIds.add(item.id);
    }
    for (const t of initial.relationshipTypes) {
      relationshipTypesMap.set(t.id, t);
    }
    for (const r of initial.relationships) {
      relationshipsMap.set(r.id, r);
    }
    for (const [typeId, seq] of Object.entries(initial.nextSequence)) {
      nextSequenceMap.set(typeId, seq);
    }
    const commentsMap = doc.getMap<unknown>(REQUIREMENT_COMMENTS_MAP);
    for (const comment of initial.comments ?? []) {
      if (!commentsMap.has(comment.id)) commentsMap.set(comment.id, comment);
    }
  });
}

/**
 * Adds the built-in item and relationship types a persisted document is
 * missing, leaving everything already there untouched. The collaborative
 * counterpart of withMissingBuiltInTypes: a document saved before a
 * built-in existed (Decision, "Addresses", "Supersedes") reopens from its
 * own database rather than from a file, so the file-path merge never sees
 * it and its "Add item" menu would never offer the new type.
 *
 * Unlike seedBuiltInTypesIfEmpty below, this refuses to touch a document
 * that has no item types at all - an empty replica waiting for a peer's
 * sync must stay empty (see that function's comment for what goes wrong
 * otherwise). Two peers topping up the same document while disconnected
 * write identical values; the duplicate itemTypeOrder entry that leaves
 * is removed by the store's own repair pass (repairDuplicateItemTypes).
 *
 * Written without the local-edit origin, so it is not an undo step.
 * Returns whether anything was added.
 */
export function topUpBuiltInTypes(doc: Y.Doc): boolean {
  const itemTypeOrder = doc.getArray<string>('itemTypeOrder');
  const itemTypes = doc.getMap<Y.Map<unknown>>('itemTypes');
  const relationshipTypes = doc.getMap<RelationshipType>('relationshipTypes');
  // Not a requirements document yet (a brand-new or still-syncing replica):
  // seeding is someone else's job, and writing here is how duplicates start.
  if (itemTypeOrder.length === 0 && itemTypes.size === 0) return false;

  const existing = [...itemTypes.entries()].map(([id, m]) => ({
    id,
    prefix: (m.get('prefix') as string | undefined) ?? '',
  }));
  const missingItemTypes = builtInTypesToAdd(existing);
  const missingRelationshipTypes = BUILT_IN_RELATIONSHIP_TYPES.filter(
    (t) => !relationshipTypes.has(t.id),
  );
  if (missingItemTypes.length === 0 && missingRelationshipTypes.length === 0) return false;

  const seenOrder = orderIdSet(itemTypeOrder);
  doc.transact(() => {
    for (const t of missingItemTypes) {
      const m = new Y.Map<unknown>();
      m.set('label', t.label);
      m.set('prefix', t.prefix);
      m.set('color', t.color);
      m.set('isBuiltIn', t.isBuiltIn);
      m.set('isWorkable', t.isWorkable);
      itemTypes.set(t.id, m);
      pushIfAbsent(itemTypeOrder, seenOrder, t.id);
    }
    for (const t of missingRelationshipTypes) relationshipTypes.set(t.id, t);
  });
  return true;
}

/**
 * Gives a workspace's work the security type, which documents do not have
 * (see SECURITY_ITEM_TYPE). The same caution as topUpBuiltInTypes: only once
 * what the store holds has arrived.
 */
export function topUpSecurityType(doc: Y.Doc): boolean {
  const itemTypeOrder = doc.getArray<string>('itemTypeOrder');
  const itemTypes = doc.getMap<Y.Map<unknown>>('itemTypes');
  if (itemTypeOrder.length === 0 && itemTypes.size === 0) return false;
  const type = securityTypeToAdd(
    [...itemTypes.entries()].map(([id, m]) => ({
      id,
      prefix: (m.get('prefix') as string | undefined) ?? '',
      isWorkable: m.get('isWorkable') === true,
    })),
  );
  if (!type) return false;
  const seenOrder = orderIdSet(itemTypeOrder);
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    m.set('label', type.label);
    m.set('prefix', type.prefix);
    m.set('color', type.color);
    m.set('isBuiltIn', type.isBuiltIn);
    m.set('isWorkable', type.isWorkable);
    itemTypes.set(type.id, m);
    pushIfAbsent(itemTypeOrder, seenOrder, type.id);
  });
  return true;
}

/**
 * Seeds built-in item/relationship types into `doc`, but only if it's
 * genuinely, entirely empty of them already - matching how a fresh
 * RequirementsDocument always starts with these (see
 * EMPTY_REQUIREMENTS_DOCUMENT / withMissingBuiltInTypes).
 *
 * Deliberately NOT called automatically by createYjsRequirementsStore
 * itself anymore - it used to be, guarded by this same "is it actually
 * empty" check, based on the assumption that construction-time
 * emptiness meant "a genuinely new, never-used document." That's true
 * for real standalone/test use, but false for joinSession: it
 * constructs this store on a deliberately empty Y.Doc BEFORE the
 * WebRTC sync with the host has any chance to run, so the check would
 * pass and this would fire - seeding local built-ins that then conflict
 * with the host's own once CRDT sync actually happens (Y.Arrays don't
 * deduplicate by value, so itemTypeOrder would end up with duplicate
 * entries; Y.Map key collisions on the nested type objects
 * non-deterministically discard whichever side's write didn't "win").
 * Neither of the app's own two session-starting paths need this call at
 * all: startNewSession already seeds built-ins as part of seeding the
 * full local requirements state via seedYjsRequirementsDoc (which
 * always includes them, since a real RequirementsDocument always does),
 * and joinSession must never seed anything locally in the first place.
 */
export function seedBuiltInTypesIfEmpty(doc: Y.Doc): void {
  const itemTypeOrder = doc.getArray<string>('itemTypeOrder');
  const itemTypes = doc.getMap<Y.Map<unknown>>('itemTypes');
  const relationshipTypes = doc.getMap<RelationshipType>('relationshipTypes');
  if (itemTypeOrder.length === 0 && itemTypes.size === 0) {
    doc.transact(() => {
      for (const t of BUILT_IN_ITEM_TYPES) {
        const m = new Y.Map<unknown>();
        m.set('label', t.label);
        m.set('prefix', t.prefix);
        m.set('color', t.color);
        m.set('isBuiltIn', t.isBuiltIn);
        m.set('isWorkable', t.isWorkable);
        itemTypes.set(t.id, m);
        itemTypeOrder.push([t.id]);
      }
      for (const t of BUILT_IN_RELATIONSHIP_TYPES) {
        relationshipTypes.set(t.id, t);
      }
    });
  }
}

/**
 * Yjs-backed RequirementsStore. See requirementsStore.ts for why the
 * operations are shaped the way they are; this file is about the schema
 * and id-generation choices that make those operations merge correctly.
 *
 * Schema (all on the given Y.Doc), following the same "Y.Map keyed by
 * id, nested Y.Map per entry only where a field-patch operation exists"
 * pattern established in yjsTeamStore.ts:
 *  - "itemTypeOrder" / "itemTypes": nested (updateType patches
 *    individual fields).
 *  - "categoryOrder" / "categories": plain values - no operation ever
 *    patches an existing category's fields, only create.
 *  - "itemOrder" / "items": nested. IMPORTANT DEPARTURE from the rest of
 *    this file: "items" is keyed by an INTERNAL storage key (generated
 *    with the same collision-resistant timestamp+random scheme
 *    relationships already use), NOT by the item's own "id" field (the
 *    human-readable "REQ-6" style value the rest of the app sees). That
 *    id is stored as an ordinary field on the nested map instead, right
 *    alongside title, body, etc. See the addItem doc comment below for
 *    why this separation exists - in short, it's what makes a
 *    same-display-id collision between two disconnected peers a
 *    cosmetic, automatically-repairable problem instead of a data-loss
 *    one. This is entirely internal to this file: every other
 *    consumer - the local and adapter stores, every UI component - only
 *    ever sees the materialized RequirementItem.id field via
 *    getSnapshot(), exactly as before.
 *  - "relationshipTypes": plain values, no order array - same reasoning
 *    as team's extraDaysOff: no field-patch operation, and no
 *    meaningful order to preserve for a small, rarely-changed set.
 *  - "relationships": plain values, no order array - same reasoning.
 *  - "nextSequence": Y.Map<string, number> keyed by item-type id.
 */
/** The key of an item's history: a Y.Array of entries (itemHistory.ts), so
 * that two people changing the same item at the same moment each add their
 * entry rather than one replacing the other's. */
const HISTORY_KEY = 'history';

/**
 * Inside a transaction: writes `patch` to an item field by field, and adds
 * to its history what the patch changes of its status, sprint and points.
 * A `history` in the patch is not written: the history is only added to.
 */
function applyPatch(m: Y.Map<unknown>, patch: Partial<RequirementItem>, record = true): void {
  const entries = entriesForChange(
    {
      status: m.get('status') as RequirementItem['status'],
      sprintId: m.get('sprintId') as string | undefined,
      points: m.get('points') as number | undefined,
      scope: m.get('scope') as RequirementItem['scope'],
    },
    patch,
  );
  for (const [key, value] of Object.entries(patch)) {
    if (key !== HISTORY_KEY) m.set(key, value);
  }
  // A copy of a workspace item has no history of its own (withHistory).
  // Nor is one written where the trusted store keeps the record.
  if (entries.length === 0 || !record || m.get('workspace')) return;
  let recorded = m.get(HISTORY_KEY);
  if (!(recorded instanceof Y.Array)) {
    recorded = new Y.Array<ItemHistoryEntry>();
    m.set(HISTORY_KEY, recorded);
  }
  const array = recorded as Y.Array<ItemHistoryEntry>;
  array.push(entries);
  const excess = array.length - MAX_HISTORY_ENTRIES;
  // The oldest go, the creation entry excepted (appendHistory).
  if (excess > 0) array.delete(array.get(0)?.field === 'created' ? 1 : 0, excess);
}

export interface YjsRequirementsStoreOptions {
  /**
   * Whether this store writes what happens to an item into the item's
   * history. True when left out. False where something else keeps the
   * record: the trusted store, for a workspace's items (workHistory.ts).
   */
  recordsHistory?: () => boolean;
}

export function createYjsRequirementsStore(
  doc: Y.Doc,
  options: YjsRequirementsStoreOptions = {},
): RequirementsStore {
  const records = () => options.recordsHistory?.() ?? true;
  const itemTypeOrder = doc.getArray<string>('itemTypeOrder');
  const itemTypes = doc.getMap<Y.Map<unknown>>('itemTypes');
  const categoryOrder = doc.getArray<string>('categoryOrder');
  const categories = doc.getMap<RequirementCategory>('categories');
  const itemOrder = doc.getArray<string>('itemOrder');
  const items = doc.getMap<Y.Map<unknown>>('items');
  const relationshipTypes = doc.getMap<RelationshipType>('relationshipTypes');
  const relationships = doc.getMap<RequirementRelationship>('relationships');
  const nextSequence = doc.getMap<number>('nextSequence');
  /**
   * Definitions of custom item types that have been deleted, kept so a
   * type can be restored faithfully if a concurrent edit turns out to
   * have been using it - see repairOrphanedReferences. Written by
   * deleteCustomType, consumed (and cleared) by the repair, and cleared
   * again by addCustomType in case an id is later reused.
   *
   * A deleted type's definition is genuinely unrecoverable from the Yjs
   * doc otherwise: deleting the map entry discards label, color and
   * isWorkable, and isWorkable in particular decides whether the type's
   * items can go into a sprint at all. Reconstructing that from a
   * display-id prefix would be a guess.
   */
  const deletedItemTypes = doc.getMap<Y.Map<unknown>>('deletedItemTypes');
  const comments = doc.getMap<unknown>(REQUIREMENT_COMMENTS_MAP);

  function itemTypeMapToPlain(id: string, m: Y.Map<unknown>): RequirementItemType {
    return {
      id,
      label: m.get('label') as string,
      prefix: m.get('prefix') as string,
      color: m.get('color') as string,
      isBuiltIn: m.get('isBuiltIn') as boolean,
      isWorkable: m.get('isWorkable') as boolean,
    };
  }

  /**
   * Each item as last read, until something in it changes. So that an item
   * nobody touched stays the same object: every list of items is memoized on
   * that, and one edit would otherwise render all of them.
   */
  const plainItems = new WeakMap<object, RequirementItem>();

  function plainItem(m: Y.Map<unknown>): RequirementItem {
    let plain = plainItems.get(m);
    if (!plain) {
      plain = itemMapToPlain(m);
      plainItems.set(m, plain);
    }
    return plain;
  }

  /** Before any observer runs, since the first of them already builds a
   * snapshot. What changed can be inside an item: its history is a list. */
  const forgetChangedItems = (transaction: Y.Transaction) => {
    for (const changed of transaction.changed.keys()) {
      let type: Y.AbstractType<unknown> | null = changed as Y.AbstractType<unknown>;
      while (type) {
        plainItems.delete(type);
        type = type.parent as Y.AbstractType<unknown> | null;
      }
    }
  };

  function itemMapToPlain(m: Y.Map<unknown>): RequirementItem {
    const item: RequirementItem = {
      id: m.get('id') as string,
      typeId: m.get('typeId') as string,
      title: m.get('title') as string,
      body: m.get('body') as string,
      categoryId: m.get('categoryId') as string | undefined,
      sprintId: m.get('sprintId') as string | undefined,
      assigneeId: m.get('assigneeId') as string | undefined,
      points: m.get('points') as number | undefined,
      status: m.get('status') as RequirementItem['status'],
      decisionStatus: m.get('decisionStatus') as RequirementItem['decisionStatus'],
      decisionOptions: m.get('decisionOptions') as string | undefined,
      decisionOutcome: m.get('decisionOutcome') as string | undefined,
      decisionConsequences: m.get('decisionConsequences') as string | undefined,
      verificationMethod: m.get('verificationMethod') as RequirementItem['verificationMethod'],
      verificationStatus: m.get('verificationStatus') as RequirementItem['verificationStatus'],
      verificationNote: m.get('verificationNote') as string | undefined,
      priority: m.get('priority') as RequirementItem['priority'],
      lifecycle: m.get('lifecycle') as RequirementItem['lifecycle'],
      ownerId: m.get('ownerId') as string | undefined,
      ownerName: m.get('ownerName') as string | undefined,
      targetMilestoneId: m.get('targetMilestoneId') as string | undefined,
    };
    // Its release, and the one it was found in, only when named (releases.ts).
    const releaseId = parseReleaseId(m.get('releaseId'));
    if (releaseId) item.releaseId = releaseId;
    const foundInReleaseId = parseReleaseId(m.get('foundInReleaseId'));
    if (foundInReleaseId) item.foundInReleaseId = foundInReleaseId;
    // What a security ticket is to fix (domain/security), only when it says.
    const securityServiceId = m.get('securityServiceId');
    if (typeof securityServiceId === 'string' && securityServiceId !== '') {
      item.securityServiceId = securityServiceId;
    }
    const securityFindings = m.get('securityFindings');
    if (Array.isArray(securityFindings)) {
      const keys = securityFindings.filter((key): key is string => typeof key === 'string');
      if (keys.length > 0) item.securityFindings = keys;
    }
    // An objective's fields, only when set (see objectives.ts).
    const objectivePiId = m.get('objectivePiId');
    if (typeof objectivePiId === 'string' && objectivePiId !== '') {
      item.objectivePiId = objectivePiId;
    }
    const objectiveCommitment = m.get('objectiveCommitment');
    if (objectiveCommitment === 'committed' || objectiveCommitment === 'stretch') {
      item.objectiveCommitment = objectiveCommitment;
    }
    const businessValue = m.get('businessValue');
    if (typeof businessValue === 'number') item.businessValue = businessValue;
    const realizedBusinessValue = m.get('realizedBusinessValue');
    if (typeof realizedBusinessValue === 'number') {
      item.realizedBusinessValue = realizedBusinessValue;
    }
    const businessValueNote = m.get('businessValueNote');
    if (typeof businessValueNote === 'string' && businessValueNote !== '') {
      item.businessValueNote = businessValueNote;
    }
    // Only when set, so an item without one has exactly the keys it always had.
    const workPriorityId = m.get('workPriorityId');
    if (typeof workPriorityId === 'string' && workPriorityId !== '') {
      item.workPriorityId = workPriorityId;
    }
    // Deprioritized, or kept in scope (scope.ts), only when it says.
    const scope = m.get('scope');
    if (isItemScope(scope)) {
      item.scope = scope;
      const scopeNote = m.get('scopeNote');
      if (scope === 'deprioritized' && typeof scopeNote === 'string' && scopeNote !== '') {
        item.scopeNote = scopeNote;
      }
    }
    // Only present when the item has tags, so an untagged item's snapshot
    // has exactly the keys it always had. Normalized on the way out: tags
    // arrive from peers and files like everything else.
    const tags = normalizeTags(m.get('tags'));
    if (tags) item.tags = tags;
    // What happened to it (itemHistory.ts), only when something is recorded.
    const recorded = m.get(HISTORY_KEY);
    const history = parseItemHistory(recorded instanceof Y.Array ? recorded.toArray() : recorded);
    if (history) item.history = history;
    // Its links (itemLinks.ts), only when it has some.
    const links = parseItemLinks(m.get('links'));
    if (links) item.links = links;
    // A copy of a workspace item, and an item's earlier ids (workspaceItems.ts).
    const workspace = parseWorkspaceCopy(m.get('workspace'));
    if (workspace) item.workspace = workspace;
    const formerIds = parseFormerIds(m.get('formerIds'));
    if (formerIds) item.formerIds = formerIds;
    // A stated feature status, only when one is set (see featureHealth.ts).
    const featureStatus = statedFeatureStatus(m.get('featureStatus'));
    if (featureStatus) {
      item.featureStatus = featureStatus;
      const note = m.get('featureStatusNote');
      if (typeof note === 'string' && note !== '') item.featureStatusNote = note;
      const setAt = m.get('featureStatusSetAt');
      if (typeof setAt === 'string' && setAt !== '') item.featureStatusSetAt = setAt;
    }
    // The same for champions: present only on an item that has some.
    const championIds = normalizeChampionIds(m.get('championIds'));
    if (championIds) item.championIds = championIds;
    return item;
  }

  /**
   * Maps an item's display id to its internal storage key. Rebuilt every
   * time buildSnapshot runs - cheap, since that already walks every item
   * once, and it's what lets updateItem/deleteItem/createAndAssignCategory
   * (all of which receive a display id from their caller, per the public
   * RequirementsStore contract) find the right underlying entry in O(1)
   * instead of a linear scan on every call - including every keystroke
   * while editing a title.
   */
  let displayIdToStorageKey = new Map<string, string>();

  /**
   * Detects and deterministically repairs a same-display-id collision
   * between two items that were created by different, disconnected peers
   * (see addItem's doc comment for how this can happen). Because each
   * item lives under its own collision-proof storage key, NEITHER item's
   * data is ever at risk here - this only ever renames the "id" field on
   * the losing entry, never touches or discards anything else.
   *
   * Deterministic by construction, not by luck: every peer sees the same
   * set of storage keys once synced, so sorting them and keeping the
   * lexicographically-first as the winner produces the identical result
   * on every peer independently - no coordination needed, and no
   * "whoever repairs first wins" race, since a peer that repairs
   * redundantly just writes the same values a moment later peer already
   * would have, which Yjs's last-write-wins-per-key semantics make
   * harmless.
   *
   * Returns true if a repair was made. The caller should treat that as
   * "don't trust the snapshot you were about to build" - the transact()
   * below triggers another observeDeep round that rebuilds it correctly.
   *
   * Known, deliberately out of scope: a relationship the LOSING peer
   * created (referencing their own item, by its at-the-time-uncontested
   * display id) before ever syncing will end up pointing at the WINNER's
   * item after repair, since both items shared that display id at the
   * moment the relationship was written and there's no way to know,
   * after the fact, which peer's relationship was "meant for" which
   * item. This requires the collision AND a same-session relationship
   * creation, both before ever syncing - narrower than the item-data-loss
   * problem this fixes, and not solved here.
   */
  function repairDuplicateDisplayIds(): boolean {
    const byDisplayId = new Map<string, string[]>();
    for (const storageKey of itemOrder.toArray()) {
      const m = items.get(storageKey);
      if (!m) continue;
      const displayId = m.get('id') as string;
      const list = byDisplayId.get(displayId);
      if (list) list.push(storageKey);
      else byDisplayId.set(displayId, [storageKey]);
    }

    const collisions = Array.from(byDisplayId.values()).filter((keys) => keys.length > 1);
    if (collisions.length === 0) return false;

    /**
     * Every currently-used display id, kept up to date as this pass
     * hands out new ones - checked against so a freshly reassigned id
     * can never collide with either an existing item OR another loser
     * reassigned earlier in this SAME pass (which byDisplayId alone
     * wouldn't catch, since it reflects the state from before this pass
     * started, not what's being assigned as it runs).
     */
    const usedDisplayIds = new Set(byDisplayId.keys());

    doc.transact(() => {
      for (const storageKeys of collisions) {
        const [, ...losers] = [...storageKeys].sort();
        for (const loserKey of losers) {
          const m = items.get(loserKey);
          if (!m) continue;
          const typeId = m.get('typeId') as string;
          const typeMap = itemTypes.get(typeId);
          const type = typeMap ? itemTypeMapToPlain(typeId, typeMap) : undefined;
          const prefix = type?.prefix ?? typeId;
          /**
           * Keep advancing past any id that's already taken, rather than
           * assigning nextSequence's value outright and hoping it
           * doesn't collide - see this function's own doc comment above
           * for why that assumption doesn't always hold.
           */
          let seq = (nextSequence.get(typeId) as number | undefined) ?? 1;
          let candidate = `${prefix}-${seq}`;
          while (usedDisplayIds.has(candidate)) {
            seq += 1;
            candidate = `${prefix}-${seq}`;
          }
          m.set('id', candidate);
          usedDisplayIds.add(candidate);
          nextSequence.set(typeId, seq + 1);
        }
      }
    });
    return true;
  }

  /**
   * Clears or restores references that point at something no longer in
   * the document, and returns whether it changed anything.
   *
   * These dangling references are only ever produced by a MERGE, never
   * by a local edit: deleteCategory and deleteCustomType both leave the
   * document consistent when they run. The damage comes from two edits
   * that were each valid against the state their own peer could see -
   *
   *   - one peer assigns an item to a category while another deletes
   *     that category, and
   *   - one peer creates an item under a custom type while another
   *     deletes that type, its in-use guard correctly seeing no items.
   *
   * Yjs merges both, since the assignment and the deletion touch
   * different maps and neither is a conflicting write. So the repair
   * cannot live inside those mutators - by the time the conflicting
   * edit arrives they have long since run. It belongs here, on the path
   * that runs after every document change including a remote one,
   * exactly like repairDuplicateDisplayIds above.
   *
   * Every peer runs the same deterministic repair over the same merged
   * state and therefore writes the same values, so this converges
   * rather than fighting itself. It also terminates: once the reference
   * resolves, the repair no longer fires for it.
   *
   * The two cases are repaired in opposite directions on purpose.
   *
   * A dangling categoryId is CLEARED. A category is an optional label,
   * so dropping it leaves the item intact and merely uncategorized -
   * which is exactly what deleteCategory's own contract promises, and
   * what "group by category" already displays for such items anyway.
   *
   * A missing item type is RESTORED, not reassigned. An item's whole
   * identity derives from its type: the display id ("WID-1") carries
   * the type's prefix, relationships reference items by that display
   * id, and #WID-1 references in other items' bodies resolve through
   * it. Reassigning the item to some fallback type would either break
   * all of that or silently change what the item means. Restoring is
   * also what deleteCustomType's own invariant asks for - a type with
   * items is not deletable, and the merge is what reveals this one had
   * items after all, so the deletion was never legal. Without this the
   * item vanishes outright from the requirements list, since "group by
   * type" (the default) builds its groups by iterating the types that
   * exist and collecting their items - an item whose type is gone lands
   * in no group at all.
   */
  function repairOrphanedReferences(): boolean {
    const danglingCategoryKeys: string[] = [];
    const missingTypeIds = new Map<string, string>(); // typeId -> a display id using it

    for (const storageKey of itemOrder.toArray()) {
      const m = items.get(storageKey);
      if (!m) continue;

      const categoryId = m.get('categoryId') as string | undefined;
      if (categoryId !== undefined && !categories.has(categoryId))
        danglingCategoryKeys.push(storageKey);

      const typeId = m.get('typeId') as string;
      if (typeId !== undefined && !itemTypes.has(typeId) && !missingTypeIds.has(typeId)) {
        missingTypeIds.set(typeId, m.get('id') as string);
      }
    }

    if (danglingCategoryKeys.length === 0 && missingTypeIds.size === 0) return false;

    doc.transact(() => {
      for (const storageKey of danglingCategoryKeys) {
        items.get(storageKey)?.set('categoryId', undefined);
      }

      for (const [typeId, sampleDisplayId] of missingTypeIds) {
        const restored = new Y.Map<unknown>();
        const tombstone = deletedItemTypes.get(typeId);
        if (tombstone) {
          for (const [key, value] of tombstone.entries()) restored.set(key, value);
        } else {
          /**
           * No tombstone: the type was dropped by a client that predates
           * deleteCustomType recording one, or by some other path. Fall
           * back to reconstructing just enough for the item to be
           * visible and editable again, derived from the prefix already
           * baked into its own display id. The label is marked so it's
           * obvious this was recovered rather than authored, and
           * isWorkable defaults to false because guessing it true would
           * silently make these items sprint-eligible - the more
           * damaging direction to be wrong in.
           */
          const prefix =
            /^([A-Za-z][A-Za-z0-9]*)-\d+$/.exec(sampleDisplayId)?.[1] ?? typeId.toUpperCase();
          restored.set('label', `${prefix} (recovered)`);
          restored.set('prefix', prefix);
          restored.set('color', '#98a2b3');
          restored.set('isWorkable', false);
        }
        restored.set('isBuiltIn', false);
        itemTypes.set(typeId, restored);
        if (!itemTypeOrder.toArray().includes(typeId)) itemTypeOrder.push([typeId]);
        deletedItemTypes.delete(typeId);
      }
    });

    return true;
  }

  function hasDuplicates(ids: string[]): {
    hasDuplicateEntries: boolean;
    duplicateIndices: number[];
  } {
    const seen = new Set<string>();
    const duplicateIndices: number[] = [];

    for (let i = 0; i < ids.length; i++) {
      if (seen.has(ids[i])) {
        duplicateIndices.push(i);
      } else {
        seen.add(ids[i]);
      }
    }
    return {
      hasDuplicateEntries: duplicateIndices.length > 0,
      duplicateIndices,
    };
  }

  function repairDuplicateItemTypes(): boolean {
    const { hasDuplicateEntries, duplicateIndices } = hasDuplicates(itemTypeOrder.toArray());
    if (!hasDuplicateEntries) return false;

    doc.transact(() => {
      for (let i = duplicateIndices.length - 1; i >= 0; i--) {
        itemTypeOrder.delete(duplicateIndices[i], 1);
      }
    });
    return true;
  }

  function repairDuplicateCategories(): boolean {
    const { hasDuplicateEntries, duplicateIndices } = hasDuplicates(categoryOrder.toArray());
    if (!hasDuplicateEntries) return false;
    doc.transact(() => {
      for (let i = duplicateIndices.length - 1; i >= 0; i--) {
        categoryOrder.delete(duplicateIndices[i], 1);
      }
    });
    return true;
  }

  function buildSnapshot(): RequirementsDocument {
    const idIndex = new Map<string, string>();
    const items_ = itemOrder
      .toArray()
      .map((storageKey) => {
        const m = items.get(storageKey);
        if (!m) return null;
        const item = plainItem(m);
        idIndex.set(item.id, storageKey);
        return item;
      })
      .filter((i): i is RequirementItem => i !== null);
    displayIdToStorageKey = idIndex;

    const seenTypeIds = new Set<string>();
    const types: RequirementItemType[] = [];
    for (const id of itemTypeOrder.toArray()) {
      if (seenTypeIds.has(id)) continue;
      seenTypeIds.add(id);
      const t = itemTypes.get(id);
      if (t) types.push(itemTypeMapToPlain(id, t));
    }

    const seenCategoryIds = new Set<string>();
    const categories_: RequirementCategory[] = [];
    for (const id of categoryOrder.toArray()) {
      if (seenCategoryIds.has(id)) continue;
      seenCategoryIds.add(id);
      const c = categories.get(id);
      if (c) categories_.push(c);
    }

    // Only when there are some, so a document without comments has
    // exactly the keys it always had.
    const comments_ = comments.size > 0 ? parseItemComments([...comments.values()]) : [];

    return {
      itemTypes: types,
      categories: categories_,
      items: items_,
      relationshipTypes: Array.from(relationshipTypes.values()),
      relationships: Array.from(relationships.values()),
      nextSequence: Object.fromEntries(nextSequence.entries()),
      ...(comments_.length > 0 ? { comments: comments_ } : {}),
    };
  }

  /*
   * Run once up front, before the first snapshot is cached - a collision
   * could already be baked into the doc if it was inherited from a prior
   * session's sync, before this particular store instance existed to
   * observe anything.
   */
  repairDuplicateDisplayIds();
  repairDuplicateItemTypes();
  repairDuplicateCategories();
  repairOrphanedReferences();

  let cached = buildSnapshot();
  const listeners = new Set<() => void>();
  const recomputeAndNotify = () => {
    if (repairDuplicateDisplayIds()) return; // its own transact() triggers another observeDeep round, which will rebuild `cached` correctly
    if (repairDuplicateItemTypes()) return;
    if (repairDuplicateCategories()) return;
    if (repairOrphanedReferences()) return; // same - its writes re-enter here with the document already consistent
    cached = buildSnapshot();
    for (const listener of listeners) listener();
  };

  /** Kept so destroy() can detach exactly what was attached - listing them
   * again by hand would drift the moment a collection is added. */
  const observed = [
    itemTypeOrder,
    itemTypes,
    categoryOrder,
    categories,
    itemOrder,
    items,
    relationshipTypes,
    relationships,
    nextSequence,
    comments,
  ];
  doc.on('beforeObserverCalls', forgetChangedItems);
  for (const target of observed) target.observeDeep(recomputeAndNotify);
  let destroyed = false;

  return {
    getSnapshot: () => cached,

    /** Detaches the observers registered above. Idempotent: a second call is a
     * no-op rather than an error, so teardown paths can be defensive. */
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      doc.off('beforeObserverCalls', forgetChangedItems);
      for (const target of observed) target.unobserveDeep(recomputeAndNotify);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /**
     * The display id ("REQ-6") is generated as a per-type sequence counter,
     * read-incremented-written-back. Two disconnected peers creating an item of the same
     * type can still end up computing the same candidate id before either has seen the
     * other's change; under normal, connected collaboration this never happens (Yj's
     * casual ordering means one peer's write is visible to the next before it acts)
     * @param typeId
     */
    addItem: (typeId, body = '') => {
      const typeMap = itemTypes.get(typeId);
      const type = typeMap ? itemTypeMapToPlain(typeId, typeMap) : undefined;
      const prefix = type?.prefix ?? typeId;
      const usedIds = new Set<string>();
      for (const storageKey of itemOrder.toArray()) {
        const itemMap = items.get(storageKey);
        if (itemMap) {
          const itId = itemMap.get('id') as string;
          if (itId) usedIds.add(itId);
        }
      }
      let sequence = 1;
      while (usedIds.has(`${prefix}-${sequence}`)) {
        sequence++;
      }
      const displayId = `${prefix}-${sequence}`;
      const storageKey = collisionResistantId('item');
      doc.transact(() => {
        const m = new Y.Map<unknown>();
        m.set('id', displayId);
        m.set('typeId', typeId);
        m.set('title', '');
        m.set('body', body);
        m.set('status', defaultStatusForType(cached, typeId));
        if (records()) m.set(HISTORY_KEY, Y.Array.from([createdEntry()]));
        items.set(storageKey, m);
        itemOrder.push([storageKey]);
        nextSequence.set(typeId, sequence + 1);
      });
      return displayId;
    },

    /**
     * Same display-id generation (and the same disconnected-peers caveat)
     * as addItem above. The item, its "Parent of" link and the sequence
     * bump are written in ONE transaction, so peers - and the undo
     * manager - only ever see them together.
     */
    addChildItem: (parentId, typeId, title = '', body = '') => {
      if (!displayIdToStorageKey.has(parentId)) return null;
      const typeMap = itemTypes.get(typeId);
      if (!typeMap) return null;
      const prefix = itemTypeMapToPlain(typeId, typeMap).prefix ?? typeId;
      const usedIds = new Set<string>();
      for (const storageKey of itemOrder.toArray()) {
        const itId = items.get(storageKey)?.get('id') as string | undefined;
        if (itId) usedIds.add(itId);
      }
      let sequence = 1;
      while (usedIds.has(`${prefix}-${sequence}`)) {
        sequence++;
      }
      const displayId = `${prefix}-${sequence}`;
      const storageKey = collisionResistantId('item');
      const relationship: RequirementRelationship = {
        id: generateRelationshipId(),
        typeId: PARENT_OF_RELATIONSHIP_TYPE_ID,
        fromItemId: parentId,
        toItemId: displayId,
      };
      doc.transact(() => {
        const m = new Y.Map<unknown>();
        m.set('id', displayId);
        m.set('typeId', typeId);
        m.set('title', title);
        m.set('body', body);
        m.set('status', defaultStatusForType(cached, typeId));
        if (records()) m.set(HISTORY_KEY, Y.Array.from([createdEntry()]));
        items.set(storageKey, m);
        itemOrder.push([storageKey]);
        nextSequence.set(typeId, sequence + 1);
        relationships.set(relationship.id, relationship);
      });
      return displayId;
    },

    updateItem: (id, patch) => {
      const storageKey = displayIdToStorageKey.get(id);
      const m = storageKey ? items.get(storageKey) : undefined;
      if (!m) return;
      doc.transact(() => applyPatch(m, patch, records()));
    },

    setItemHistoryReason: (itemId, entryId, reason) => {
      const storageKey = displayIdToStorageKey.get(itemId);
      const m = storageKey ? items.get(storageKey) : undefined;
      const recorded = m?.get(HISTORY_KEY);
      if (!(recorded instanceof Y.Array)) return;
      const entries = recorded.toArray() as ItemHistoryEntry[];
      const index = entries.findIndex((entry) => entry?.id === entryId);
      if (index === -1) return;
      const [next] = withHistoryReason([entries[index]], entryId, reason);
      // An entry is a plain value: replaced where it is, in one step.
      doc.transact(() => {
        recorded.delete(index, 1);
        recorded.insert(index, [next]);
      });
    },

    // One transaction for the whole batch: one undo step, one snapshot
    // rebuild, and collaborators see the edit land all at once. Each field
    // is still written on its own, so a peer editing a different field of
    // one of these items at the same moment keeps their change.
    updateItems: (updates) => {
      if (updates.length === 0) return;
      const patchById = mergedPatches(updates);
      doc.transact(() => {
        for (const [id, patch] of patchById) {
          const storageKey = displayIdToStorageKey.get(id);
          const m = storageKey ? items.get(storageKey) : undefined;
          if (!m) continue;
          applyPatch(m, patch, records());
        }
      });
    },

    convertItemType: (id, newTypeId, body) => {
      const storageKey = displayIdToStorageKey.get(id);
      const m = storageKey ? items.get(storageKey) : undefined;
      if (!m) return undefined;
      const currentTypeId = m.get('typeId') as string;
      if (currentTypeId === newTypeId) return id;

      const targetTypeMap = itemTypes.get(newTypeId);
      if (!targetTypeMap) return undefined;
      const isWorkable = (targetTypeMap.get('isWorkable') as boolean) ?? false;
      const targetPrefix = (targetTypeMap.get('prefix') as string) ?? newTypeId;

      const usedIds = new Set<string>();
      for (const key of itemOrder.toArray()) {
        const itemMap = items.get(key);
        if (itemMap) {
          const itId = itemMap.get('id') as string;
          if (itId) usedIds.add(itId);
        }
      }
      let sequence = 1;
      while (usedIds.has(`${targetPrefix}-${sequence}`)) {
        sequence++;
      }
      const newId = `${targetPrefix}-${sequence}`;

      doc.transact(() => {
        m.set('id', newId);
        m.set('typeId', newTypeId);
        if (body !== undefined) m.set('body', body);
        if (isWorkable) {
          if (!m.get('status')) m.set('status', 'todo');
        } else {
          m.set('status', undefined);
          m.set('points', undefined);
          m.set('assigneeId', undefined);
          m.set('sprintId', undefined);
        }

        // Update relationships
        for (const [relId, rel] of relationships.entries()) {
          if (rel.fromItemId === id || rel.toItemId === id) {
            relationships.set(relId, {
              ...rel,
              fromItemId: rel.fromItemId === id ? newId : rel.fromItemId,
              toItemId: rel.toItemId === id ? newId : rel.toItemId,
            });
          }
        }

        // Update references in every markdown field of all items (the
        // body, and a decision's own sections - see ITEM_MARKDOWN_FIELDS).
        for (const key of itemOrder.toArray()) {
          const itemMap = items.get(key);
          if (!itemMap) continue;
          for (const field of ITEM_MARKDOWN_FIELDS) {
            const text = itemMap.get(field) as string | undefined;
            if (text && (text.includes(`#${id}`) || text.includes(`#ref:${id}`))) {
              itemMap.set(field, updateItemReferencesInText(text, id, newId));
            }
          }
        }

        nextSequence.set(newTypeId, sequence + 1);
      });
      return newId;
    },

    convertAllItemsOfType: (fromTypeId, toTypeId) => {
      if (fromTypeId === toTypeId) return 0;
      const targetTypeMap = itemTypes.get(toTypeId);
      if (!targetTypeMap) return 0;
      const isWorkable = (targetTypeMap.get('isWorkable') as boolean) ?? false;
      const targetPrefix = (targetTypeMap.get('prefix') as string) ?? toTypeId;

      const usedIds = new Set<string>();
      for (const key of itemOrder.toArray()) {
        const itemMap = items.get(key);
        if (itemMap) {
          const itId = itemMap.get('id') as string;
          if (itId) usedIds.add(itId);
        }
      }

      const conversions: { oldId: string; newId: string; storageKey: string }[] = [];
      let sequence = 1;

      for (const storageKey of itemOrder.toArray()) {
        const m = items.get(storageKey);
        if (m && m.get('typeId') === fromTypeId) {
          const oldId = m.get('id') as string;
          while (usedIds.has(`${targetPrefix}-${sequence}`)) {
            sequence++;
          }
          const newId = `${targetPrefix}-${sequence}`;
          usedIds.add(newId);
          conversions.push({ oldId, newId, storageKey });
          sequence++;
        }
      }

      if (conversions.length === 0) return 0;

      doc.transact(() => {
        for (const { newId, storageKey } of conversions) {
          const m = items.get(storageKey);
          if (m) {
            m.set('id', newId);
            m.set('typeId', toTypeId);
            if (isWorkable) {
              if (!m.get('status')) m.set('status', 'todo');
            } else {
              m.set('status', undefined);
              m.set('points', undefined);
              m.set('assigneeId', undefined);
              m.set('sprintId', undefined);
            }
          }
        }

        // Update relationships
        for (const { oldId, newId } of conversions) {
          for (const [relId, rel] of relationships.entries()) {
            if (rel.fromItemId === oldId || rel.toItemId === oldId) {
              relationships.set(relId, {
                ...rel,
                fromItemId: rel.fromItemId === oldId ? newId : rel.fromItemId,
                toItemId: rel.toItemId === oldId ? newId : rel.toItemId,
              });
            }
          }
        }

        // Update references in every markdown field of all items (see
        // ITEM_MARKDOWN_FIELDS).
        for (const key of itemOrder.toArray()) {
          const itemMap = items.get(key);
          if (!itemMap) continue;
          for (const field of ITEM_MARKDOWN_FIELDS) {
            const text = itemMap.get(field) as string | undefined;
            if (!text) continue;
            let updated = text;
            for (const { oldId, newId } of conversions) {
              if (updated.includes(`#${oldId}`) || updated.includes(`#ref:${oldId}`)) {
                updated = updateItemReferencesInText(updated, oldId, newId);
              }
            }
            if (updated !== text) itemMap.set(field, updated);
          }
        }

        nextSequence.set(toTypeId, sequence);
      });
      return conversions.length;
    },

    deleteItem: (id) => {
      const storageKey = displayIdToStorageKey.get(id);
      if (!storageKey) return;
      doc.transact(() => {
        items.delete(storageKey);
        const idx = itemOrder.toArray().indexOf(storageKey);
        if (idx !== -1) itemOrder.delete(idx, 1);
        for (const [relId, rel] of relationships.entries()) {
          if (rel.fromItemId === id || rel.toItemId === id) relationships.delete(relId);
        }
      });
    },

    /**
     * Same category-id caveat as addItem's display id (see its doc
     * comment) - lower risk in practice since categories are created far
     * less often than items, and not given the same storage-key
     * treatment here since categories aren't nested maps to begin with
     * (see this file's top doc comment).
     * @param itemId
     * @param label
     */
    createAndAssignCategory: (itemId, label) => {
      const trimmed = label.trim();
      const existing = Array.from(categories.values()).find(
        (c) => c.label.toLowerCase() === trimmed.toLowerCase(),
      );
      const storageKey = displayIdToStorageKey.get(itemId);
      doc.transact(() => {
        let categoryId: string;
        if (existing) {
          categoryId = existing.id;
        } else {
          let n = 1;
          while (categories.has(`category-${n}`)) n++;
          categoryId = `category-${n}`;
          const palette = ['#5b7cfa', '#9061f9', '#22B8CF', '#F2994A', '#eb5286', '#38bd7d'];
          categories.set(categoryId, {
            id: categoryId,
            label: trimmed,
            color: palette[categoryOrder.length % palette.length],
          });
          categoryOrder.push([categoryId]);
        }
        const m = storageKey ? items.get(storageKey) : undefined;
        if (m) m.set('categoryId', categoryId);
      });
    },

    deleteCategory: (categoryId) => {
      doc.transact(() => {
        categories.delete(categoryId);
        const idx = categoryOrder.toArray().indexOf(categoryId);
        if (idx !== -1) categoryOrder.delete(idx, 1);
        // Clearing the reference matters more here than in the local
        // store: a peer could be holding an item open with this category
        // selected right now, and leaving a dangling categoryId would
        // render as a silently blank chip rather than as uncategorized.
        for (const storageKey of itemOrder.toArray()) {
          const m = items.get(storageKey);
          if (m?.get('categoryId') === categoryId) m.set('categoryId', undefined);
        }
      });
    },

    // Same id-collision caveat as addItem, via the same "scan for the
    // smallest unused number" shape as RequirementsView.tsx's own
    // nextCustomTypeId - lower risk in practice since custom types are
    // created far less often than items.
    addCustomType: (label, prefix, color, isWorkable, givenId) => {
      if (isPrefixTaken(cached, prefix)) return false;
      let n = 1;
      while (itemTypes.has(`custom-${n}`)) n++;
      const id = givenId ?? `custom-${n}`;
      doc.transact(() => {
        const m = new Y.Map<unknown>();
        m.set('label', label);
        m.set('prefix', prefix.toUpperCase());
        m.set('color', color);
        m.set('isBuiltIn', false);
        m.set('isWorkable', isWorkable);
        itemTypes.set(id, m);
        itemTypeOrder.push([id]);
        // custom-N ids are reused once freed (the scan above picks the
        // smallest unused number), so an old tombstone under this id
        // would describe a completely unrelated type.
        deletedItemTypes.delete(id);
      });
      return true;
    },

    updateType: (typeId, patch) => {
      const m = itemTypes.get(typeId);
      if (!m) return;
      doc.transact(() => {
        for (const [key, value] of Object.entries(patch)) {
          m.set(key, value);
        }
      });
    },

    // The usage check reads the live Y.Maps rather than the cached
    // snapshot, and sits INSIDE the transaction: in a session the whole
    // point of this guard is the item a collaborator added since this
    // client last rendered, which is exactly what a cached read would
    // miss. It still can't close the window entirely - two peers can
    // concurrently delete a type and add an item under it, and Yjs will
    // merge both - but refusing on the freshest state available makes
    // that a narrow race rather than the default outcome.
    deleteCustomType: (typeId) => {
      let deleted = false;
      doc.transact(() => {
        for (const storageKey of itemOrder.toArray()) {
          if (items.get(storageKey)?.get('typeId') === typeId) return;
        }
        const existing = itemTypes.get(typeId);
        if (!existing) return;
        // Snapshot the definition before dropping it. If a peer created
        // an item under this type concurrently, the merged document will
        // contain that item and no type for it, and repairOrphanedReferences
        // restores the type from here rather than guessing at it.
        const tombstone = new Y.Map<unknown>();
        for (const [key, value] of existing.entries()) tombstone.set(key, value);
        deletedItemTypes.set(typeId, tombstone);
        itemTypes.delete(typeId);
        const typeIdx = itemTypeOrder.toArray().indexOf(typeId);
        if (typeIdx !== -1) itemTypeOrder.delete(typeIdx, 1);
        deleted = true;
      });
      return deleted;
    },

    addCustomRelationshipType: (label, inverseLabel, color, isBlocking, blockerSide) => {
      const id = `rel-type-${Date.now().toString(36)}`;
      relationshipTypes.set(id, {
        id,
        label,
        inverseLabel,
        color,
        isBuiltIn: false,
        isBlocking,
        ...(isBlocking && blockerSide ? { blockerSide } : {}),
      });
    },

    deleteCustomRelationshipType: (typeId) => {
      doc.transact(() => {
        relationshipTypes.delete(typeId);
        for (const [relId, rel] of relationships.entries()) {
          if (rel.typeId === typeId) relationships.delete(relId);
        }
      });
    },

    // Checked against this peer's own view, like addRelationship below, and
    // with the same caveat: two peers each doing something fine on its own
    // can together make a circle neither could have seen.
    setRelationshipTypeBlockerSide: (typeId, blockerSide) => {
      const next = withBlockerSide(cached, typeId, blockerSide);
      if (!next) return false;
      const type = next.relationshipTypes.find((t) => t.id === typeId);
      if (next !== cached && type) relationshipTypes.set(typeId, type);
      return true;
    },

    // Validation (duplicate check, cycle prevention) and relationship-id
    // generation both reuse the exact same pure helper the local store
    // and the rest of the app already use, run against `cached` - this
    // peer's own current view. Worth being explicit about the
    // distributed-safety caveat this implies, in the same spirit as
    // addItem/createAndAssignCategory above: two peers concurrently
    // adding relationships that are each individually fine against what
    // THEY can see, but which together would form a cycle neither peer
    // could have detected before syncing, is a real possibility this
    // doesn't defend against. Relationship ids themselves
    // (timestamp+random, from the same helper) won't collide; it's the
    // GRAPH invariant (acyclic for blocking types) that isn't
    // distributed-safe yet.
    addRelationship: (typeId, fromItemId, toItemId) => {
      const result = addRelationshipPure(cached, typeId, fromItemId, toItemId);
      if (result.error) return result.error;
      const added = result.relationships.find(
        (r) => !cached.relationships.some((existing) => existing.id === r.id),
      );
      if (added) relationships.set(added.id, added);
      return null;
    },

    deleteRelationship: (relationshipId) => {
      relationships.delete(relationshipId);
    },

    unassignItemsFromSprints: (sprintIds) => {
      const sprintIdSet = new Set(sprintIds);
      doc.transact(() => {
        for (const storageKey of itemOrder.toArray()) {
          const m = items.get(storageKey);
          const currentSprintId = m?.get('sprintId') as string | undefined;
          if (m && currentSprintId && sprintIdSet.has(currentSprintId)) {
            applyPatch(m, { sprintId: undefined }, records());
          }
        }
      });
    },

    importItems: (newItems, newRelationships = []) => {
      seedYjsRequirementsDoc(doc, {
        itemTypes: [],
        categories: [],
        items: newItems,
        relationshipTypes: [],
        relationships: newRelationships.filter((r) => !relationships.has(r.id)),
        nextSequence: {},
      });
    },

    markPromoted: (promotions, takenAt, movedRelationshipIds = []) => {
      doc.transact(() => {
        for (const relId of movedRelationshipIds) relationships.delete(relId);
        for (const { from, to } of promotions) {
          const storageKey = displayIdToStorageKey.get(from);
          const m = storageKey ? items.get(storageKey) : undefined;
          if (!m) continue;
          // What is left is the copy: see workspaceCopyOf for what it keeps.
          const keep = new Set<string>(['typeId', ...COPIED_FIELDS]);
          const formerIds = [...(parseFormerIds(m.get('formerIds')) ?? []), from];
          for (const key of [...m.keys()]) if (!keep.has(key)) m.delete(key);
          m.set('id', to);
          m.set('formerIds', formerIds);
          m.set('body', '');
          m.set('workspace', { takenAt });
          for (const [relId, rel] of relationships.entries()) {
            if (rel.fromItemId === from || rel.toItemId === from) {
              relationships.set(relId, {
                ...rel,
                fromItemId: rel.fromItemId === from ? to : rel.fromItemId,
                toItemId: rel.toItemId === from ? to : rel.toItemId,
              });
            }
          }
          for (const key of itemOrder.toArray()) {
            const itemMap = items.get(key);
            if (!itemMap) continue;
            for (const field of ITEM_MARKDOWN_FIELDS) {
              const text = itemMap.get(field) as string | undefined;
              if (text && (text.includes(`#${from}`) || text.includes(`#ref:${from}`))) {
                itemMap.set(field, updateItemReferencesInText(text, from, to));
              }
            }
          }
        }
      });
    },

    remapSprints: (map) => {
      const renamed = (value: unknown) =>
        typeof value === 'string' && value in map ? (map[value] ?? undefined) : value;
      doc.transact(() => {
        for (const storageKey of itemOrder.toArray()) {
          const m = items.get(storageKey);
          if (!m) continue;
          const sprintId = m.get('sprintId');
          if (renamed(sprintId) !== sprintId) m.set('sprintId', renamed(sprintId));
          const recorded = m.get(HISTORY_KEY);
          if (!(recorded instanceof Y.Array)) continue;
          (recorded.toArray() as ItemHistoryEntry[]).forEach((entry, index) => {
            if (entry?.field !== 'sprint') return;
            const from = renamed(entry.from) as string | undefined;
            const to = renamed(entry.to) as string | undefined;
            if (from === entry.from && to === entry.to) return;
            const { from: _from, to: _to, ...rest } = entry;
            void _from;
            void _to;
            recorded.delete(index, 1);
            recorded.insert(index, [
              {
                ...rest,
                ...(from !== undefined ? { from } : {}),
                ...(to !== undefined ? { to } : {}),
              },
            ]);
          });
        }
      });
    },

    addComment: (comment) => {
      if (comments.has(comment.id)) return;
      if (comment.parentId && parseItemComment(comments.get(comment.parentId)) === null) return;
      doc.transact(() => comments.set(comment.id, comment));
    },
    updateComment: (id, change) => {
      const current = parseItemComment(comments.get(id));
      if (!current) return;
      const next = commentWithChange(current, change);
      if (next !== current) doc.transact(() => comments.set(id, next));
    },
    removeComments: (ids) => {
      const there = ids.filter((id) => comments.has(id));
      if (there.length === 0) return;
      doc.transact(() => {
        for (const id of there) comments.delete(id);
      });
    },
    moveComments: (fromItemId, toItemId) => {
      const moved: ItemComment[] = [];
      for (const value of comments.values()) {
        const comment = parseItemComment(value);
        if (comment?.itemId === fromItemId) moved.push({ ...comment, itemId: toItemId });
      }
      if (moved.length === 0) return;
      doc.transact(() => {
        for (const comment of moved) comments.set(comment.id, comment);
      });
    },
  };
}
