import { createdEntry } from './itemHistory.ts';
import type {
  RelationshipType,
  RequirementCategory,
  RequirementItem,
  RequirementItemType,
  RequirementRelationship,
  RequirementsDocument,
  RequirementStatus,
} from './requirementsTypes.ts';

/** "Ticket" is the only built-in type that represents actual work -
 * everything else here documents intent (a client requirement, a goal, a
 * constraint) rather than being a task someone completes. Custom types
 * can be marked workable too (see ManageTypesModal), this is just what
 * ships by default. */
/** The color bugs are marked with. */
export const BUG_COLOR = '#EB5757';

export const BUILT_IN_ITEM_TYPES: RequirementItemType[] = [
  {
    id: 'requirement',
    label: 'Requirement',
    prefix: 'REQ',
    color: '#5b7cfa',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'goal',
    label: 'Goal',
    prefix: 'GOAL',
    color: '#0FA36B',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'constraint',
    label: 'Constraint',
    prefix: 'CON',
    color: '#F2994A',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'assumption',
    label: 'Assumption',
    prefix: 'ASM',
    color: '#9061F9',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'risk',
    label: 'Risk',
    prefix: 'RISK',
    color: '#F0578C',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'epic',
    label: 'Epic',
    prefix: 'EPIC',
    color: '#8b5cf6',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'dependency',
    label: 'Dependency',
    prefix: 'DEP',
    color: '#f59e0b',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    id: 'ticket',
    label: 'Ticket',
    prefix: 'TICKET',
    color: '#22B8CF',
    isBuiltIn: true,
    isWorkable: true,
  },
  {
    // Work like a ticket, told apart because it is a defect: it can name
    // the release it was found in, and is marked wherever work is shown.
    id: 'bug',
    label: 'Bug',
    prefix: 'BUG',
    color: BUG_COLOR,
    isBuiltIn: true,
    isWorkable: true,
  },
  {
    // A PI objective: what a team intends to deliver in one program
    // increment, with a business value given at planning and scored at the
    // end. Not workable: it is delivered by epics and tickets, which are.
    // See objectives.ts.
    id: 'objective',
    label: 'Objective',
    prefix: 'OBJ',
    color: '#E2B93B',
    isBuiltIn: true,
    isWorkable: false,
  },
  {
    // An architecture decision record. Not workable: a decision documents
    // why the system is shaped the way it is, and has its own lifecycle
    // (proposed, accepted, superseded...) rather than a to-do status. See
    // decisionRecords.ts for its sections and status.
    id: 'decision',
    label: 'Decision',
    prefix: 'ADR',
    color: '#14B8A6',
    isBuiltIn: true,
    isWorkable: false,
  },
];

/**
 * Work that fixes what a vulnerability scan found (domain/security). Not one
 * of BUILT_IN_ITEM_TYPES, which every document has: only a workspace has
 * scans, so only a workspace has this. A document that uses one of its
 * workspace's security tickets gains the type with it, and offers no more.
 */
export const SECURITY_ITEM_TYPE: RequirementItemType = {
  id: 'security',
  label: 'Security Fix',
  prefix: 'SEC',
  color: '#D946EF',
  isBuiltIn: true,
  isWorkable: true,
};

/** Whether a type is for security work: the one above, or a team's own type
 * for work with the SEC prefix, which a workspace then keeps in its place. */
export const isSecurityType = (
  type: Pick<RequirementItemType, 'id' | 'prefix' | 'isWorkable'> | undefined,
): boolean =>
  type !== undefined &&
  (type.id === SECURITY_ITEM_TYPE.id ||
    (type.isWorkable && type.prefix.toUpperCase() === SECURITY_ITEM_TYPE.prefix));

export const isSecurityItem = (
  doc: Pick<RequirementsDocument, 'itemTypes'>,
  item: RequirementItem,
): boolean => isSecurityType(doc.itemTypes.find((type) => type.id === item.typeId));

/** The security type a workspace still lacks, under a prefix nothing of its
 * own has; null when it has one. */
export function securityTypeToAdd(
  existing: readonly Pick<RequirementItemType, 'id' | 'prefix' | 'isWorkable'>[],
): RequirementItemType | null {
  if (existing.some(isSecurityType)) return null;
  const prefixes = new Set(existing.map((type) => (type.prefix ?? '').toUpperCase()));
  let prefix = SECURITY_ITEM_TYPE.prefix;
  for (let n = 2; prefixes.has(prefix); n++) prefix = `${SECURITY_ITEM_TYPE.prefix}${n}`;
  return { ...SECURITY_ITEM_TYPE, prefix };
}

