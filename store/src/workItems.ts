/**
 * A workspace's official work items (docs/workspace-plan.md).
 *
 * A plan starts in a document. Once a team commits to it, the document's
 * workable items and epics are promoted: they stop being part of the
 * document and become rows the workspace owns, each with an id like
 * `ENG-412` that is minted here, never changes and is never used twice.
 *
 * They are rows, not a CRDT and not an event log: an edit is a patch to
 * named fields, the last write to a field wins, and every change appends to
 * the item's history, which is never compacted. Every change also raises
 * the workspace's item sequence (`seq`); a reader asks for what changed
 * after the value it last saw.
 *
 * An item is canceled, not deleted. `remove` exists for the one case the
 * design allows (the document it came from is gone and nothing links to
 * it); whether the document is gone is the caller's to establish.
 *
 * This module stores items and keeps them consistent. It does not check who
 * is asking, nor whether a sprint or a milestone an item names exists; the
 * route handlers do that before they call anything here.
 *
 * The in-memory store below and the PostgreSQL one in postgresWorkItems.ts
 * have the same contract; scripts/verify-work-items-contract.ts runs one
 * suite against both.
 */
import { randomUUID } from 'node:crypto';

export type WorkItemStatus = 'todo' | 'in-progress' | 'done' | 'canceled';
export const WORK_ITEM_STATUSES: readonly WorkItemStatus[] = [
  'todo',
  'in-progress',
  'done',
  'canceled',
];

export type FeatureStatus = 'on-track' | 'at-risk' | 'off-track';

/** A kind of official item. The workspace owns the list. */
export interface WorkItemType {
  id: string;
  name: string;
  color: string;
  /** An epic groups work and has no status of its own. */
  isEpic: boolean;
}

/** An item in a document, by the key the document stores it under. Never
 * its display id, which can change. */
export interface DocumentItemRef {
  docId: string;
  itemKey: string;
}

/** What can be set on an item. */
export interface WorkItemFields {
  typeId: string;
  title: string;
  /** Markdown. */
  body: string;
  status: WorkItemStatus;
  /** A sprint of the workspace's cadence. Absent: the backlog. */
  sprintId?: string;
  /** These three name things in the workspace's team, which the store does
   * not parse. They are kept as given. */
  assigneeId?: string;
  priorityId?: string;
  championIds?: string[];
  points?: number;
  /** A milestone of the workspace's cadence. */
  milestoneId?: string;
  tags?: string[];
  /** Where a champion says a feature stands, when that is not what the
   * plan works out to. */
  featureStatus?: FeatureStatus;
  featureStatusNote?: string;
  /** YYYY-MM-DD. */
  featureStatusSetAt?: string;
  /** The descriptive items, in documents, this came from or satisfies. */
  refs?: DocumentItemRef[];
}

export interface WorkItem extends WorkItemFields {
  /** The `n` of `<KEY>-<n>`. */
  number: number;
  /** The item it was promoted from. Absent on one made in the workspace. */
  origin?: DocumentItemRef;
  /** The item sequence at its last change. */
  seq: number;
  /** A user id, or null once that account is gone. */
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

export type WorkItemRelationship = 'parent-of' | 'blocks';
export const WORK_ITEM_RELATIONSHIPS: readonly WorkItemRelationship[] = ['parent-of', 'blocks'];

/** `from` is the parent of `to`, or has to be finished before it. */
export interface WorkItemLink {
  from: number;
  to: number;
  relationship: WorkItemRelationship;
}

/** One field of one item, changed. `field` is `created` for the row that
 * records the item being made, and `removed` is never seen: a removed
 * item's history goes with it. */
export interface WorkItemChange {
  number: number;
  at: string;
  userId: string | null;
  field: string;
  /** Absent where the field had no value. */
  from?: unknown;
  to?: unknown;
}

export interface WorkItemsSnapshot {
  seq: number;
  /** Null until an owner chooses it. */
  key: string | null;
  types: WorkItemType[];
  /** Every item, or with `since` those changed after it, by number. */
  items: WorkItem[];
  /** Every link. */
  links: WorkItemLink[];
  /** Numbers removed after `since`; empty without it. */
  removed: number[];
}

/** A fields patch: a key that is present is set, and `null` clears it. */
export type WorkItemPatch = {
  [K in keyof WorkItemFields]?: WorkItemFields[K] | null;
};

export interface NewWorkItem extends Partial<WorkItemFields> {
  typeId: string;
  title: string;
}

export interface PromotedItem extends Omit<Partial<WorkItemFields>, 'typeId'> {
  /** The key the document stores it under. */
  itemKey: string;
  /** The name of its type in the document, matched to the workspace's. */
  typeName: string;
  title: string;
}

export interface Promotion {
  docId: string;
  /** The document's types that the items use. One the workspace has no
   * type of the same name for is added to the workspace. */
  types: Array<Omit<WorkItemType, 'id'>>;
  items: PromotedItem[];
  /** Links to make. An end is an item of this document by its key (one in
   * this promotion, or promoted before it), or an official item by its
   * number. */
  links: Array<{
    from: string | number;
    to: string | number;
    relationship: WorkItemRelationship;
  }>;
}

export interface PromotionResult {
  /** The number each item has, by its key in the document: those minted
   * now and those the document had promoted before. */
  numbers: Record<string, number>;
  /** How many were minted now. */
  minted: number;
  seq: number;
}

export type WorkItemErrorReason = 'not-found' | 'invalid' | 'conflict' | 'no-key';

export class WorkItemError extends Error {
  readonly reason: WorkItemErrorReason;
  constructor(message: string, reason: WorkItemErrorReason) {
    super(message);
    this.name = 'WorkItemError';
    this.reason = reason;
  }
}

export const MAX_WORK_ITEM_TYPES = 100;
export const MAX_PROMOTED_ITEMS = 2000;
export const MAX_PROMOTED_LINKS = 10_000;
export const MAX_WORK_ITEM_TITLE = 500;
export const MAX_WORK_ITEM_BODY = 100_000;
export const MAX_WORK_ITEM_LIST = 50;
const MAX_NOTE = 2000;
const MAX_NAME = 200;

const ID = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,199}$/;
const KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;

