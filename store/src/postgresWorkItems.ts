/**
 * A workspace's official work items, in PostgreSQL.
 *
 * The contract, and what the rules are, is in workItems.ts; this keeps the
 * same ones in tables (schema.sql). Every write runs in a transaction that
 * first locks the workspace's row, so two writers to one workspace take
 * turns: that is what makes a number given out once, and the item sequence
 * rise by one per change.
 */
import pg from 'pg';
import {
  MAX_WORK_ITEM_TYPES,
  WorkItemError,
  applyPatch,
  commentRefusal,
  hasLink,
  linkRefusal,
  newTypeId,
  resolvePromotionLinks,
  typeNamed,
  type DocumentItemRef,
  type WorkItem,
  type WorkItemChange,
  type WorkItemComment,
  type WorkItemFields,
  type WorkItemLink,
  type WorkItemPatch,
  type WorkItemRelationship,
  type WorkItemStatus,
  type WorkItemStore,
  type WorkItemType,
} from './workItems.ts';

interface WorkspaceRow {
  item_key: string | null;
  next_item_number: string;
  item_seq: string;
}

interface ItemRow {
  number: string;
  type_id: string;
  title: string;
  body: string;
  status: WorkItemStatus;
  sprint_id: string | null;
  assignee_id: string | null;
  milestone_id: string | null;
  fields: Record<string, unknown>;
  origin_doc_id: string | null;
  origin_item_key: string | null;
  seq: string;
  created_by: string | null;
  created_at: Date;
  updated_by: string | null;
  updated_at: Date;
}

interface TypeRow {
  type_id: string;
  name: string;
  color: string;
  is_epic: boolean;
}

interface LinkRow {
  from_number: string;
  to_number: string;
  relationship: WorkItemRelationship;
}

const ITEM_COLUMNS = `number, type_id, title, body, status, sprint_id, assignee_id, milestone_id,
  fields, origin_doc_id, origin_item_key, seq, created_by, created_at, updated_by, updated_at`;

/** The fields that have a column of their own; the rest are in `fields`. */
const COLUMN_FIELDS = new Set([
  'typeId',
  'title',
  'body',
  'status',
  'sprintId',
  'assigneeId',
  'milestoneId',
]);

const toItem = (row: ItemRow): WorkItem => ({
  ...(row.fields as Partial<WorkItemFields>),
  number: Number(row.number),
  typeId: row.type_id,
  title: row.title,
  body: row.body,
  status: row.status,
  ...(row.sprint_id === null ? {} : { sprintId: row.sprint_id }),
  ...(row.assignee_id === null ? {} : { assigneeId: row.assignee_id }),
  ...(row.milestone_id === null ? {} : { milestoneId: row.milestone_id }),
  ...(row.origin_doc_id === null || row.origin_item_key === null
    ? {}
    : { origin: { docId: row.origin_doc_id, itemKey: row.origin_item_key } }),
  seq: Number(row.seq),
  createdBy: row.created_by,
  createdAt: row.created_at.toISOString(),
  updatedBy: row.updated_by,
  updatedAt: row.updated_at.toISOString(),
});

const toType = (row: TypeRow): WorkItemType => ({
  id: row.type_id,
  name: row.name,
  color: row.color,
  isEpic: row.is_epic,
});

const toLink = (row: LinkRow): WorkItemLink => ({
  from: Number(row.from_number),
  to: Number(row.to_number),
  relationship: row.relationship,
});

/** What goes in the `fields` column: everything without a column. */
function looseFields(fields: WorkItemFields): Record<string, unknown> {
  const loose: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!COLUMN_FIELDS.has(key) && value !== undefined) loose[key] = value;
  }
  return loose;
}

type Queryable = Pick<pg.PoolClient, 'query'>;

export interface PostgresWorkItemStoreOptions {
  now?: () => Date;
}