/** The types a document offers for an item of its own. */
export const typesForDocument = (types: readonly RequirementItemType[]): RequirementItemType[] =>
  types.filter((type) => type.id !== SECURITY_ITEM_TYPE.id);

/** The starting status for a newly-created item of the given type -
 * "todo" for a workable type (a Ticket, or any custom type marked
 * workable), or undefined for a non-workable type, since status isn't a
 * meaningful concept for a purely descriptive item like a Requirement or
 * Goal. */
export function defaultStatusForType(
  doc: RequirementsDocument,
  typeId: string,
): RequirementStatus | undefined {
  const type = getItemType(doc, typeId);
  return type?.isWorkable ? 'todo' : undefined;
}

/** Whether `item` is currently displaying/eligible for a status at all -
 * true only when its type is marked workable. Centralizes the "look up
 * the type, check the flag" pattern so display code (which item cards
 * show a StatusPicker) and future dependency-order views (which items
 * even appear) share one source of truth rather than each re-deriving it. */
/**
 * Whether a type is for bugs: the built-in one, or a team's own type with
 * the BUG prefix - which a document made before the built-in existed keeps
 * in its place (see builtInTypesToAdd).
 */
export function isBugType(type: Pick<RequirementItemType, 'id' | 'prefix'> | undefined): boolean {
  return type !== undefined && (type.id === 'bug' || type.prefix.toUpperCase() === 'BUG');
}

export function isBugItem(doc: RequirementsDocument, item: RequirementItem): boolean {
  return isBugType(getItemType(doc, item.typeId));
}

export function isItemWorkable(doc: RequirementsDocument, item: RequirementItem): boolean {
  const type = getItemType(doc, item.typeId);
  return type?.isWorkable ?? false;
}

/** Mirrors the issue-link conventions from Jira/GitLab. "Relates to" is
 * symmetric (label === inverseLabel, direction is not meaningful);
 * "Blocks"/"Duplicates" are directional, each with a distinct inverse
 * shown when viewing the relationship from the other item. */
export const BUILT_IN_RELATIONSHIP_TYPES: RelationshipType[] = [
  {
    id: 'relates-to',
    label: 'Relates to',
    inverseLabel: 'Relates to',
    color: '#8b90a0',
    isBuiltIn: true,
    isBlocking: false,
  },
  {
    id: 'parent-of',
    label: 'Parent of',
    inverseLabel: 'Child of',
    color: '#8b5cf6',
    isBuiltIn: true,
    isBlocking: false,
  },
  {
    id: 'blocks',
    label: 'Blocks',
    inverseLabel: 'Is blocked by',
    color: '#F0578C',
    isBuiltIn: true,
    isBlocking: true,
  },
  {
    id: 'depends-on',
    label: 'Depends on',
    inverseLabel: 'Depended on by',
    color: '#f59e0b',
    isBuiltIn: true,
    isBlocking: true,
    // "A depends on B": B, the to item, is the one that must come first.
    blockerSide: 'to',
  },
  {
    id: 'duplicates',
    label: 'Duplicates',
    inverseLabel: 'Is duplicated by',
    color: '#F2994A',
    isBuiltIn: true,
    isBlocking: false,
  },
  {
    // A decision answering a requirement, constraint or risk - the link
    // that lets a requirement show "here is how we chose to meet this".
    id: 'addresses',
    label: 'Addresses',
    inverseLabel: 'Is addressed by',
    color: '#14B8A6',
    isBuiltIn: true,
    isBlocking: false,
  },
  {
    // A newer decision replacing an older one. Not blocking: it records
    // history, not an ordering of work.
    id: 'supersedes',
    label: 'Supersedes',
    inverseLabel: 'Is superseded by',
    color: '#64748B',
    isBuiltIn: true,
    isBlocking: false,
  },
];

export function getItemType(
  doc: RequirementsDocument,
  typeId: string,
): RequirementItemType | undefined {
  return doc.itemTypes.find((t) => t.id === typeId);
}