const invalid = (message: string): never => {
  throw new WorkItemError(message, 'invalid');
};

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(`${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function id(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value)) {
    invalid(`${what} must be an id: letters, digits and _ : . - only, at most 200 characters.`);
  }
  return value as string;
}

function text(value: unknown, what: string, max: number, required = false): string {
  if (typeof value !== 'string') invalid(`${what} must be text.`);
  const trimmed = required ? (value as string).trim() : (value as string);
  if (required && trimmed === '') invalid(`${what} must not be empty.`);
  if (trimmed.length > max) invalid(`${what} is longer than ${max} characters.`);
  return trimmed;
}

function list(value: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(value)) invalid(`${what} must be a list.`);
  if ((value as unknown[]).length > max) invalid(`${what} has more than ${max} entries.`);
  return value as unknown[];
}

function documentItemRef(value: unknown, what: string): DocumentItemRef {
  const source = record(value, what);
  return {
    docId: id(source.docId, `${what}.docId`),
    itemKey: id(source.itemKey, `${what}.itemKey`),
  };
}

/** The workspace's key, as it is kept: upper case. */
export function normalizeKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!KEY.test(key)) {
    invalid('A key is 2 to 10 letters and digits, starting with a letter, for example ENG.');
  }
  return key;
}

export function normalizeType(input: unknown): Omit<WorkItemType, 'id'> & { id?: string } {
  const source = record(input, 'A type');
  const color = source.color === undefined ? '#8A94A6' : source.color;
  if (typeof color !== 'string' || !COLOR.test(color))
    invalid("A type's color must be a hex color.");
  return {
    ...(source.id === undefined ? {} : { id: id(source.id, "A type's id") }),
    name: text(source.name, "A type's name", MAX_NAME, true),
    color: color as string,
    isEpic: source.isEpic === true,
  };
}

type FieldReader = (value: unknown) => unknown;

/** How each field is read from a request. A reader returns the value to
 * keep, or `undefined` for one that amounts to nothing (an empty list). */
const FIELDS: { [K in keyof WorkItemFields]-?: FieldReader } = {
  typeId: (value) => id(value, 'typeId'),
  title: (value) => text(value, 'title', MAX_WORK_ITEM_TITLE, true),
  body: (value) => text(value, 'body', MAX_WORK_ITEM_BODY),
  status: (value) => {
    if (!WORK_ITEM_STATUSES.includes(value as WorkItemStatus)) {
      invalid(`status must be one of ${WORK_ITEM_STATUSES.join(', ')}.`);
    }
    return value;
  },
  sprintId: (value) => id(value, 'sprintId'),
  assigneeId: (value) => id(value, 'assigneeId'),
  priorityId: (value) => id(value, 'priorityId'),
  championIds: (value) => {
    const ids = [
      ...new Set(list(value, 'championIds', MAX_WORK_ITEM_LIST).map((v) => id(v, 'A champion'))),
    ];
    return ids.length ? ids : undefined;
  },
  points: (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000) {
      invalid('points must be a number from 0 to 100000.');
    }
    return value;
  },
  milestoneId: (value) => id(value, 'milestoneId'),
  tags: (value) => {
    const tags = [
      ...new Set(
        list(value, 'tags', MAX_WORK_ITEM_LIST)
          .map((tag) => text(tag, 'A tag', MAX_NAME).trim())
          .filter(Boolean),
      ),
    ];
    return tags.length ? tags : undefined;
  },
  featureStatus: (value) => {
    if (value !== 'on-track' && value !== 'at-risk' && value !== 'off-track') {
      invalid('featureStatus must be on-track, at-risk or off-track.');
    }
    return value;
  },
  featureStatusNote: (value) => text(value, 'featureStatusNote', MAX_NOTE) || undefined,
  featureStatusSetAt: (value) => {
    if (typeof value !== 'string' || !ISO_DATE.test(value)) {
      invalid('featureStatusSetAt must be a date, YYYY-MM-DD.');
    }
    return value;
  },
  refs: (value) => {
    const seen = new Set<string>();
    const refs = list(value, 'refs', MAX_WORK_ITEM_LIST)
      .map((ref) => documentItemRef(ref, 'A ref'))
      .filter((ref) => {
        const key = `${ref.docId}\u0000${ref.itemKey}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    return refs.length ? refs : undefined;
  },
};
export const WORK_ITEM_FIELDS = Object.keys(FIELDS) as Array<keyof WorkItemFields>;
/** The fields an item always has. */
const REQUIRED: ReadonlySet<string> = new Set(['typeId', 'title', 'body', 'status']);

