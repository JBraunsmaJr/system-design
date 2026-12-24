import type pg from 'pg';
import { imageRef, type ImageRows } from './imageStore.ts';

export function createPostgresImageRows(pool: pg.Pool): ImageRows {
  return {
    async add(ownerId, image, bytes) {
      await pool.query(
        `INSERT INTO images (owner_id, hash, mime_type, byte_length, added_by, bytes)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (owner_id, hash) DO NOTHING`,
        [
          ownerId,
          image.hash,
          image.mimeType,
          image.size,
          image.addedBy,
          bytes ? Buffer.from(bytes) : null,
        ],
      );
    },
    async find(ownerId, hash) {
      const { rows } = await pool.query<{ mime_type: string; byte_length: number }>(
        `SELECT mime_type, byte_length FROM images WHERE owner_id = $1 AND hash = $2`,
        [ownerId, hash],
      );
      return rows[0] ? { hash, mimeType: rows[0].mime_type, size: rows[0].byte_length } : null;
    },
    async bytes(ownerId, hash) {
      const { rows } = await pool.query<{ bytes: Buffer | null }>(
        `SELECT bytes FROM images WHERE owner_id = $1 AND hash = $2`,
        [ownerId, hash],
      );
      return rows[0]?.bytes ? new Uint8Array(rows[0].bytes) : null;
    },
    async known(images) {
      const owners = [...new Set(images.map((image) => image.ownerId))];
      const [found, there] = await Promise.all([
        pool.query<{ owner_id: string; hash: string }>(
          `SELECT owner_id, hash FROM images WHERE owner_id = ANY($1) AND hash = ANY($2)`,
          [owners, images.map((image) => image.hash)],
        ),
        pool.query<{ doc_id: string }>(`SELECT doc_id FROM documents WHERE doc_id = ANY($1)`, [
          owners,
        ]),
      ]);
      return {
        images: new Set(found.rows.map((row) => imageRef(row.owner_id, row.hash))),
        owners: new Set(there.rows.map((row) => row.doc_id)),
      };
    },
  };
}