/** Adds whichever current built-in item types are missing from
 * `itemTypes`, leaving everything already there (built-in or custom)
 * completely untouched. Needed because a document saved before a given
 * built-in existed - e.g. before "Ticket" was added - has SOME item
 * types already, so the old "populate only if the list is empty" check
 * never ran for it: that check only handled a brand-new document with
 * zero types, not one simply missing a built-in added after it was
 * saved. Idempotent - calling this on a document that already has every
 * current built-in returns the array unchanged.
 *
 * A missing built-in whose prefix a custom type already uses is NOT
 * added (see builtInTypesToAdd). */
export function withMissingBuiltInTypes(itemTypes: RequirementItemType[]): RequirementItemType[] {
  const existingIds = new Set<string>();
  const deduped: RequirementItemType[] = [];
  for (const t of itemTypes) {
    if (!existingIds.has(t.id)) {
      existingIds.add(t.id);
      deduped.push(t);
    }
  }
  const missing = builtInTypesToAdd(deduped);
  return missing.length > 0 ? [...deduped, ...missing] : deduped;
}

/**
 * The built-in item types a document holding `existing` still lacks, and
 * can safely gain.
 *
 * Skips one whose prefix is already taken by a type the document has. A
 * built-in added after people started using the app (Decision, "ADR") can
 * collide with a custom type someone made for the same purpose before it
 * existed; adding it anyway would make "ADR-1" ambiguous, which is exactly
 * what isPrefixTaken exists to prevent. Their own type keeps working, and
 * nothing of theirs changes.
 *
 * Shared by the file path (withMissingBuiltInTypes) and the collaborative
 * path (topUpBuiltInTypes in yjsRequirementsStore) so the two can't
 * disagree about what a document should gain.
 */
export function builtInTypesToAdd(
  existing: readonly Pick<RequirementItemType, 'id' | 'prefix'>[],
): RequirementItemType[] {
  const ids = new Set(existing.map((t) => t.id));
  const prefixes = new Set(existing.map((t) => (t.prefix ?? '').toUpperCase()));
  return BUILT_IN_ITEM_TYPES.filter((t) => !ids.has(t.id) && !prefixes.has(t.prefix.toUpperCase()));
}

/** Same reasoning as withMissingBuiltInTypes, for relationship types -
 * kept as a mirrored, separate function (rather than one generic helper)
 * since the two lists have different shapes and this stays simple to
 * read at each call site about which kind of type it's merging. */
export function withMissingBuiltInRelationshipTypes(
  relationshipTypes: RelationshipType[],
): RelationshipType[] {
  const existingIds = new Set<string>();
  const deduped: RelationshipType[] = [];
  for (const t of relationshipTypes) {
    if (!existingIds.has(t.id)) {
      existingIds.add(t.id);
      deduped.push(t);
    }
  }
  const missing = BUILT_IN_RELATIONSHIP_TYPES.filter((t) => !existingIds.has(t.id));
  return missing.length > 0 ? [...deduped, ...missing] : deduped;
}

/** True if `prefix` (case-insensitive) is already used by another type in
 * the document - two types sharing a prefix would make generated ids
 * ambiguous (which type does "REQ-3" belong to?), so this must be checked
 * before adding or renaming a custom type's prefix. `excludeTypeId` lets a
 * type be checked against everyone ELSE while editing itself. */
export function isPrefixTaken(
  doc: RequirementsDocument,
  prefix: string,
  excludeTypeId?: string,
): boolean {
  const normalized = prefix.trim().toUpperCase();
  return doc.itemTypes.some((t) => t.id !== excludeTypeId && t.prefix.toUpperCase() === normalized);
}

/** Generates the next id for `typeId` (e.g. "REQ-1", then "REQ-2"...) and
 * returns the updated sequence map to store back onto the document -
 * doesn't mutate `doc`, matching the immutable-update pattern used
 * throughout this app's state.
 * Fills gaps if items were deleted (e.g. if DEP-2 was deleted from DEP-1 and DEP-3,
 * the next item generated will be DEP-2, then DEP-4). */
export function getNextAvailableIdForType(
  doc: RequirementsDocument,
  typeId: string,
  extraOccupiedIds?: Set<string>,
): string {
  const type = getItemType(doc, typeId);
  if (!type) throw new Error(`Unknown requirement item type: ${typeId}`);
  const prefix = type.prefix;
  const existingIds = new Set(doc.items.map((i) => i.id));
  if (extraOccupiedIds) {
    for (const id of extraOccupiedIds) existingIds.add(id);
  }
  let n = 1;
  while (existingIds.has(`${prefix}-${n}`)) {
    n++;
  }
  return `${prefix}-${n}`;
}