/** A patch from a request body: only fields that can be set, each checked. */
export function normalizePatch(input: unknown): WorkItemPatch {
  const source = record(input, 'The changes');
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    const read = (FIELDS as Record<string, FieldReader | undefined>)[key];
    if (!read) invalid(`There is no field named ${key} to change.`);
    if (value === null) {
      if (REQUIRED.has(key)) invalid(`${key} cannot be cleared.`);
      patch[key] = null;
      continue;
    }
    const kept = read!(value);
    patch[key] = kept === undefined ? null : kept;
  }
  if (Object.keys(patch).length === 0) invalid('Send at least one field to change.');
  return patch as WorkItemPatch;
}

/** The fields of a new item, with what it has when nothing is said. */
function fieldsOf(source: Record<string, unknown>, typeId: string): WorkItemFields {
  const fields: Record<string, unknown> = { typeId, body: '', status: 'todo' };
  for (const key of WORK_ITEM_FIELDS) {
    if (key === 'typeId') continue;
    const value = source[key];
    if (value === undefined || value === null) continue;
    const kept = FIELDS[key](value);
    if (kept !== undefined) fields[key] = kept;
  }
  if (typeof fields.title !== 'string') invalid('An item needs a title.');
  return fields as unknown as WorkItemFields;
}

export function normalizeNewItem(input: unknown): WorkItemFields {
  const source = record(input, 'An item');
  return fieldsOf(source, id(source.typeId, 'typeId'));
}

export function normalizePromotion(input: unknown): Promotion {
  const source = record(input, 'A promotion');
  const types = list(source.types ?? [], 'types', MAX_WORK_ITEM_TYPES).map((type) => {
    const { name, color, isEpic } = normalizeType(type);
    return { name, color, isEpic };
  });
  const typeNames = new Set(types.map((type) => type.name.toLowerCase()));
  const keys = new Set<string>();
  const items = list(source.items ?? [], 'items', MAX_PROMOTED_ITEMS).map((entry) => {
    const item = record(entry, 'An item');
    const itemKey = id(item.itemKey, "An item's itemKey");
    if (keys.has(itemKey)) invalid(`The item ${itemKey} is listed twice.`);
    keys.add(itemKey);
    const typeName = text(item.typeName, "An item's typeName", MAX_NAME, true);
    if (!typeNames.has(typeName.toLowerCase())) {
      invalid(`The item ${itemKey} has the type ${typeName}, which is not among the types sent.`);
    }
    // The type is settled when the promotion is applied.
    const { typeId: _typeId, ...fields } = fieldsOf(item, 'pending');
    return { ...fields, itemKey, typeName };
  });
  const links = list(source.links ?? [], 'links', MAX_PROMOTED_LINKS).map((entry) => {
    const link = record(entry, 'A link');
    if (!WORK_ITEM_RELATIONSHIPS.includes(link.relationship as WorkItemRelationship)) {
      invalid(`A link's relationship must be one of ${WORK_ITEM_RELATIONSHIPS.join(', ')}.`);
    }
    const end = (value: unknown, what: string): string | number => {
      if (typeof value === 'number') {
        if (!Number.isInteger(value) || value < 1) invalid(`${what} is not an item's number.`);
        return value;
      }
      return id(value, what);
    };
    return {
      from: end(link.from, "A link's from"),
      to: end(link.to, "A link's to"),
      relationship: link.relationship as WorkItemRelationship,
    };
  });
  return { docId: id(source.docId, 'docId'), types, items, links };
}