export function createPostgresWorkItemStore(
  pool: pg.Pool,
  options: PostgresWorkItemStoreOptions = {},
): WorkItemStore {
  const now = options.now ?? (() => new Date());

  async function workspace(
    db: Queryable,
    workspaceId: string,
    lock = false,
  ): Promise<WorkspaceRow> {
    const result = await db.query<WorkspaceRow>(
      `SELECT item_key, next_item_number, item_seq FROM workspaces
        WHERE workspace_id = $1${lock ? ' FOR UPDATE' : ''}`,
      [workspaceId],
    );
    if (result.rowCount === 0) {
      throw new WorkItemError(`No workspace ${workspaceId}.`, 'not-found');
    }
    return result.rows[0];
  }

  /** What `work` is given: the locked workspace, and the sequence a change
   * made now is recorded at. */
  interface Writing {
    db: Queryable;
    key: string | null;
    nextNumber: number;
    seq: number;
  }

  /**
   * Runs `work` in a transaction that holds the workspace's items. `work`
   * says whether it changed anything, and how many numbers it gave out;
   * the sequence rises only for a change.
   */
  async function writing<T>(
    workspaceId: string,
    work: (writing: Writing) => Promise<{ changed: boolean; minted?: number; result: T }>,
  ): Promise<{ result: T; seq: number }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const row = await workspace(client, workspaceId, true);
      const before = Number(row.item_seq);
      const {
        changed,
        minted = 0,
        result,
      } = await work({
        db: client,
        key: row.item_key,
        nextNumber: Number(row.next_item_number),
        seq: before + 1,
      });
      if (changed) {
        await client.query(
          `UPDATE workspaces SET item_seq = $2, next_item_number = next_item_number + $3
            WHERE workspace_id = $1`,
          [workspaceId, before + 1, minted],
        );
      }
      await client.query('COMMIT');
      return { result, seq: changed ? before + 1 : before };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function typesOf(db: Queryable, workspaceId: string): Promise<WorkItemType[]> {
    const result = await db.query<TypeRow>(
      `SELECT type_id, name, color, is_epic FROM work_item_types
        WHERE workspace_id = $1 ORDER BY position, type_id`,
      [workspaceId],
    );
    return result.rows.map(toType);
  }

  async function linksOf(db: Queryable, workspaceId: string): Promise<WorkItemLink[]> {
    const result = await db.query<LinkRow>(
      `SELECT from_number, to_number, relationship FROM work_item_links
        WHERE workspace_id = $1 ORDER BY relationship, from_number, to_number`,
      [workspaceId],
    );
    return result.rows.map(toLink);
  }

  async function itemOf(db: Queryable, workspaceId: string, number: number): Promise<WorkItem> {
    const result = await db.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM work_items WHERE workspace_id = $1 AND number = $2`,
      [workspaceId, number],
    );
    if (result.rowCount === 0) throw new WorkItemError(`No item ${number}.`, 'not-found');
    return toItem(result.rows[0]);
  }

  async function requireType(db: Queryable, workspaceId: string, typeId: string) {
    const result = await db.query(
      'SELECT 1 FROM work_item_types WHERE workspace_id = $1 AND type_id = $2',
      [workspaceId, typeId],
    );
    if (result.rowCount === 0) {
      throw new WorkItemError(`The workspace has no item type ${typeId}.`, 'invalid');
    }
  }

  async function insertType(
    db: Queryable,
    workspaceId: string,
    type: WorkItemType,
    position: number,
  ) {
    // After every type already there: two added by one promotion share its
    // sequence, and are listed in the order they were sent. The workspace
    // row is locked, so nothing else is adding one meanwhile.
    await db.query(
      `INSERT INTO work_item_types (workspace_id, type_id, name, color, is_epic, position)
       VALUES ($1, $2, $3, $4, $5,
               GREATEST($6::bigint, COALESCE((SELECT MAX(position) + 1 FROM work_item_types
                                               WHERE workspace_id = $1), 0)))`,
      [workspaceId, type.id, type.name, type.color, type.isEpic, position],
    );
  }

  async function record(
    db: Queryable,
    workspaceId: string,
    change: Omit<WorkItemChange, 'at'>,
    at: Date,
  ) {
    await db.query(
      `INSERT INTO work_item_history
         (workspace_id, number, at, user_id, field, old_value, new_value)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        workspaceId,
        change.number,
        at,
        change.userId,
        change.field,
        change.from === undefined ? null : JSON.stringify(change.from),
        change.to === undefined ? null : JSON.stringify(change.to),
      ],
    );
  }

  async function mint(
    writing: Writing,
    workspaceId: string,
    number: number,
    fields: WorkItemFields,
    origin: DocumentItemRef | undefined,
    userId: string | null,
    at: Date,
  ) {
    await writing.db.query(
      `INSERT INTO work_items
         (workspace_id, number, type_id, title, body, status, sprint_id, assignee_id,
          milestone_id, fields, origin_doc_id, origin_item_key, seq,
          created_by, created_at, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $14, $15)`,
      [
        workspaceId,
        number,
        fields.typeId,
        fields.title,
        fields.body,
        fields.status,
        fields.sprintId ?? null,
        fields.assigneeId ?? null,
        fields.milestoneId ?? null,
        JSON.stringify(looseFields(fields)),
        origin?.docId ?? null,
        origin?.itemKey ?? null,
        writing.seq,
        userId,
        at,
      ],
    );
    await record(writing.db, workspaceId, { number, userId, field: 'created' }, at);
  }

  /** Writes `fields` over the item and records `changes`. */
  async function update(
    writing: Writing,
    workspaceId: string,
    number: number,
    fields: WorkItemFields,
    changes: Array<Pick<WorkItemChange, 'field' | 'from' | 'to'>>,
    userId: string | null,
    at: Date,
  ) {
    await writing.db.query(
      `UPDATE work_items
          SET type_id = $3, title = $4, body = $5, status = $6, sprint_id = $7,
              assignee_id = $8, milestone_id = $9, fields = $10::jsonb, seq = $11,
              updated_by = $12, updated_at = $13
        WHERE workspace_id = $1 AND number = $2`,
      [
        workspaceId,
        number,
        fields.typeId,
        fields.title,
        fields.body,
        fields.status,
        fields.sprintId ?? null,
        fields.assigneeId ?? null,
        fields.milestoneId ?? null,
        JSON.stringify(looseFields(fields)),
        writing.seq,
        userId,
        at,
      ],
    );
    for (const change of changes) {
      await record(writing.db, workspaceId, { number, userId, ...change }, at);
    }
  }

  /** The fields of a stored item, without what the store adds. */
  function fieldsOnly(item: WorkItem): WorkItemFields {
    const {
      number: _number,
      origin: _origin,
      seq: _seq,
      createdBy: _createdBy,
      createdAt: _createdAt,
      updatedBy: _updatedBy,
      updatedAt: _updatedAt,
      ...fields
    } = item;
    return fields;
  }

  return {
    async key(workspaceId) {
      return (await workspace(pool, workspaceId)).item_key;
    },

    async setKey(workspaceId, key) {
      const { result } = await writing(workspaceId, async ({ db, key: current, nextNumber }) => {
        if (current === key) return { changed: false, result: key };
        if (nextNumber > 1) {
          throw new WorkItemError(
            `This workspace has items under ${current}; its key can no longer change.`,
            'conflict',
          );
        }
        const taken = await db.query(
          'SELECT 1 FROM workspaces WHERE item_key = $1 AND workspace_id <> $2',
          [key, workspaceId],
        );
        if ((taken.rowCount ?? 0) > 0) {
          throw new WorkItemError(`Another workspace already uses the key ${key}.`, 'conflict');
        }
        try {
          await db.query('UPDATE workspaces SET item_key = $2 WHERE workspace_id = $1', [
            workspaceId,
            key,
          ]);
        } catch (error) {
          // Two workspaces asked for one key at the same moment.
          if ((error as { code?: string }).code === '23505') {
            throw new WorkItemError(`Another workspace already uses the key ${key}.`, 'conflict');
          }
          throw error;
        }
        return { changed: true, result: key };
      });
      return result;
    },

    async snapshot(workspaceId, since) {
      const client = await pool.connect();
      try {
        // One view of the tables for all four reads.
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const row = await workspace(client, workspaceId);
        const items = await client.query<ItemRow>(
          `SELECT ${ITEM_COLUMNS} FROM work_items
            WHERE workspace_id = $1 AND seq > $2 ORDER BY number`,
          [workspaceId, since ?? -1],
        );
        const removed =
          since === undefined
            ? []
            : (
                await client.query<{ number: string }>(
                  `SELECT number FROM work_item_removals
                    WHERE workspace_id = $1 AND seq > $2 ORDER BY number`,
                  [workspaceId, since],
                )
              ).rows.map((entry) => Number(entry.number));
        const snapshot = {
          seq: Number(row.item_seq),
          key: row.item_key,
          types: await typesOf(client, workspaceId),
          items: items.rows.map(toItem),
          links: await linksOf(client, workspaceId),
          removed,
        };
        await client.query('COMMIT');
        return snapshot;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async seq(workspaceId) {
      return Number((await workspace(pool, workspaceId)).item_seq);
    },

    async item(workspaceId, number) {
      await workspace(pool, workspaceId);
      return itemOf(pool, workspaceId, number);
    },

    async putType(workspaceId, type) {
      const { result } = await writing(workspaceId, async ({ db, seq }) => {
        const types = await typesOf(db, workspaceId);
        const named = typeNamed(types, type.name);
        if (named && named.id !== type.id) {
          throw new WorkItemError(
            `The workspace already has a type named ${named.name}.`,
            'conflict',
          );
        }
        const stored: WorkItemType = {
          id: type.id ?? newTypeId(),
          name: type.name,
          color: type.color,
          isEpic: type.isEpic,
        };
        if (types.some((other) => other.id === stored.id)) {
          await db.query(
            `UPDATE work_item_types SET name = $3, color = $4, is_epic = $5
              WHERE workspace_id = $1 AND type_id = $2`,
            [workspaceId, stored.id, stored.name, stored.color, stored.isEpic],
          );
        } else {
          if (types.length >= MAX_WORK_ITEM_TYPES) {
            throw new WorkItemError(
              `A workspace holds at most ${MAX_WORK_ITEM_TYPES} item types.`,
              'invalid',
            );
          }
          await insertType(db, workspaceId, stored, seq);
        }
        return { changed: true, result: stored };
      });
      return result;
    },

    async deleteType(workspaceId, typeId) {
      await writing(workspaceId, async ({ db }) => {
        const used = await db.query(
          'SELECT 1 FROM work_items WHERE workspace_id = $1 AND type_id = $2 LIMIT 1',
          [workspaceId, typeId],
        );
        if ((used.rowCount ?? 0) > 0) {
          throw new WorkItemError('Items still have this type.', 'conflict');
        }
        const deleted = await db.query(
          'DELETE FROM work_item_types WHERE workspace_id = $1 AND type_id = $2',
          [workspaceId, typeId],
        );
        if (deleted.rowCount === 0) throw new WorkItemError(`No item type ${typeId}.`, 'not-found');
        return { changed: true, result: undefined };
      });
    },

    async create(workspaceId, fields, userId) {
      const { result } = await writing(workspaceId, async (held) => {
        if (!held.key) throw new WorkItemError('The workspace has no key yet.', 'no-key');
        await requireType(held.db, workspaceId, fields.typeId);
        await mint(held, workspaceId, held.nextNumber, fields, undefined, userId, now());
        return {
          changed: true,
          minted: 1,
          result: await itemOf(held.db, workspaceId, held.nextNumber),
        };
      });
      return result;
    },

    async promote(workspaceId, promotion, userId) {
      const { result, seq } = await writing(workspaceId, async (held) => {
        if (!held.key) throw new WorkItemError('The workspace has no key yet.', 'no-key');
        const { db } = held;

        const types = await typesOf(db, workspaceId);
        const addedTypes: WorkItemType[] = [];
        for (const type of promotion.types) {
          if (typeNamed(types, type.name)) continue;
          if (types.length >= MAX_WORK_ITEM_TYPES) {
            throw new WorkItemError(
              `A workspace holds at most ${MAX_WORK_ITEM_TYPES} item types.`,
              'invalid',
            );
          }
          const added = { id: newTypeId(), ...type };
          types.push(added);
          addedTypes.push(added);
        }

        const numbers: Record<string, number> = {};
        const before = await db.query<{ origin_item_key: string; number: string }>(
          `SELECT origin_item_key, number FROM work_items
            WHERE workspace_id = $1 AND origin_doc_id = $2`,
          [workspaceId, promotion.docId],
        );
        for (const row of before.rows) numbers[row.origin_item_key] = Number(row.number);
        const fresh = promotion.items.filter((item) => numbers[item.itemKey] === undefined);
        let nextNumber = held.nextNumber;
        for (const item of fresh) numbers[item.itemKey] = nextNumber++;

        const links = await linksOf(db, workspaceId);
        const addedLinks: WorkItemLink[] = [];
        const named = promotion.links.flatMap((link) =>
          [link.from, link.to].filter((end): end is number => typeof end === 'number'),
        );
        const there = new Set(
          named.length === 0
            ? []
            : (
                await db.query<{ number: string }>(
                  `SELECT number FROM work_items
                    WHERE workspace_id = $1 AND number = ANY($2::bigint[])`,
                  [workspaceId, named],
                )
              ).rows.map((row) => Number(row.number)),
        );
        for (const link of resolvePromotionLinks(promotion, numbers, (n) => there.has(n))) {
          const refusal = linkRefusal(links, link);
          if (refusal) throw new WorkItemError(refusal, 'invalid');
          if (!hasLink(links, link)) {
            links.push(link);
            addedLinks.push(link);
          }
        }

        const at = now();
        for (const type of addedTypes) await insertType(db, workspaceId, type, held.seq);
        for (const { itemKey, typeName, ...fields } of fresh) {
          try {
            await mint(
              held,
              workspaceId,
              numbers[itemKey],
              { ...fields, typeId: typeNamed(types, typeName)!.id } as WorkItemFields,
              { docId: promotion.docId, itemKey },
              userId,
              at,
            );
          } catch (error) {
            // The same document, promoted into another workspace.
            if ((error as { code?: string }).code === '23505') {
              throw new WorkItemError(
                'This document has been promoted into another workspace.',
                'conflict',
              );
            }
            throw error;
          }
        }
        for (const link of addedLinks) {
          await db.query(
            `INSERT INTO work_item_links (workspace_id, from_number, to_number, relationship)
             VALUES ($1, $2, $3, $4)`,
            [workspaceId, link.from, link.to, link.relationship],
          );
        }
        return {
          changed: fresh.length > 0 || addedLinks.length > 0 || addedTypes.length > 0,
          minted: fresh.length,
          result: { numbers, minted: fresh.length },
        };
      });
      return { ...result, seq };
    },

    async patch(workspaceId, number, patch, userId) {
      const { result } = await writing(workspaceId, async (held) => {
        const item = await itemOf(held.db, workspaceId, number);
        if (typeof patch.typeId === 'string') {
          await requireType(held.db, workspaceId, patch.typeId);
        }
        const { fields, changes } = applyPatch(fieldsOnly(item), patch);
        if (changes.length === 0) return { changed: false, result: item };
        await update(held, workspaceId, number, fields, changes, userId, now());
        return { changed: true, result: await itemOf(held.db, workspaceId, number) };
      });
      return result;
    },

    async remove(workspaceId, number) {
      await writing(workspaceId, async ({ db, seq }) => {
        const item = await itemOf(db, workspaceId, number);
        if (!item.origin) {
          throw new WorkItemError(
            'An item made in the workspace is canceled, not deleted.',
            'conflict',
          );
        }
        const linked = await db.query(
          `SELECT 1 FROM work_item_links
            WHERE workspace_id = $1 AND (from_number = $2 OR to_number = $2) LIMIT 1`,
          [workspaceId, number],
        );
        if ((linked.rowCount ?? 0) > 0) {
          throw new WorkItemError('Other items still link to this one.', 'conflict');
        }
        // Its history goes with it (ON DELETE CASCADE).
        await db.query('DELETE FROM work_items WHERE workspace_id = $1 AND number = $2', [
          workspaceId,
          number,
        ]);
        await db.query(
          'INSERT INTO work_item_removals (workspace_id, number, seq) VALUES ($1, $2, $3)',
          [workspaceId, number, seq],
        );
        return { changed: true, result: undefined };
      });
    },

    async link(workspaceId, link, userId) {
      await writing(workspaceId, async ({ db }) => {
        await itemOf(db, workspaceId, link.from);
        await itemOf(db, workspaceId, link.to);
        const links = await linksOf(db, workspaceId);
        const refusal = linkRefusal(links, link);
        if (refusal) throw new WorkItemError(refusal, 'invalid');
        if (hasLink(links, link)) return { changed: false, result: undefined };
        await db.query(
          `INSERT INTO work_item_links (workspace_id, from_number, to_number, relationship)
           VALUES ($1, $2, $3, $4)`,
          [workspaceId, link.from, link.to, link.relationship],
        );
        await record(
          db,
          workspaceId,
          { number: link.from, userId, field: link.relationship, to: link.to },
          now(),
        );
        return { changed: true, result: undefined };
      });
    },

    async unlink(workspaceId, link, userId) {
      await writing(workspaceId, async ({ db }) => {
        const deleted = await db.query(
          `DELETE FROM work_item_links
            WHERE workspace_id = $1 AND from_number = $2 AND to_number = $3 AND relationship = $4`,
          [workspaceId, link.from, link.to, link.relationship],
        );
        if (deleted.rowCount === 0) return { changed: false, result: undefined };
        await record(
          db,
          workspaceId,
          { number: link.from, userId, field: link.relationship, from: link.to },
          now(),
        );
        return { changed: true, result: undefined };
      });
    },

    async history(workspaceId, number) {
      await workspace(pool, workspaceId);
      await itemOf(pool, workspaceId, number);
      const result = await pool.query<{
        at: Date;
        user_id: string | null;
        field: string;
        old_value: unknown;
        new_value: unknown;
      }>(
        `SELECT at, user_id, field, old_value, new_value FROM work_item_history
          WHERE workspace_id = $1 AND number = $2 ORDER BY id`,
        [workspaceId, number],
      );
      return result.rows.map((row) => ({
        number,
        at: row.at.toISOString(),
        userId: row.user_id,
        field: row.field,
        ...(row.old_value === null ? {} : { from: row.old_value }),
        ...(row.new_value === null ? {} : { to: row.new_value }),
      }));
    },

    async releaseMissing(workspaceId, cadence) {
      const { result } = await writing(workspaceId, async (held) => {
        const stale = await held.db.query<ItemRow>(
          `SELECT ${ITEM_COLUMNS} FROM work_items
            WHERE workspace_id = $1
              AND ((sprint_id IS NOT NULL AND NOT (sprint_id = ANY($2::text[])))
                OR (milestone_id IS NOT NULL AND NOT (milestone_id = ANY($3::text[]))))
            ORDER BY number`,
          [workspaceId, [...cadence.sprintIds], [...cadence.milestoneIds]],
        );
        const sprints = new Set(cadence.sprintIds);
        const milestones = new Set(cadence.milestoneIds);
        const at = now();
        for (const row of stale.rows) {
          const item = toItem(row);
          const patch: WorkItemPatch = {};
          if (item.sprintId !== undefined && !sprints.has(item.sprintId)) patch.sprintId = null;
          if (item.milestoneId !== undefined && !milestones.has(item.milestoneId)) {
            patch.milestoneId = null;
          }
          const { fields, changes } = applyPatch(fieldsOnly(item), patch);
          await update(held, workspaceId, item.number, fields, changes, null, at);
        }
        return { changed: stale.rows.length > 0, result: stale.rows.length };
      });
      return result;
    },

    async promotedFrom(docId) {
      const result = await pool.query('SELECT 1 FROM work_items WHERE origin_doc_id = $1 LIMIT 1', [
        docId,
      ]);
      return (result.rowCount ?? 0) > 0;
    },

    async comments(workspaceId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const version = await commentSeq(client, workspaceId);
        const rows = await commentRows(client, workspaceId);
        await client.query('COMMIT');
        return { version, comments: rows };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async commentVersion(workspaceId) {
      return commentSeq(pool, workspaceId);
    },

    async addComments(workspaceId, comments) {
      return commenting(workspaceId, async (db) => {
        const existing = await commentRows(db, workspaceId);
        const have = new Set(existing.map((comment) => comment.id));
        const fresh = comments.filter((comment) => !have.has(comment.id));
        if (fresh.length === 0) return { changed: false, result: undefined };
        const numbers = await db.query<{ number: string }>(
          'SELECT number FROM work_items WHERE workspace_id = $1 AND number = ANY($2::bigint[])',
          [workspaceId, [...new Set(fresh.map((comment) => comment.number))]],
        );
        const known = new Set(numbers.rows.map((row) => Number(row.number)));
        const refusal = commentRefusal(existing, fresh, (number) => known.has(number));
        if (refusal) throw refusal;
        // Threads before the replies to them.
        const ordered = [...fresh].sort(
          (a, b) => Number(a.parentId !== null) - Number(b.parentId !== null),
        );
        for (const comment of ordered) {
          await db.query(
            `INSERT INTO work_item_comments
               (id, workspace_id, number, parent_id, body, author_id, author_name, created_at,
                kind, status, mentions)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
            [
              comment.id,
              workspaceId,
              comment.number,
              comment.parentId,
              comment.text,
              comment.author.userId,
              comment.author.name,
              comment.createdAt,
              comment.parentId === null ? (comment.kind ?? 'comment') : null,
              comment.parentId === null ? (comment.status ?? 'open') : null,
              JSON.stringify(comment.mentions ?? []),
            ],
          );
        }
        return { changed: true, result: undefined };
      }).then((done) => done.version);
    },

    async updateComment(workspaceId, commentId, change) {
      const done = await commenting(workspaceId, async (db) => {
        const found = await db.query<CommentRow>(
          `${COMMENT_COLUMNS} WHERE workspace_id = $1 AND id = $2`,
          [workspaceId, commentId],
        );
        if (found.rowCount === 0) throw new WorkItemError('No such comment.', 'not-found');
        const comment = commentOf(found.rows[0]);
        if (comment.parentId !== null) {
          throw new WorkItemError('Only a thread has a kind and a status.', 'invalid');
        }
        const kind = change.kind ?? comment.kind ?? 'comment';
        const status =
          change.kind !== undefined ? 'open' : (change.status ?? comment.status ?? 'open');
        if (kind === comment.kind && status === comment.status) {
          return { changed: false, result: comment };
        }
        await db.query('UPDATE work_item_comments SET kind = $2, status = $3 WHERE id = $1', [
          commentId,
          kind,
          status,
        ]);
        return { changed: true, result: { ...comment, kind, status } };
      });
      return done.result;
    },

    async removeComment(workspaceId, commentId) {
      const done = await commenting(workspaceId, async (db) => {
        const gone = await db.query<CommentRow>(
          `${COMMENT_COLUMNS} WHERE workspace_id = $1 AND (id = $2 OR parent_id = $2)
            ORDER BY created_at, ord`,
          [workspaceId, commentId],
        );
        if (!gone.rows.some((row) => row.id === commentId)) {
          throw new WorkItemError('No such comment.', 'not-found');
        }
        await db.query('DELETE FROM work_item_comments WHERE workspace_id = $1 AND id = $2', [
          workspaceId,
          commentId,
        ]);
        return { changed: true, result: gone.rows.map(commentOf) };
      });
      return done.result;
    },
  };

  async function commentSeq(db: Queryable, workspaceId: string): Promise<number> {
    const result = await db.query<{ comment_seq: string }>(
      'SELECT comment_seq FROM workspaces WHERE workspace_id = $1',
      [workspaceId],
    );
    if (result.rowCount === 0) throw new WorkItemError(`No workspace ${workspaceId}.`, 'not-found');
    return Number(result.rows[0].comment_seq);
  }

  async function commentRows(db: Queryable, workspaceId: string): Promise<WorkItemComment[]> {
    const result = await db.query<CommentRow>(
      `${COMMENT_COLUMNS} WHERE workspace_id = $1 ORDER BY created_at, ord`,
      [workspaceId],
    );
    return result.rows.map(commentOf);
  }

  /** Runs `work` in a transaction that holds the workspace's comments; the
   * version rises only for a change. */
  async function commenting<T>(
    workspaceId: string,
    work: (db: Queryable) => Promise<{ changed: boolean; result: T }>,
  ): Promise<{ result: T; version: number }> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query<{ comment_seq: string }>(
        'SELECT comment_seq FROM workspaces WHERE workspace_id = $1 FOR UPDATE',
        [workspaceId],
      );
      if (locked.rowCount === 0) {
        throw new WorkItemError(`No workspace ${workspaceId}.`, 'not-found');
      }
      const before = Number(locked.rows[0].comment_seq);
      const { changed, result } = await work(client);
      if (changed) {
        await client.query('UPDATE workspaces SET comment_seq = $2 WHERE workspace_id = $1', [
          workspaceId,
          before + 1,
        ]);
      }
      await client.query('COMMIT');
      return { result, version: changed ? before + 1 : before };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}

interface CommentRow {
  id: string;
  number: string;
  parent_id: string | null;
  body: string;
  author_id: string;
  author_name: string | null;
  created_at: Date;
  kind: WorkItemComment['kind'] | null;
  status: WorkItemComment['status'] | null;
  mentions: { userId: string; name: string }[] | null;
}

const COMMENT_COLUMNS = `SELECT id, number, parent_id, body, author_id, author_name, created_at,
       kind, status, mentions FROM work_item_comments`;

function commentOf(row: CommentRow): WorkItemComment {
  return {
    id: row.id,
    number: Number(row.number),
    parentId: row.parent_id,
    text: row.body,
    author: { userId: row.author_id, name: row.author_name },
    createdAt: row.created_at.toISOString(),
    ...(row.parent_id === null
      ? { kind: row.kind ?? 'comment', status: row.status ?? 'open' }
      : {}),
    ...(row.mentions && row.mentions.length > 0 ? { mentions: row.mentions } : {}),
  };
}
