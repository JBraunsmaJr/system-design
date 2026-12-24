/**
 * /v2 images: the pictures in a document, or in a workspace's tickets.
 *
 *   PUT  /v2/documents/:docId/images/:hash         add one: its bytes, as they are
 *   GET  /v2/documents/:docId/images/:hash         the bytes
 *   POST /v2/documents/:docId/images               copy one from somewhere else
 *   PUT  /v2/workspaces/:id/work/images/:hash      the same, for the workspace's tickets
 *   GET  /v2/workspaces/:id/work/images/:hash
 *   POST /v2/workspaces/:id/work/images
 *
 * Whether someone may have an image is whether they may read what it is in.
 * Its hash gives them nothing, and an upload is never answered with "there
 * already", which would tell someone that a picture they hold is also
 * somewhere they cannot see.
 *
 * The bytes pass through here and not by a signed link to the bucket: such
 * a link works for whoever has it, whatever has become of their access.
 */
import { createHash } from 'node:crypto';
import { StoreError } from '../documentService.ts';
import { workspaceWorkLogId } from '../documentCatalog.ts';
import type { ImageStore } from '../images/imageStore.ts';
import {
  documentFor,
  fail,
  methodNotAllowed,
  segment,
  type V2Context,
  workspaceFor,
} from './context.ts';

/** What browsers draw and cannot run: SVG can hold script. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const HASH = /^[0-9a-f]{64}$/;

/** What an image is by how it begins, whatever it was said to be. */
export function imageTypeOf(bytes: Uint8Array): (typeof IMAGE_TYPES)[number] | null {
  const starts = (at: number, text: string) =>
    [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
  if (starts(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (starts(0, 'RIFF') && starts(8, 'WEBP')) return 'image/webp';
  if (starts(0, 'GIF87a') || starts(0, 'GIF89a')) return 'image/gif';
  return null;
}

type Action = 'document.read' | 'document.write';
interface Place {
  /** The log the images go with. */
  ownerId: string;
  /** Refuses unless the caller may. */
  allow(action: Action): Promise<void>;
  /** For the audit trail. */
  docId: string | null;
  workspaceId?: string;
}

const inDocument = (context: V2Context, docId: string): Place => ({
  ownerId: docId,
  docId,
  async allow(action) {
    await documentFor(context, docId, action);
    // One in the trash is not read, and neither are its pictures.
    await context.deps.documents.head(docId);
  },
});

const inWork = (context: V2Context, workspaceId: string): Place => ({
  ownerId: workspaceWorkLogId(workspaceId),
  docId: null,
  workspaceId,
  async allow(action) {
    await workspaceFor(context, workspaceId, action);
  },
});

export const documentImages = (context: V2Context, docId: string) =>
  images(context, inDocument(context, docId), 3);
export const workspaceWorkImages = (context: V2Context, workspaceId: string) =>
  images(context, inWork(context, workspaceId), 4);

/** A workspace's first ticket image may come before its first ticket. */
async function ensureWork(context: V2Context, place: Place): Promise<void> {
  if (place.docId !== null) return;
  try {
    await context.deps.documents.head(place.ownerId);
  } catch (error) {
    if (!(error instanceof StoreError) || error.reason !== 'not-found') throw error;
    await context.deps.documents.create({ docId: place.ownerId }).catch((raced: unknown) => {
      if (!(raced instanceof StoreError) || raced.reason !== 'conflict') throw raced;
    });
  }
}

/** `at` is where in the path the hash is. */
async function images(context: V2Context, place: Place, at: number): Promise<void> {
  const { deps, caller, method } = context;
  const store = deps.images;
  if (!store || context.parts.length > at + 1) {
    fail(404, 'unsupported', `No route for ${context.url.pathname}.`);
  }
  const added = (hash: string, size: number, detail: Record<string, unknown> = {}) =>
    context.record({
      operation: 'image.add',
      outcome: 'ok',
      subject: caller.subject,
      docId: place.docId,
      detail: {
        hash,
        size,
        ...detail,
        ...(place.workspaceId && { workspaceId: place.workspaceId }),
      },
    });

  if (context.parts.length === at) {
    if (method !== 'POST') methodNotAllowed(context);
    context.describeForAudit('image.copy', place.docId);
    await place.allow('document.write');
    return copy(context, store, place, added);
  }

  const hash = segment(context, at);
  if (method === 'GET') {
    context.describeForAudit('image.read', place.docId);
    await place.allow('document.read');
    const info = HASH.test(hash) ? await store.info(place.ownerId, hash) : null;
    if (!info) noSuchImage();
    // A browser may keep it, but asks each time whether it still may show it.
    const etag = `"${hash}"`;
    const headers = { etag, 'cache-control': 'private, no-cache' };
    if (context.request.headers['if-none-match'] === etag) {
      return context.sendBytes(304, null, headers);
    }
    const bytes = await store.bytes(place.ownerId, hash);
    if (!bytes) noSuchImage();
    return context.sendBytes(200, bytes, {
      ...headers,
      'content-type': info.mimeType,
      // Opened by its address it is a picture and nothing else.
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    });
  }

  if (method === 'PUT') {
    context.describeForAudit('image.add', place.docId);
    await place.allow('document.write');
    if (!HASH.test(hash)) fail(400, 'bad-request', 'An image is addressed by its SHA-256, in hex.');
    const bytes = await context.readBytes(deps.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES);
    const mimeType = imageTypeOf(bytes);
    if (!mimeType) fail(400, 'not-an-image', 'Send a PNG, JPEG, WebP or GIF image.');
    if (createHash('sha256').update(bytes).digest('hex') !== hash) {
      fail(400, 'bad-request', 'The address is not the SHA-256 of what was sent.');
    }
    await ensureWork(context, place);
    const image = { hash, mimeType, size: bytes.length };
    await store.put(place.ownerId, { ...image, bytes, addedBy: caller.principal.userId });
    await added(hash, bytes.length);
    return context.send(201, { image });
  }

  methodNotAllowed(context);
}

/** Copies one the caller may already read, so that moving a ticket or
 * duplicating a document does not send every picture down and up again. */
async function copy(
  context: V2Context,
  store: ImageStore,
  place: Place,
  added: (hash: string, size: number, detail: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const body = await context.readJson();
  const from = (body.from ?? {}) as { docId?: unknown; workspaceId?: unknown };
  const { hash } = body;
  const source =
    typeof from.docId === 'string' && from.docId !== '' && from.workspaceId === undefined
      ? inDocument(context, from.docId)
      : typeof from.workspaceId === 'string' && from.workspaceId !== '' && from.docId === undefined
        ? inWork(context, from.workspaceId)
        : null;
  if (!source || typeof hash !== 'string' || !HASH.test(hash)) {
    fail(400, 'bad-request', 'Send the hash, and from: either a docId or a workspaceId.');
  }
  await source.allow('document.read');
  const image = await store.info(source.ownerId, hash);
  const bytes = image && (await store.bytes(source.ownerId, hash));
  if (!image || !bytes) noSuchImage();
  await ensureWork(context, place);
  await store.put(place.ownerId, { ...image, bytes, addedBy: context.caller.principal.userId });
  await added(hash, image.size, { from });
  return context.send(201, { image });
}

function noSuchImage(): never {
  fail(404, 'not-found', 'There is no such image here.');
}