export function normalizeLink(input: unknown): WorkItemLink {
  const source = record(input, 'A link');
  const number = (value: unknown, what: string) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      invalid(`${what} must be an item's number.`);
    }
    return value as number;
  };
  if (!WORK_ITEM_RELATIONSHIPS.includes(source.relationship as WorkItemRelationship)) {
    invalid(`relationship must be one of ${WORK_ITEM_RELATIONSHIPS.join(', ')}.`);
  }
  return {
    from: number(source.from, 'from'),
    to: number(source.to, 'to'),
    relationship: source.relationship as WorkItemRelationship,
  };
}

// ---------------------------------------------------------------------------
// Rules both stores apply
// ---------------------------------------------------------------------------

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * `item` with `patch` applied, and what changed. Nothing changed is an
 * empty list, and the caller then writes nothing.
 */
export function applyPatch(
  item: WorkItemFields,
  patch: WorkItemPatch,
): { fields: WorkItemFields; changes: Array<Pick<WorkItemChange, 'field' | 'from' | 'to'>> } {
  const fields = { ...item } as Record<string, unknown>;
  const changes: Array<Pick<WorkItemChange, 'field' | 'from' | 'to'>> = [];
  for (const [field, value] of Object.entries(patch)) {
    const before = fields[field];
    const after = value === null ? undefined : value;
    if (sameValue(before, after)) continue;
    if (after === undefined) delete fields[field];
    else fields[field] = after;
    changes.push({
      field,
      ...(before === undefined ? {} : { from: before }),
      ...(after === undefined ? {} : { to: after }),
    });
  }
  return { fields: fields as unknown as WorkItemFields, changes };
}

/**
 * Why `link` cannot be added to `links`, or null. An item has one parent,
 * and neither relationship may come back round to where it started.
 */