export function generateItemId(
  doc: RequirementsDocument,
  typeId: string,
): { id: string; nextSequence: Record<string, number> } {
  const type = getItemType(doc, typeId);
  if (!type) throw new Error(`Unknown requirement item type: ${typeId}`);
  const id = getNextAvailableIdForType(doc, typeId);
  const match = new RegExp(`^${type.prefix}-(\\d+)$`).exec(id);
  const seqNum = match ? parseInt(match[1], 10) : (doc.nextSequence[typeId] ?? 1);
  return {
    id,
    nextSequence: {
      ...doc.nextSequence,
      [typeId]: Math.max(doc.nextSequence[typeId] ?? 1, seqNum + 1),
    },
  };
}

export function getCategory(
  doc: RequirementsDocument,
  categoryId: string | undefined,
): RequirementCategory | undefined {
  if (!categoryId) return undefined;
  return doc.categories.find((c) => c.id === categoryId);
}

/**
 * How many items currently carry this type. A type with a non-zero count
 * cannot be deleted: an item's whole identity (its display id, "WID-3")
 * is built from its type's prefix, so there's no coherent state to leave
 * those items in once the type is gone - and deleting them along with it
 * quietly destroys work that has nothing to do with the type definition
 * the person was actually trying to tidy up.
 */
export function countItemsUsingType(doc: RequirementsDocument, typeId: string): number {
  let count = 0;
  for (const item of doc.items) {
    if (item.typeId === typeId) count++;
  }
  return count;
}

/**
 * How many items are currently assigned to this category. Unlike a type,
 * this is NOT a barrier to deletion - categoryId is an optional label,
 * and dropping it leaves the item completely intact and merely
 * uncategorized. The count exists so the person can be told what a
 * delete will touch before they confirm it, not to block them.
 */
export function countItemsUsingCategory(doc: RequirementsDocument, categoryId: string): number {
  let count = 0;
  for (const item of doc.items) {
    if (item.categoryId === categoryId) count++;
  }
  return count;
}

/** Cycled by category creation order rather than assigned by the user -
 * categories are meant to be quick to create (type a name, done), and
 * asking for a color up front on every one would add friction that item
 * types (created far less often, and tied to id generation) can more
 * reasonably ask for. */
const CATEGORY_COLOR_PALETTE = [
  '#5b7cfa',
  '#0FA36B',
  '#F2994A',
  '#9061F9',
  '#F0578C',
  '#22B8CF',
  '#EAB308',
  '#84CC16',
];

export function nextCategoryColor(doc: RequirementsDocument): string {
  return CATEGORY_COLOR_PALETTE[doc.categories.length % CATEGORY_COLOR_PALETTE.length];
}

function nextCategoryId(doc: RequirementsDocument): string {
  let n = 1;
  while (doc.categories.some((c) => c.id === `category-${n}`)) n++;
  return `category-${n}`;
}

/** Case-insensitive match against existing category labels, since "Auth"
 * and "auth" being treated as different categories would be a confusing
 * way to end up with near-duplicate groups. */
export function findCategoryByLabel(
  doc: RequirementsDocument,
  label: string,
): RequirementCategory | undefined {
  const normalized = label.trim().toLowerCase();
  return doc.categories.find((c) => c.label.toLowerCase() === normalized);
}

/** Creates a new category (or returns the existing one if `label` already
 * matches, case-insensitively - typing an existing category's name is
 * treated as "use that one," not "make a duplicate") and returns the
 * updated categories array to store back onto the document. */
export function createCategory(
  doc: RequirementsDocument,
  label: string,
): { category: RequirementCategory; categories: RequirementCategory[] } {
  const trimmed = label.trim();
  const existing = findCategoryByLabel(doc, trimmed);
  if (existing) return { category: existing, categories: doc.categories };
  const category: RequirementCategory = {
    id: nextCategoryId(doc),
    label: trimmed,
    color: nextCategoryColor(doc),
  };
  return { category, categories: [...doc.categories, category] };
}

/** Matches #REQ-3 style references: a prefix starting with a letter,
 * alphanumeric after that, a hyphen, then digits. Deliberately permissive
 * on the prefix shape (not hardcoded to the 5 built-in prefixes) so
 * references to custom types' ids match too. */
