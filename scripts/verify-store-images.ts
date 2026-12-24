/**
 * Images in the store: who may add, read and copy one, and what becomes of
 * it when the document it is in does.
 *
 * Runs in memory, with a bucket and without. Also against:
 *   DATABASE_URL             PostgreSQL
 *   S3_TEST_ENDPOINT         a real bucket, with S3_TEST_BUCKET,
 *                            S3_TEST_KEY and S3_TEST_SECRET
 *
 * Run with: npx tsx scripts/verify-store-images.ts
 */
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import pg from 'pg';
import { createMemoryBlobStore, type MemoryTx } from '../store/src/blobStore.ts';
import { createDocumentService } from '../store/src/documentService.ts';
import { createMemoryDocumentCatalog } from '../store/src/documentCatalog.ts';
import { createHttpService, type StoreBackend } from '../store/src/httpService.ts';
import { type Bucket, createMemoryBucket, createS3Bucket } from '../store/src/images/bucket.ts';
import {
  createImageStore,
  createMemoryImageRows,
  imageKey,
  type ImageRows,
} from '../store/src/images/imageStore.ts';
import { createPostgresImageRows } from '../store/src/images/postgresImageRows.ts';
import { createPostgresDocumentCatalog } from '../store/src/postgresDocumentCatalog.ts';
import { createPostgresStore } from '../store/src/postgresStore.ts';
import { createPostgresUserDirectory } from '../store/src/postgresUserDirectory.ts';
import { createPostgresWorkspaceStore } from '../store/src/postgresWorkspaces.ts';
import { createSessionStore, SESSION_COOKIE } from '../store/src/auth/sessions.ts';
import type { Provider } from '../store/src/auth/providers.ts';
import { createMemoryUserDirectory } from '../store/src/userDirectory.ts';
import { createMemoryWorkspaceStore } from '../store/src/workspaces.ts';
import { createV2Api } from '../store/src/v2/api.ts';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const DATABASE_URL = process.env.DATABASE_URL ?? '';
const S3 = process.env.S3_TEST_ENDPOINT ?? '';
const EDITOR = 'https://editor.example';
const MAX = 64 * 1024;
const MAX_FILE = 128 * 1024;
const DAY = 24 * 60 * 60 * 1000;

/** Sign-in is not under test here; sessions are made directly. */
const notUsed = async () => {
  throw new Error('not used');
};
const noProvider: Provider = {
  id: 'test',
  begin: notUsed,
  complete: notUsed,
  describe: () => ({ kind: 'oidc', clientId: 'test' }),
};

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
/** Different every time, so that runs against one bucket do not meet. */
const png = (size = 5000) =>
  new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(size)]));

interface Backend {
  documents: StoreBackend;
  directory: ReturnType<typeof createMemoryUserDirectory>;
  workspaces: ReturnType<typeof createMemoryWorkspaceStore>;
  catalog: ReturnType<typeof createMemoryDocumentCatalog>;
  rows: ImageRows;
  /** Removes what the test made. */
  clean(): Promise<void>;
  close(): Promise<void>;
}

function memory(): Backend {
  const blobs = createMemoryBlobStore();
  const documents = createDocumentService<MemoryTx>({
    blobs,
    begin: () => blobs.begin(),
    commit: (tx) => blobs.commit(tx),
    rollback: (tx) => blobs.rollback(tx),
  }) as unknown as StoreBackend;
  const directory = createMemoryUserDirectory();
  const exists = (asked: Promise<unknown>) =>
    asked.then(
      () => true,
      () => false,
    );
  const workspaces = createMemoryWorkspaceStore({
    userExists: (id) => exists(directory.getUser(id)),
  });
  return {
    documents,
    directory,
    workspaces,
    catalog: createMemoryDocumentCatalog({
      workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
    }),
    rows: createMemoryImageRows((id) => exists(documents.head(id, { includeDeleted: true }))),
    clean: async () => {},
    close: async () => {},
  };
}