export function linkRefusal(links: readonly WorkItemLink[], link: WorkItemLink): string | null {
  if (link.from === link.to) return 'An item cannot be linked to itself.';
  const same = links.filter((other) => other.relationship === link.relationship);
  if (same.some((other) => other.from === link.from && other.to === link.to)) return null;
  if (link.relationship === 'parent-of' && same.some((other) => other.to === link.to)) {
    return `Item ${link.to} already has a parent.`;
  }
  // Would `from` be reached from `to`?
  const next = new Map<number, number[]>();
  for (const other of same) {
    const targets = next.get(other.from);
    if (targets) targets.push(other.to);
    else next.set(other.from, [other.to]);
  }
  const seen = new Set<number>([link.to]);
  const queue = [link.to];
  while (queue.length) {
    const at = queue.pop()!;
    if (at === link.from) {
      return link.relationship === 'parent-of'
        ? 'That would make an item its own ancestor.'
        : 'That would make a circular dependency.';
    }
    for (const target of next.get(at) ?? []) {
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return null;
}

/** Whether `links` already holds `link`. */
export const hasLink = (links: readonly WorkItemLink[], link: WorkItemLink) =>
  links.some(
    (other) =>
      other.from === link.from && other.to === link.to && other.relationship === link.relationship,
  );

/** The id of the workspace's type named `name`, ignoring case. */
export function typeNamed(types: readonly WorkItemType[], name: string): WorkItemType | undefined {
  const wanted = name.trim().toLowerCase();
  return types.find((type) => type.name.toLowerCase() === wanted);
}

export const newTypeId = () => `type-${randomUUID()}`;

/**
 * The links of a promotion, between numbers. `numbers` is what each key of
 * the document stands for and `exists` says whether a number is an item.
 * Throws `invalid` for an end that names nothing.
 */
export function resolvePromotionLinks(
  promotion: Promotion,
  numbers: Record<string, number>,
  exists: (number: number) => boolean,
): WorkItemLink[] {
  const resolve = (end: string | number): number => {
    const number = typeof end === 'number' ? end : numbers[end];
    if (number === undefined || (typeof end === 'number' && !exists(end))) {
      throw new WorkItemError(
        `A link names ${end}, which is not being promoted and is not an item.`,
        'invalid',
      );
    }
    return number;
  };
  return promotion.links.map(({ from, to, relationship }) => ({
    from: resolve(from),
    to: resolve(to),
    relationship,
  }));
}

// ---------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------

export interface WorkItemStore {
  /** The workspace's key, or null. Throws `not-found` for no workspace, as
   * everything here does. */
  key(workspaceId: string): Promise<string | null>;

  /**
   * Sets the key. `conflict` when another workspace has it, or when this
   * workspace has minted an item under a different one: an id that has
   * been given out does not change.
   */
  setKey(workspaceId: string, key: string): Promise<string>;

  /** Everything, or with `since` what changed after it. */
  snapshot(workspaceId: string, since?: number): Promise<WorkItemsSnapshot>;

  /** The item sequence alone, for a reader deciding whether to wait. */
  seq(workspaceId: string): Promise<number>;

  item(workspaceId: string, number: number): Promise<WorkItem>;

  /** Adds a type, or replaces the one with that id. `conflict` when another
   * type has the name. */
  putType(
    workspaceId: string,
    type: Omit<WorkItemType, 'id'> & { id?: string },
  ): Promise<WorkItemType>;

  /** `conflict` while an item has the type. */
  deleteType(workspaceId: string, typeId: string): Promise<void>;

  /** An item made in the workspace, with no document behind it. `no-key`
   * until the workspace has a key; `invalid` for a type it does not have. */
  create(workspaceId: string, fields: WorkItemFields, userId: string | null): Promise<WorkItem>;

  /**
   * Makes a document's items official, all or none.
   *
   * An item this document has promoted before keeps its number and is not
   * changed, so sending a promotion twice mints nothing the second time.
   * A link names its ends by key; `invalid` when a key is neither in this
   * promotion nor promoted before, or when the links break a rule.
   */
  promote(
    workspaceId: string,
    promotion: Promotion,
    userId: string | null,
  ): Promise<PromotionResult>;

  /** Sets fields. Each one that changes is a row of history. `invalid` for
   * a type the workspace does not have. */
  patch(
    workspaceId: string,
    number: number,
    patch: WorkItemPatch,
    userId: string | null,
  ): Promise<WorkItem>;

  /** `conflict` while anything links to it or it has no origin. */
  remove(workspaceId: string, number: number): Promise<void>;

  /** `invalid` when the link breaks a rule (linkRefusal). Adding one that
   * is there changes nothing. */
  link(workspaceId: string, link: WorkItemLink, userId: string | null): Promise<void>;
  unlink(workspaceId: string, link: WorkItemLink, userId: string | null): Promise<void>;

  /** Oldest first. */
  history(workspaceId: string, number: number): Promise<WorkItemChange[]>;

  /**
   * Sends to the backlog every item whose sprint is not in `sprintIds`, and
   * clears every milestone not in `milestoneIds`: called after the cadence
   * loses one. Resolves to how many items changed.
   */
  releaseMissing(
    workspaceId: string,
    cadence: { sprintIds: readonly string[]; milestoneIds: readonly string[] },
  ): Promise<number>;

  /** Whether any item, in any workspace, was promoted from the document. */
  promotedFrom(docId: string): Promise<boolean>;

  // --- What people said about the items ------------------------------------

  /** Every comment in the workspace, oldest first, and a version that
   * changes whenever any of them does. */
  comments(workspaceId: string): Promise<{ version: number; comments: WorkItemComment[] }>;
  commentVersion(workspaceId: string): Promise<number>;
  /**
   * Adds comments as given, ids and times included: one written now, or a
   * document's comments about items it has promoted. One whose id is
   * already there is left as it is, so adding twice is adding once.
   * `not-found` for an item the workspace does not have; `invalid` for a
   * reply to something that is not a thread here.
   */
  addComments(workspaceId: string, comments: WorkItemComment[]): Promise<number>;
  /** Of a thread. `not-found`; `invalid` for a reply. */
  updateComment(
    workspaceId: string,
    commentId: string,
    change: { kind?: WorkItemCommentKind; status?: WorkItemCommentStatus },
  ): Promise<WorkItemComment>;
  /** Removes a comment; a thread goes with its replies. Resolves to what
   * was removed. `not-found`. */
  removeComment(workspaceId: string, commentId: string): Promise<WorkItemComment[]>;
}

export type WorkItemCommentKind = 'comment' | 'needs-resolution';
export type WorkItemCommentStatus = 'open' | 'resolved';

/** Something said about an official item. The same shape as a comment on a
 * document's item (v2/commentRoutes.ts), about an item's number. */
export interface WorkItemComment {
  id: string;
  number: number;
  /** The thread it replies to; null when it starts one. */
  parentId: string | null;
  text: string;
  author: { userId: string; name: string | null };
  createdAt: string;
  /** Of a thread; a reply has neither. */
  kind?: WorkItemCommentKind;
  status?: WorkItemCommentStatus;
  mentions?: { userId: string; name: string }[];
}

/** Why `comments` cannot be added to `existing`, or null. */
export function commentRefusal(
  existing: readonly WorkItemComment[],
  comments: readonly WorkItemComment[],
  hasItem: (number: number) => boolean,
): WorkItemError | null {
  const threads = new Map<string, number>();
  for (const comment of [...existing, ...comments]) {
    if (comment.parentId === null) threads.set(comment.id, comment.number);
  }
  for (const comment of comments) {
    if (!hasItem(comment.number)) {
      return new WorkItemError(`No item ${comment.number}.`, 'not-found');
    }
    if (comment.parentId !== null && threads.get(comment.parentId) !== comment.number) {
      return new WorkItemError('A reply answers a thread about the same item.', 'invalid');
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// In memory
// ---------------------------------------------------------------------------

export interface MemoryWorkItemStoreOptions {
  now?: () => Date;
  workspaceExists?: (workspaceId: string) => Promise<boolean> | boolean;
}

interface MemoryItems {
  seq: number;
  key: string | null;
  nextNumber: number;
  types: WorkItemType[];
  items: Map<number, WorkItem>;
  links: WorkItemLink[];
  history: WorkItemChange[];
  removed: Array<{ number: number; seq: number }>;
  comments: WorkItemComment[];
  commentVersion: number;
}

const copyItem = (item: WorkItem): WorkItem => structuredClone(item);

export function createMemoryWorkItemStore(options: MemoryWorkItemStoreOptions = {}): WorkItemStore {
  const now = options.now ?? (() => new Date());
  const workspaces = new Map<string, MemoryItems>();

  async function of(workspaceId: string): Promise<MemoryItems> {
    if (options.workspaceExists && !(await options.workspaceExists(workspaceId))) {
      throw new WorkItemError(`No workspace ${workspaceId}.`, 'not-found');
    }
    let held = workspaces.get(workspaceId);
    if (!held) {
      held = {
        seq: 0,
        key: null,
        nextNumber: 1,
        types: [],
        items: new Map(),
        links: [],
        history: [],
        removed: [],
        comments: [],
        commentVersion: 0,
      };
      workspaces.set(workspaceId, held);
    }
    return held;
  }

  function existing(held: MemoryItems, number: number): WorkItem {
    const item = held.items.get(number);
    if (!item) throw new WorkItemError(`No item ${number}.`, 'not-found');
    return item;
  }

  function requireType(held: MemoryItems, typeId: string) {
    if (!held.types.some((type) => type.id === typeId)) {
      throw new WorkItemError(`The workspace has no item type ${typeId}.`, 'invalid');
    }
  }

  /** Mints an item. The caller has raised `held.seq` already. */
  function mint(
    held: MemoryItems,
    fields: WorkItemFields,
    origin: DocumentItemRef | undefined,
    userId: string | null,
    at: string,
  ): WorkItem {
    const number = held.nextNumber++;
    const item: WorkItem = {
      ...structuredClone(fields),
      number,
      ...(origin ? { origin } : {}),
      seq: held.seq,
      createdBy: userId,
      createdAt: at,
      updatedBy: userId,
      updatedAt: at,
    };
    held.items.set(number, item);
    held.history.push({ number, at, userId, field: 'created' });
    return item;
  }

  return {
    async key(workspaceId) {
      return (await of(workspaceId)).key;
    },

    async setKey(workspaceId, key) {
      const held = await of(workspaceId);
      if (held.key === key) return key;
      if (held.nextNumber > 1) {
        throw new WorkItemError(
          `This workspace has items under ${held.key}; its key can no longer change.`,
          'conflict',
        );
      }
      for (const [otherId, other] of workspaces) {
        if (otherId !== workspaceId && other.key === key) {
          throw new WorkItemError(`Another workspace already uses the key ${key}.`, 'conflict');
        }
      }
      held.key = key;
      held.seq++;
      return key;
    },

    async snapshot(workspaceId, since) {
      const held = await of(workspaceId);
      const items = [...held.items.values()]
        .filter((item) => since === undefined || item.seq > since)
        .sort((a, b) => a.number - b.number)
        .map(copyItem);
      return {
        seq: held.seq,
        key: held.key,
        types: held.types.map((type) => ({ ...type })),
        items,
        links: held.links.map((link) => ({ ...link })),
        removed:
          since === undefined
            ? []
            : held.removed.filter((entry) => entry.seq > since).map((entry) => entry.number),
      };
    },

    async seq(workspaceId) {
      return (await of(workspaceId)).seq;
    },

    async item(workspaceId, number) {
      return copyItem(existing(await of(workspaceId), number));
    },

    async putType(workspaceId, type) {
      const held = await of(workspaceId);
      const named = typeNamed(held.types, type.name);
      if (named && named.id !== type.id) {
        throw new WorkItemError(
          `The workspace already has a type named ${named.name}.`,
          'conflict',
        );
      }
      const index = type.id ? held.types.findIndex((other) => other.id === type.id) : -1;
      const stored: WorkItemType = {
        id: type.id ?? newTypeId(),
        name: type.name,
        color: type.color,
        isEpic: type.isEpic,
      };
      if (index === -1) {
        if (held.types.length >= MAX_WORK_ITEM_TYPES) {
          throw new WorkItemError(
            `A workspace holds at most ${MAX_WORK_ITEM_TYPES} item types.`,
            'invalid',
          );
        }
        held.types.push(stored);
      } else held.types[index] = stored;
      held.seq++;
      return { ...stored };
    },

    async deleteType(workspaceId, typeId) {
      const held = await of(workspaceId);
      const index = held.types.findIndex((type) => type.id === typeId);
      if (index === -1) throw new WorkItemError(`No item type ${typeId}.`, 'not-found');
      if ([...held.items.values()].some((item) => item.typeId === typeId)) {
        throw new WorkItemError('Items still have this type.', 'conflict');
      }
      held.types.splice(index, 1);
      held.seq++;
    },

    async create(workspaceId, fields, userId) {
      const held = await of(workspaceId);
      if (!held.key) throw new WorkItemError('The workspace has no key yet.', 'no-key');
      requireType(held, fields.typeId);
      held.seq++;
      return copyItem(mint(held, fields, undefined, userId, now().toISOString()));
    },

    async promote(workspaceId, promotion, userId) {
      const held = await of(workspaceId);
      if (!held.key) throw new WorkItemError('The workspace has no key yet.', 'no-key');

      // Worked out against copies, so a refusal part way leaves nothing.
      const types = held.types.map((type) => ({ ...type }));
      for (const type of promotion.types) {
        if (typeNamed(types, type.name)) continue;
        if (types.length >= MAX_WORK_ITEM_TYPES) {
          throw new WorkItemError(
            `A workspace holds at most ${MAX_WORK_ITEM_TYPES} item types.`,
            'invalid',
          );
        }
        types.push({ id: newTypeId(), ...type });
      }
      for (const [otherId, other] of workspaces) {
        if (otherId === workspaceId) continue;
        for (const item of other.items.values()) {
          if (item.origin?.docId === promotion.docId) {
            throw new WorkItemError(
              'This document has been promoted into another workspace.',
              'conflict',
            );
          }
        }
      }
      const numbers: Record<string, number> = {};
      for (const item of held.items.values()) {
        if (item.origin?.docId === promotion.docId) numbers[item.origin.itemKey] = item.number;
      }
      const fresh = promotion.items.filter((item) => numbers[item.itemKey] === undefined);
      let nextNumber = held.nextNumber;
      for (const item of fresh) numbers[item.itemKey] = nextNumber++;

      const links = held.links.map((link) => ({ ...link }));
      for (const link of resolvePromotionLinks(promotion, numbers, (n) => held.items.has(n))) {
        const refusal = linkRefusal(links, link);
        if (refusal) throw new WorkItemError(refusal, 'invalid');
        if (!hasLink(links, link)) links.push(link);
      }

      const changed =
        fresh.length > 0 ||
        links.length !== held.links.length ||
        types.length !== held.types.length;
      if (changed) {
        held.seq++;
        held.types = types;
        held.links = links;
        const at = now().toISOString();
        for (const { itemKey, typeName, ...fields } of fresh) {
          mint(
            held,
            { ...fields, typeId: typeNamed(types, typeName)!.id } as WorkItemFields,
            { docId: promotion.docId, itemKey },
            userId,
            at,
          );
        }
      }
      return { numbers, minted: fresh.length, seq: held.seq };
    },

    async patch(workspaceId, number, patch, userId) {
      const held = await of(workspaceId);
      const item = existing(held, number);
      if (typeof patch.typeId === 'string') requireType(held, patch.typeId);
      const { fields, changes } = applyPatch(item, patch);
      if (changes.length === 0) return copyItem(item);
      held.seq++;
      const at = now().toISOString();
      const updated: WorkItem = {
        ...(fields as WorkItem),
        seq: held.seq,
        updatedBy: userId,
        updatedAt: at,
      };
      held.items.set(number, structuredClone(updated));
      for (const change of changes) held.history.push({ number, at, userId, ...change });
      return copyItem(updated);
    },

    async remove(workspaceId, number) {
      const held = await of(workspaceId);
      const item = existing(held, number);
      if (!item.origin) {
        throw new WorkItemError(
          'An item made in the workspace is canceled, not deleted.',
          'conflict',
        );
      }
      if (held.links.some((link) => link.from === number || link.to === number)) {
        throw new WorkItemError('Other items still link to this one.', 'conflict');
      }
      held.seq++;
      held.items.delete(number);
      held.history = held.history.filter((change) => change.number !== number);
      if (held.comments.some((comment) => comment.number === number)) {
        held.comments = held.comments.filter((comment) => comment.number !== number);
        held.commentVersion++;
      }
      held.removed.push({ number, seq: held.seq });
    },

    async link(workspaceId, link, userId) {
      const held = await of(workspaceId);
      existing(held, link.from);
      existing(held, link.to);
      const refusal = linkRefusal(held.links, link);
      if (refusal) throw new WorkItemError(refusal, 'invalid');
      if (hasLink(held.links, link)) return;
      held.seq++;
      held.links.push({ ...link });
      const at = now().toISOString();
      held.history.push({ number: link.from, at, userId, field: link.relationship, to: link.to });
    },

    async unlink(workspaceId, link, userId) {
      const held = await of(workspaceId);
      if (!hasLink(held.links, link)) return;
      held.seq++;
      held.links = held.links.filter(
        (other) =>
          !(
            other.from === link.from &&
            other.to === link.to &&
            other.relationship === link.relationship
          ),
      );
      const at = now().toISOString();
      held.history.push({ number: link.from, at, userId, field: link.relationship, from: link.to });
    },

    async history(workspaceId, number) {
      const held = await of(workspaceId);
      existing(held, number);
      return held.history.filter((change) => change.number === number).map((c) => ({ ...c }));
    },

    async releaseMissing(workspaceId, cadence) {
      const held = await of(workspaceId);
      const sprints = new Set(cadence.sprintIds);
      const milestones = new Set(cadence.milestoneIds);
      const at = now().toISOString();
      let count = 0;
      for (const item of held.items.values()) {
        const patch: WorkItemPatch = {};
        if (item.sprintId !== undefined && !sprints.has(item.sprintId)) patch.sprintId = null;
        if (item.milestoneId !== undefined && !milestones.has(item.milestoneId)) {
          patch.milestoneId = null;
        }
        const { fields, changes } = applyPatch(item, patch);
        if (changes.length === 0) continue;
        if (count === 0) held.seq++;
        count++;
        held.items.set(item.number, {
          ...(fields as WorkItem),
          seq: held.seq,
          updatedBy: null,
          updatedAt: at,
        });
        for (const change of changes) {
          held.history.push({ number: item.number, at, userId: null, ...change });
        }
      }
      return count;
    },

    async promotedFrom(docId) {
      for (const held of workspaces.values()) {
        for (const item of held.items.values()) if (item.origin?.docId === docId) return true;
      }
      return false;
    },

    async comments(workspaceId) {
      const held = await of(workspaceId);
      return {
        version: held.commentVersion,
        comments: structuredClone(held.comments).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      };
    },

    async commentVersion(workspaceId) {
      return (await of(workspaceId)).commentVersion;
    },

    async addComments(workspaceId, comments) {
      const held = await of(workspaceId);
      const have = new Set(held.comments.map((comment) => comment.id));
      const fresh = comments.filter((comment) => !have.has(comment.id));
      const refusal = commentRefusal(held.comments, fresh, (number) => held.items.has(number));
      if (refusal) throw refusal;
      if (fresh.length > 0) {
        for (const comment of structuredClone(fresh)) {
          if (comment.parentId === null) {
            comment.kind ??= 'comment';
            comment.status ??= 'open';
          } else {
            delete comment.kind;
            delete comment.status;
          }
          if (comment.mentions?.length === 0) delete comment.mentions;
          held.comments.push(comment);
        }
        held.commentVersion++;
      }
      return held.commentVersion;
    },

    async updateComment(workspaceId, commentId, change) {
      const held = await of(workspaceId);
      const comment = held.comments.find((entry) => entry.id === commentId);
      if (!comment) throw new WorkItemError('No such comment.', 'not-found');
      if (comment.parentId !== null) {
        throw new WorkItemError('Only a thread has a kind and a status.', 'invalid');
      }
      const kind = change.kind ?? comment.kind ?? 'comment';
      // A thread whose kind changes starts open again.
      const status = change.kind !== undefined ? 'open' : (change.status ?? comment.status);
      if (kind !== comment.kind || status !== comment.status) {
        comment.kind = kind;
        comment.status = status ?? 'open';
        held.commentVersion++;
      }
      return structuredClone(comment);
    },

    async removeComment(workspaceId, commentId) {
      const held = await of(workspaceId);
      const gone = held.comments.filter(
        (comment) => comment.id === commentId || comment.parentId === commentId,
      );
      if (!gone.some((comment) => comment.id === commentId)) {
        throw new WorkItemError('No such comment.', 'not-found');
      }
      held.comments = held.comments.filter((comment) => !gone.includes(comment));
      held.commentVersion++;
      return structuredClone(gone);
    },
  };
}