export const REFERENCE_PATTERN = /#([A-Za-z][A-Za-z0-9]*-\d+)\b/g;

/**
 * The same, or a whole link to an item of a named document, which holds an
 * "#ID" of that document's (documentReferences.ts) and is matched first so
 * that it is never taken for one of this document's.
 */
const REFERENCE_OR_DOCUMENT_LINK = new RegExp(
  `\\[#[A-Za-z][A-Za-z0-9]*-\\d+\\]\\(\\?doc=[^\\s)]+(?: "[^"\\n]*")?\\)|${REFERENCE_PATTERN.source}`,
  'g',
);

export interface ParsedReference {
  /** The full matched text including the #, e.g. "#REQ-3". */
  raw: string;
  /** Just the id, e.g. "REQ-3". */
  id: string;
  index: number;
}

/** Finds every #ID-style reference in `text`, valid or not - callers that
 * only care about references to items that actually exist should cross
 * check the result against the document's items themselves. */
export function findReferences(text: string): ParsedReference[] {
  const results: ParsedReference[] = [];
  const regex = new RegExp(REFERENCE_PATTERN);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    results.push({ raw: match[0], id: match[1], index: match.index });
    // A zero-width match would infinite-loop exec(); REFERENCE_PATTERN
    // always consumes at least "#X-0"'s worth of characters so this
    // shouldn't happen in practice, but guarding costs nothing.
    if (match[0].length === 0) regex.lastIndex++;
  }
  return results;
}

/** Rewrites #REQ-3 style references into standard markdown links, but ONLY
 * for ids that actually exist in `doc` - a typo'd or since-deleted id is
 * left as plain text rather than becoming a dead link. Uses a custom
 * "#ref:ID" URL scheme (not a real anchor) specifically so the rendering
 * layer can detect and intercept clicks on these - see RequirementBody's
 * custom `a` component override, which distinguishes this scheme from a
 * genuine external link and scrolls to the item instead of navigating.
 * `addressOf` gives the address of an item that is not in `doc` but can be
 * opened elsewhere, or null. */
export function resolveReferencesToMarkdownLinks(
  text: string,
  doc: RequirementsDocument,
  addressOf?: (id: string) => string | null,
): string {
  const existingIds = new Set(doc.items.map((i) => i.id));
  return text.replace(REFERENCE_OR_DOCUMENT_LINK, (fullMatch, id: string | undefined) => {
    if (!id) return fullMatch;
    if (!existingIds.has(id)) {
      const address = addressOf?.(id);
      return address ? `[${fullMatch}](${address})` : fullMatch;
    }
    return `[${fullMatch}](#ref:${id})`;
  });
}

/** Updates all `#oldId` and `#ref:oldId` references in markdown text to `#newId` and `#ref:newId`.
 * A link to an item of a named document is left alone: its id is that document's. */
export function updateItemReferencesInText(text: string, oldId: string, newId: string): string {
  if (!text || oldId === newId) return text;
  const escapedOldId = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isOld = new RegExp(`^#(ref:)?${escapedOldId}$`);
  const either = new RegExp(
    `${REFERENCE_OR_DOCUMENT_LINK.source}|#(?:ref:)?${escapedOldId}\\b`,
    'g',
  );
  return text.replace(either, (match) => {
    const old = isOld.exec(match);
    return old ? `#${old[1] ?? ''}${newId}` : match;
  });
}

/** Updates all `fromItemId` and `toItemId` occurrences of `oldId` to `newId` across relationships. */
export function updateItemReferencesInRelationships(
  relationships: RequirementRelationship[],
  oldId: string,
  newId: string,
): RequirementRelationship[] {
  if (oldId === newId) return relationships;
  return relationships.map((r) => {
    if (r.fromItemId !== oldId && r.toItemId !== oldId) return r;
    return {
      ...r,
      fromItemId: r.fromItemId === oldId ? newId : r.fromItemId,
      toItemId: r.toItemId === oldId ? newId : r.toItemId,
    };
  });
}

/**
 * Every markdown field an item can hold #ID references in: the body, plus
 * a decision's own sections. Anything that rewrites references (an item's
 * id changing when its type is converted) walks this list, so a reference
 * written in a decision's "Options considered" follows a rename exactly as
 * one in a body does.
 */
export const ITEM_MARKDOWN_FIELDS = [
  'body',
  'decisionOptions',
  'decisionOutcome',
  'decisionConsequences',
] as const satisfies readonly (keyof RequirementItem)[];