async function postgres(): Promise<Backend> {
  const store = createPostgresStore({ connectionString: DATABASE_URL });
  await store.migrate();
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  return {
    documents: store as unknown as StoreBackend,
    directory: createPostgresUserDirectory(pool) as Backend['directory'],
    workspaces: createPostgresWorkspaceStore(pool) as Backend['workspaces'],
    catalog: createPostgresDocumentCatalog(pool) as Backend['catalog'],
    rows: createPostgresImageRows(pool),
    async clean() {
      const mine = `SELECT workspace_id FROM workspaces WHERE name LIKE 'IMG %'`;
      await pool.query(`DELETE FROM documents WHERE doc_id LIKE 'img-%'`);
      await pool.query(
        `DELETE FROM documents WHERE doc_id IN (SELECT 'workspace-work:' || workspace_id FROM (${mine}) w)`,
      );
      await pool.query(`DELETE FROM workspaces WHERE name LIKE 'IMG %'`);
      await pool.query(`DELETE FROM users WHERE issuer = 'https://images.test'`);
    },
    async close() {
      await pool.end();
      await store.close();
    },
  };
}

async function run(label: string, backend: Backend, bucket: Bucket | null) {
  console.log(`\n=== ${label} ===`);
  const sessions = createSessionStore();
  let origin = '';
  let broken = false;
  // The same bucket, able to be away.
  const flaky: Bucket | null = bucket && {
    ...bucket,
    async put(...args) {
      if (broken) throw new Error('(the test took the bucket away)');
      return bucket.put(...args);
    },
  };
  const images = createImageStore({ rows: backend.rows, bucket: flaky });
  const server = createHttpService({
    providers: [noProvider],
    sessions,
    directory: backend.directory,
    allowedOrigins: [EDITOR],
    publicUrl: () => origin,
    v2: createV2Api({
      ...backend,
      images,
      maxImageBytes: MAX,
      maxFileBytes: MAX_FILE,
      isAdmin: ({ groups }) => groups.includes('admins'),
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [EDITOR],
    }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const signIn = async (name: string, groups: string[] = []) => {
    const who = { issuer: 'https://images.test', subject: name, displayName: name };
    const user = await backend.directory.upsertUser(who);
    const session = await sessions.create({ ...who, groups });
    await sessions.setUserId(session.id, user.userId);
    return { userId: user.userId, cookie: `${SESSION_COOKIE}=${session.id}` };
  };
  type Actor = Awaited<ReturnType<typeof signIn>>;
  const call = async (
    actor: Actor,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const raw = body instanceof Uint8Array;
    const response = await fetch(`${origin}/v2${path}`, {
      method,
      headers: {
        cookie: actor.cookie,
        ...(body === undefined ? {} : { 'content-type': raw ? 'image/png' : 'application/json' }),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : raw
            ? (body as Uint8Array<ArrayBuffer>)
            : JSON.stringify(body),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const isJson = /json/.test(response.headers.get('content-type') ?? '');
    const json = isJson
      ? (JSON.parse(Buffer.from(bytes).toString()) as Record<string, unknown>)
      : {};
    return { status: response.status, bytes, json, headers: response.headers };
  };

  try {
    const admin = await signIn('admin', ['admins']);
    const ed = await signIn('ed');
    const vic = await signIn('vic');
    const out = await signIn('out');
    const workspace = async (name: string, members: [Actor, string][]) => {
      const made = await call(admin, 'POST', '/workspaces', { name: `IMG ${name}` });
      const id = (made.json.workspace as { workspaceId: string }).workspaceId;
      for (const [who, role] of members) {
        await call(admin, 'PUT', `/workspaces/${id}/members/${who.userId}`, { role });
      }
      return id;
    };
    const document = async (workspaceId: string) => {
      const docId = `img-${randomUUID()}`;
      await call(admin, 'POST', `/workspaces/${workspaceId}/documents`, { docId, title: 'Doc' });
      return docId;
    };
    const A = await workspace('A', [
      [ed, 'editor'],
      [vic, 'viewer'],
    ]);
    const B = await workspace('B', [[out, 'editor']]);
    const [doc, second, elsewhere] = [await document(A), await document(A), await document(B)];
    const at = (docId: string, hash: string) => `/documents/${docId}/images/${hash}`;

    const picture = png();
    const hash = sha(picture);
    const added = await call(ed, 'PUT', at(doc, hash), picture, { origin: EDITOR });
    check(
      added.status === 201 &&
        JSON.stringify(added.json.image) ===
          JSON.stringify({ hash, mimeType: 'image/png', size: picture.length }),
      'an editor adds an image',
    );
    const read = await call(vic, 'GET', at(doc, hash));
    check(
      read.status === 200 && sha(read.bytes) === hash,
      'and someone who may only read the document gets the same bytes back',
    );
    check(
      read.headers.get('content-type') === 'image/png' &&
        read.headers.get('x-content-type-options') === 'nosniff' &&
        /sandbox/.test(read.headers.get('content-security-policy') ?? ''),
      'as an image and nothing a browser could run',
    );
    check(
      (await call(ed, 'PUT', at(doc, hash), picture)).status === 201,
      'adding it again is fine',
    );

    check(
      (await call(out, 'GET', at(doc, hash))).status === 404 &&
        (await call(out, 'GET', at(elsewhere, hash))).status === 404,
      'knowing its hash gets someone outside nothing, through that document or their own',
    );
    const etag = read.headers.get('etag') ?? '';
    const again = await call(vic, 'GET', at(doc, hash), undefined, { 'if-none-match': etag });
    check(
      again.status === 304 && again.bytes.length === 0,
      'a browser that has it is not sent it twice',
    );
    await call(admin, 'DELETE', `/workspaces/${A}/members/${vic.userId}`);
    check(
      (await call(vic, 'GET', at(doc, hash), undefined, { 'if-none-match': etag })).status === 404,
      'but is refused once the person no longer has access',
    );
    await call(admin, 'PUT', `/workspaces/${A}/members/${vic.userId}`, { role: 'viewer' });

    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const large = png(MAX);
    check(
      (await call(ed, 'PUT', at(doc, sha(svg)), svg)).status === 400,
      'what is not a PNG, JPEG, WebP or GIF is refused, whatever it is sent as',
    );
    check(
      (await call(ed, 'PUT', at(doc, hash), png())).status === 400 &&
        (await call(ed, 'PUT', at(doc, 'nonsense'), picture)).status === 400,
      'so is one that is not what its address says',
    );
    check((await call(ed, 'PUT', at(doc, sha(large)), large)).status === 413, 'and one too large');
    check(
      (await call(ed, 'PUT', at(doc, hash), picture, { origin: 'https://evil.example' })).status ===
        403,
      'and one another site had the browser send',
    );

    console.log('  -- files of any kind --');
    const fileAt = (docId: string, of: string) => `/documents/${docId}/files/${of}`;
    const asBytes = { 'content-type': 'application/octet-stream' };
    const page = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
    const attached = await call(ed, 'PUT', fileAt(doc, sha(page)), page, asBytes);
    check(
      attached.status === 201 &&
        (attached.json.file as { mimeType: string }).mimeType === 'application/octet-stream',
      'an editor attaches a file that is not an image',
    );
    for (const path of [fileAt(doc, sha(page)), at(doc, sha(page))]) {
      const got = await call(vic, 'GET', path);
      check(
        sha(got.bytes) === sha(page) &&
          got.headers.get('content-type') === 'application/octet-stream' &&
          got.headers.get('content-disposition') === 'attachment',
        `a viewer downloads it from ${path.includes('/files/') ? 'files' : 'images'}, never as a page`,
      );
    }
    check(
      (await call(out, 'GET', fileAt(doc, sha(page)))).status === 404 &&
        (await call(vic, 'PUT', fileAt(doc, sha(page)), page, asBytes)).status === 403,
      'someone outside cannot, and a viewer adds none',
    );
    const startsWith = (hex: string) =>
      new Uint8Array(Buffer.concat([Buffer.from(hex, 'hex'), randomBytes(500)]));
    const typeOf = async (bytes: Uint8Array) =>
      (
        (await call(ed, 'PUT', fileAt(doc, sha(bytes)), bytes, asBytes)).json.file as {
          mimeType: string;
        }
      ).mimeType;
    check(
      (await typeOf(startsWith('000000206674797069736f6d'))) === 'video/mp4' &&
        (await typeOf(startsWith('1a45dfa39f4286810142f7810142f2810442f381084282847765626d'))) ===
          'video/webm' &&
        (await typeOf(startsWith('000000206674797068656963'))) === 'application/octet-stream' &&
        (await typeOf(png())) === 'image/png',
      'videos and images are known by their first bytes, and a HEIC photo is not a video',
    );
    const big = png(MAX);
    const tooBig = png(MAX_FILE);
    check(
      (await call(ed, 'PUT', fileAt(doc, sha(big)), big, asBytes)).status === 201 &&
        (await call(ed, 'PUT', fileAt(doc, sha(tooBig)), tooBig, asBytes)).status === 413,
      'files have a limit of their own',
    );
    check(
      (
        await call(ed, 'PUT', fileAt(doc, sha(page)), page, {
          ...asBytes,
          origin: 'https://evil.example',
        })
      ).status === 403,
      'one another site had the browser send is refused',
    );
    const ticketFiles = `/workspaces/${A}/work/files`;
    check(
      (await call(ed, 'POST', ticketFiles, { hash: sha(page), from: { docId: doc } })).status ===
        201 && sha((await call(vic, 'GET', `${ticketFiles}/${sha(page)}`)).bytes) === sha(page),
      'a file goes with a ticket to the workspace',
    );

    console.log('  -- copying --');
    const copy = (who: Actor, to: string, from: object, what = hash) =>
      call(who, 'POST', to, { hash: what, from });
    const work = `/workspaces/${A}/work/images`;
    check(
      (await copy(ed, work, { docId: doc })).status === 201 &&
        sha((await call(vic, 'GET', `${work}/${hash}`)).bytes) === hash,
      'an image goes with a ticket to the workspace, even before the workspace has any other',
    );
    check(
      (await copy(ed, `/documents/${second}/images`, { workspaceId: A })).status === 201 &&
        (await call(ed, 'GET', at(second, hash))).status === 200,
      'and from there to another document',
    );
    check(
      (await copy(out, `/documents/${elsewhere}/images`, { docId: doc })).status === 404 &&
        (await copy(vic, `/documents/${second}/images`, { docId: doc })).status === 403 &&
        (await copy(ed, `/documents/${elsewhere}/images`, { docId: doc })).status === 404,
      'only from where one may read, to where one may write',
    );
    check(
      (await copy(ed, work, { docId: doc }, 'a'.repeat(64))).status === 404 &&
        (await copy(ed, work, { docId: doc, workspaceId: A })).status === 400 &&
        (await copy(ed, work, {})).status === 400,
      'one that is not there cannot be copied, nor from nowhere in particular',
    );

    console.log('  -- what becomes of them --');
    await call(ed, 'DELETE', `/documents/${doc}`);
    check(
      (await call(ed, 'GET', at(doc, hash))).status === 410,
      'one in a deleted document is not read',
    );
    await images.removeOrphans({ now: new Date(Date.now() + 2 * DAY) });
    await call(ed, 'POST', `/documents/${doc}/restore`);
    check(
      sha((await call(ed, 'GET', at(doc, hash))).bytes) === hash,
      'and is there again when the document is restored, whatever was tidied meanwhile',
    );
    await call(admin, 'PUT', `/documents/${doc}/hold`, { reason: 'audit' });
    check(
      (await call(admin, 'POST', `/documents/${doc}/purge`)).status === 409 &&
        (await call(ed, 'GET', at(doc, hash))).status === 200,
      'a legal hold keeps it',
    );
    await call(admin, 'DELETE', `/documents/${doc}/hold`);
    check((await call(admin, 'POST', `/documents/${doc}/purge`)).status === 200, 'purging');
    check(
      (await images.bytes(doc, hash)) === null &&
        (await bucket?.get(imageKey(doc, hash))) == null &&
        sha((await call(ed, 'GET', at(second, hash))).bytes) === hash,
      'removes the bytes at once, and not the copy another document has',
    );

    if (bucket) {
      console.log('  -- a bucket and a database that disagree --');
      const lost = png();
      broken = true;
      console.error = () => {};
      const failed = await call(ed, 'PUT', at(second, sha(lost)), lost);
      broken = false;
      console.error = report;
      check(
        failed.status === 500 && (await call(ed, 'GET', at(second, sha(lost)))).status === 404,
        'an image the bucket did not take is not said to be there',
      );
      const stray = imageKey(second, sha(lost));
      await bucket.put(stray, lost, 'image/png');
      await images.removeOrphans({ ownerId: second });
      const waited = (await bucket.get(stray)) !== null;
      await images.removeOrphans({ ownerId: second, now: new Date(Date.now() + 2 * DAY) });
      check(
        waited && (await bucket.get(stray)) === null,
        'bytes with no record are removed, a day later: they may be an upload under way',
      );
      check(
        (await call(ed, 'GET', at(second, hash))).status === 200,
        'and the ones that have a record are left',
      );
      const before = png();
      await createImageStore({ rows: backend.rows, bucket: null }).put(second, {
        hash: sha(before),
        mimeType: 'image/png',
        size: before.length,
        bytes: before,
        addedBy: ed.userId,
      });
      check(
        sha((await call(ed, 'GET', at(second, sha(before)))).bytes) === sha(before),
        'a store given a bucket later still has the images from before',
      );
    }
    for (const docId of [second, elsewhere]) await call(admin, 'POST', `/documents/${docId}/purge`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await backend.clean();
    // The images of what was just removed.
    await images.removeOrphans();
    await backend.close();
  }
}

const report = console.error;

/** Listing more than fits in one reply, and names that need escaping. */
async function realBucket(bucket: Bucket) {
  console.log('\n=== The bucket itself ===');
  const prefix = `images/verify ${randomUUID()} +&'()/`;
  const keys = Array.from({ length: 1005 }, (_, n) => `${prefix}${n}`);
  const each = async (work: (key: string) => Promise<unknown>) => {
    for (let i = 0; i < keys.length; i += 50) await Promise.all(keys.slice(i, i + 50).map(work));
  };
  await each((key) => bucket.put(key, new TextEncoder().encode(key), 'image/png'));
  const listed: string[] = [];
  let pages = 0;
  for await (const page of bucket.list(prefix)) {
    pages++;
    listed.push(...page.map((object) => object.key));
  }
  check(
    pages > 1 && listed.sort().join() === [...keys].sort().join(),
    `it lists all ${keys.length} objects, over ${pages} pages, by the names they were given`,
  );
  check(
    Buffer.from((await bucket.get(keys[7])) ?? []).toString() === keys[7],
    'and gives one back',
  );
  await each((key) => bucket.delete(key));
  check((await bucket.get(keys[7])) === null, 'and removes them');
  await bucket.delete(keys[7]);
  check(true, 'removing one that is gone is not an error');
}

async function main() {
  await run('in memory, no bucket', memory(), null);
  await run('in memory, with a bucket', memory(), createMemoryBucket());
  const s3 = S3
    ? createS3Bucket({
        endpoint: S3,
        bucket: process.env.S3_TEST_BUCKET ?? '',
        accessKeyId: process.env.S3_TEST_KEY ?? '',
        secretAccessKey: process.env.S3_TEST_SECRET ?? '',
        region: 'us-east-1',
      })
    : null;
  if (DATABASE_URL) await run('PostgreSQL, no bucket', await postgres(), null);
  else console.log('\n(DATABASE_URL is not set: PostgreSQL is not covered by this run)');
  if (s3) {
    await run('a real bucket', DATABASE_URL ? await postgres() : memory(), s3);
    await realBucket(s3);
  } else console.log('\n(S3_TEST_ENDPOINT is not set: no real bucket is covered by this run)');
  console.log(failures ? `\n${failures} failure(s)` : '\nAll store image checks passed.');
  if (failures) process.exit(1);
}

void main();