export type ItemMarkdownField = (typeof ITEM_MARKDOWN_FIELDS)[number];

/** Updates all references to `oldId` in every markdown field of every item
 * (see ITEM_MARKDOWN_FIELDS). An item with nothing to rewrite keeps its
 * exact object, which the table's memoized rows depend on. */
export function updateItemReferencesInItems(
  items: RequirementItem[],
  oldId: string,
  newId: string,
): RequirementItem[] {
  if (oldId === newId) return items;
  return items.map((item) => {
    let patch: Partial<RequirementItem> | null = null;
    for (const field of ITEM_MARKDOWN_FIELDS) {
      const text = item[field];
      if (!text) continue;
      const updated = updateItemReferencesInText(text, oldId, newId);
      if (updated !== text) (patch ??= {})[field] = updated;
    }
    return patch ? { ...item, ...patch } : item;
  });
}

export function getRelationshipType(
  doc: RequirementsDocument,
  typeId: string,
): RelationshipType | undefined {
  return doc.relationshipTypes.find((t) => t.id === typeId);
}

/** Every relationship touching `itemId`, whether it's on the "from" or
 * "to" side - a relationship is only ever stored once regardless of
 * which item you're viewing it from, so callers looking at one item's
 * card need both directions included in a single list. */
export function getRelationshipsForItem(
  doc: RequirementsDocument,
  itemId: string,
): RequirementRelationship[] {
  return doc.relationships.filter((r) => r.fromItemId === itemId || r.toItemId === itemId);
}

/** The id of the OTHER item in `relationship`, relative to `itemId` -
 * e.g. if itemId is on the "from" side, returns the "to" id, and vice
 * versa. Assumes itemId is actually one side of the relationship, which
 * callers iterating getRelationshipsForItem's results always satisfy. */
export function getOtherItemId(relationship: RequirementRelationship, itemId: string): string {
  return relationship.fromItemId === itemId ? relationship.toItemId : relationship.fromItemId;
}

/** The direction-correct label for `relationship` as seen from `itemId`'s
 * side - e.g. viewing a "Blocks" relationship from the blocked item
 * returns the type's inverseLabel ("Is blocked by"), not its forward
 * label, since that item doesn't "block", it "is blocked by". */
export function getRelationshipLabelForItem(
  relationship: RequirementRelationship,
  type: RelationshipType,
  itemId: string,
): string {
  return relationship.fromItemId === itemId ? type.label : type.inverseLabel;
}

/** Exported so a store operation that creates a relationship alongside
 * other changes (see addChildItem below) can mint an id in exactly the
 * same format addRelationship does, rather than inventing a second one. */
export function generateRelationshipId(): string {
  return `rel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** The built-in "Depends on" type. Documents saved before blockerSide
 * existed hold it without one, so its direction is also known by id. */
export const DEPENDS_ON_RELATIONSHIP_TYPE_ID = 'depends-on';

/**
 * Which end of a blocking relationship has to be finished first.
 *
 * A relationship is stored once, as "from <label> to". For "Blocks" the
 * from item is the blocker; for "Depends on" it is the other way round: in
 * "A depends on B", A is the from item and B is what must come first.
 * Everything that orders work reads the direction through here. Reading
 * fromItemId as the blocker for every blocking type is what made the sprint
 * board demand that A be scheduled before B when A depended on B.
 */
export function blockerSideOf(type: RelationshipType): 'from' | 'to' {
  return type.blockerSide ?? (type.id === DEPENDS_ON_RELATIONSHIP_TYPE_ID ? 'to' : 'from');
}

/** One ordering constraint: `blockerId` has to be finished before
 * `blockedId`, whichever way round the relationship behind it is stored. */
export interface BlockingEdge {
  relationship: RequirementRelationship;
  blockerId: string;
  blockedId: string;
}

/** Every relationship of a blocking type, as an ordering constraint. */
export function getBlockingEdges(
  relationships: RequirementRelationship[],
  relationshipTypes: RelationshipType[],
): BlockingEdge[] {
  const sideByTypeId = new Map<string, 'from' | 'to'>();
  for (const type of relationshipTypes) {
    if (type.isBlocking) sideByTypeId.set(type.id, blockerSideOf(type));
  }
  const edges: BlockingEdge[] = [];
  for (const relationship of relationships) {
    const side = sideByTypeId.get(relationship.typeId);
    if (!side) continue;
    edges.push(
      side === 'from'
        ? { relationship, blockerId: relationship.fromItemId, blockedId: relationship.toItemId }
        : { relationship, blockerId: relationship.toItemId, blockedId: relationship.fromItemId },
    );
  }
  return edges;
}

/**
 * Whether adding the constraint "`blockerId` before `blockedId`" would
 * create a cycle in the blocking-dependency graph - true if `blockedId`
 * can already (transitively) reach `blockerId` via existing blocking
 * relationships, since adding this edge would then close the loop back to
 * where it started. Walks every relationship whose TYPE has isBlocking
 * set, each in its own direction (see blockerSideOf), so a cycle formed by
 * mixing "Blocks" with "Depends on" or a custom blocking type is caught
 * just as reliably as one within a single type. A self-loop is always
 * treated as a cycle.
 */
export function wouldCreateCycle(
  doc: RequirementsDocument,
  blockerId: string,
  blockedId: string,
): boolean {
  if (blockerId === blockedId) return true;
  const adjacency = new Map<string, string[]>();
  for (const edge of getBlockingEdges(doc.relationships, doc.relationshipTypes)) {
    const list = adjacency.get(edge.blockerId) ?? [];
    list.push(edge.blockedId);
    adjacency.set(edge.blockerId, list);
  }
  const visited = new Set<string>();
  const stack = [blockedId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === blockerId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) stack.push(next);
  }
  return false;
}

/** Whether the blocking relationships, taken together, go round in a circle. */
export function hasBlockingCycle(doc: RequirementsDocument): boolean {
  const adjacency = new Map<string, string[]>();
  for (const edge of getBlockingEdges(doc.relationships, doc.relationshipTypes)) {
    if (edge.blockerId === edge.blockedId) return true;
    adjacency.set(edge.blockerId, [...(adjacency.get(edge.blockerId) ?? []), edge.blockedId]);
  }
  // 1: on the path being walked; 2: finished, and no circle through it.
  const state = new Map<string, 1 | 2>();
  for (const start of adjacency.keys()) {
    if (state.has(start)) continue;
    const path: { id: string; next: number }[] = [{ id: start, next: 0 }];
    state.set(start, 1);
    while (path.length > 0) {
      const top = path[path.length - 1];
      const child = (adjacency.get(top.id) ?? [])[top.next++];
      if (child === undefined) {
        state.set(top.id, 2);
        path.pop();
      } else if (state.get(child) === 1) {
        return true;
      } else if (!state.has(child)) {
        state.set(child, 1);
        path.push({ id: child, next: 0 });
      }
    }
  }
  return false;
}

/**
 * `doc` with a custom blocking relationship type read the other way round:
 * which of its two items has to be finished first. Every relationship of
 * that type changes meaning with it, which is the point - it is how a type
 * created the wrong way round is put right.
 *
 * Null when it cannot be done: the type is built in, is not blocking, or
 * turning it round would leave the blocking relationships going in a circle
 * with those of other types.
 */
export function withBlockerSide(
  doc: RequirementsDocument,
  typeId: string,
  blockerSide: 'from' | 'to',
): RequirementsDocument | null {
  const type = doc.relationshipTypes.find((t) => t.id === typeId);
  if (!type || type.isBuiltIn || !type.isBlocking) return null;
  if (blockerSideOf(type) === blockerSide) return doc;
  const next = {
    ...doc,
    relationshipTypes: doc.relationshipTypes.map((t) =>
      t.id === typeId ? { ...t, blockerSide } : t,
    ),
  };
  return hasBlockingCycle(next) ? null : next;
}

/** The built-in hierarchy relationship ("Parent of" / "Child of"). The
 * Requirements view's epic grouping, the timeline's epic scheduling and
 * the child quick-add all build on this one type id. */
export const PARENT_OF_RELATIONSHIP_TYPE_ID = 'parent-of';

/**
 * Whether adding `parentId` "Parent of" `childId` would make an item its
 * own ancestor - true if `parentId` is already (transitively) a
 * descendant of `childId`, or if the two are the same item.
 *
 * Needed separately from wouldCreateCycle because "Parent of" is
 * deliberately NOT a blocking type (it says nothing about ordering), so
 * the blocking-graph check never sees it. A loop in the hierarchy used to
 * be harmless, but anything that walks the hierarchy - the epic grouping
 * in the Requirements view, nested epics in particular - would otherwise
 * have to cope with an infinite ancestry.
 */
export function wouldCreateParentCycle(
  doc: RequirementsDocument,
  parentId: string,
  childId: string,
): boolean {
  if (parentId === childId) return true;
  const childrenByParent = new Map<string, string[]>();
  for (const rel of doc.relationships) {
    if (rel.typeId !== PARENT_OF_RELATIONSHIP_TYPE_ID) continue;
    const list = childrenByParent.get(rel.fromItemId) ?? [];
    list.push(rel.toItemId);
    childrenByParent.set(rel.fromItemId, list);
  }
  const visited = new Set<string>();
  const stack = [childId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === parentId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of childrenByParent.get(current) ?? []) stack.push(next);
  }
  return false;
}

export interface AddRelationshipResult {
  relationships: RequirementRelationship[];
  /** Non-null only when the request was rejected for a reason worth
   * telling the user about - a silently-ignored exact duplicate isn't
   * treated as an error here, since re-clicking something that already
   * exists isn't really a mistake worth surfacing. */
  error: string | null;
}

/**
 * Adds a new relationship if it's valid, returning the updated
 * relationships array plus an error reason - or the original array
 * unchanged (with a non-null error where the rejection is worth telling
 * the user about) if the request was invalid, so callers don't need to
 * pre-validate themselves. Rejects a self-relationship, an exact
 * duplicate of an existing relationship (silently, not treated as an
 * error), and - for a blocking-type relationship specifically - anything
 * that would create a circular dependency.
 */
export function addRelationship(
  doc: RequirementsDocument,
  typeId: string,
  fromItemId: string,
  toItemId: string,
): AddRelationshipResult {
  if (fromItemId === toItemId) {
    return {
      relationships: doc.relationships,
      error: "An item can't have a relationship with itself.",
    };
  }
  const isDuplicate = doc.relationships.some(
    (r) => r.typeId === typeId && r.fromItemId === fromItemId && r.toItemId === toItemId,
  );
  if (isDuplicate) {
    return { relationships: doc.relationships, error: null };
  }
  const type = getRelationshipType(doc, typeId);
  const blockerFirst = !type || blockerSideOf(type) === 'from';
  if (
    type?.isBlocking &&
    wouldCreateCycle(
      doc,
      blockerFirst ? fromItemId : toItemId,
      blockerFirst ? toItemId : fromItemId,
    )
  ) {
    return {
      relationships: doc.relationships,
      error: "That would create a circular dependency, so it wasn't added.",
    };
  }
  if (
    typeId === PARENT_OF_RELATIONSHIP_TYPE_ID &&
    wouldCreateParentCycle(doc, fromItemId, toItemId)
  ) {
    return {
      relationships: doc.relationships,
      error: "That would make an item its own ancestor, so it wasn't added.",
    };
  }
  const newRelationship: RequirementRelationship = {
    id: generateRelationshipId(),
    typeId,
    fromItemId,
    toItemId,
  };
  return { relationships: [...doc.relationships, newRelationship], error: null };
}

export interface ChildItemParts {
  item: RequirementItem;
  relationship: RequirementRelationship;
  nextSequence: Record<string, number>;
}

/**
 * The pieces needed to create a new item of `typeId` already linked as a
 * child of `parentId` ("Parent of", from parent to child) - returned as
 * parts rather than a whole new document so each store can apply them
 * the way it applies everything else (a closure variable, an updater
 * against externally-owned state). Returns null when the parent or the
 * type doesn't exist, so nothing is created half-linked.
 *
 * No cycle check is needed: the child is brand new, so it can't already
 * be an ancestor of anything.
 */
export function buildChildItemParts(
  doc: RequirementsDocument,
  parentId: string,
  typeId: string,
  title = '',
  body = '',
): ChildItemParts | null {
  if (!doc.items.some((i) => i.id === parentId)) return null;
  if (!getItemType(doc, typeId)) return null;
  const { id, nextSequence } = generateItemId(doc, typeId);
  return {
    item: {
      id,
      typeId,
      title,
      body,
      status: defaultStatusForType(doc, typeId),
      history: [createdEntry()],
    },
    relationship: {
      id: generateRelationshipId(),
      typeId: PARENT_OF_RELATIONSHIP_TYPE_ID,
      fromItemId: parentId,
      toItemId: id,
    },
    nextSequence,
  };
}
