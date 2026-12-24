/**
 * Where images are found and kept: the store, the document, or neither; and
 * that they follow a document into a workspace and a ticket out of one.
 *
 * Run with: npx tsx src/collab/trusted/imageLibrary.verify.ts
 */
import * as Y from 'yjs';
import { StoreClientError } from '../access/storeErrors.ts';
import { bytesToDataUrl, hashBytes } from '../../domain/demos/demoMedia.ts';
import {
  MAX_DOCUMENT_IMAGE_BYTES,
  MAX_DOCUMENT_IMAGES_BYTES,
} from '../../domain/images/documentImages.ts';
import { createDocumentStores, replaceDocumentContents } from '../sync/localDocument.ts';
import { rebaseDocument } from '../sync/rebase.ts';
import { undoControllerFor } from '../stores/undoManager.ts';
import { toDiagramFile } from '../../domain/canvas/serialization.ts';
import { EMPTY_REQUIREMENTS_DOCUMENT } from '../../domain/requirements/requirementsTypes.ts';
import { EMPTY_TEAM_DOCUMENT } from '../../domain/timeline/teamTypes.ts';
import { createYjsImagesStore } from '../stores/yjsImagesStore.ts';
import { createImageLibrary, type ImageLibraryOptions } from './imageLibrary.ts';
import { copyImagesToWorkspace, fetchStoredImages, moveImagesToStore } from './moveImages.ts';
import type { ImagesOf, TrustedStoreClient } from './trustedStoreClient.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const D = 'doc-1';
const W = { workspaceId: 'ws-1' };
const key = (of: ImagesOf, hash: string) =>
  `${typeof of === 'string' ? of : of.workspaceId}/${hash}`;

/** A store that can be away, refuse, or be from before images. */
function fakeStore() {
  const held = new Map<string, Blob>();
  /** The ones that were sent as files, not images. */
  const files = new Set<string>();
  let failWith: StoreClientError | null = null;
  const asked: string[] = [];
  const check = () => {
    if (failWith) throw failWith;
  };
  const missing = () => new StoreClientError('There is no such image here.', 'not-found', 404);
  const client = {
    async putImage(of: ImagesOf, hash: string, blob: Blob) {
      check();
      held.set(key(of, hash), blob);
    },
    async getImage(of: ImagesOf, hash: string) {
      asked.push(key(of, hash));
      check();
      const blob = held.get(key(of, hash));
      if (!blob) throw missing();
      return blob;
    },
    async putFile(of: ImagesOf, hash: string, blob: Blob) {
      check();
      files.add(key(of, hash));
      held.set(key(of, hash), blob);
    },
    async getFile(of: ImagesOf, hash: string) {
      return client.getImage(of, hash);
    },
    async copyImage(of: ImagesOf, from: ImagesOf, hash: string) {
      check();
      const blob = held.get(key(from, hash));
      if (!blob) throw missing();
      held.set(key(of, hash), blob);
    },
  } as unknown as TrustedStoreClient;
  return {
    client,
    held,
    files,
    asked,
    fail: (error: StoreClientError | null) => (failWith = error),
  };
}

const OFFLINE = new StoreClientError('away', 'offline');
const TOO_OLD = new StoreClientError('No route.', 'store-error', 404);
const png = (size = 40, seed = 1) => new Uint8Array(size).fill(seed);
const file = (name = 'Shot.png', bytes = png()) => new File([bytes], name, { type: 'image/png' });

function library(over: Partial<ImageLibraryOptions> = {}) {
  const doc = new Y.Doc();
  const images = createYjsImagesStore(doc);
  return {
    doc,
    images,
    library: createImageLibrary({
      client: null,
      docId: null,
      workspaceId: null,
      images,
      editable: true,
      // Scaling needs a browser; here an image is what it was.
      prepare: async (blob) => ({
        bytes: new Uint8Array(await blob.arrayBuffer()),
        mimeType: 'image/png',
      }),
      cache: new Map(),
      report: () => {},
      ...over,
    }),
  };
}

async function run() {
  console.log('=== With no store ===');
  const alone = library();
  const kept = await alone.library.add(file(), 'document');
  assert(
    kept.ok && !!alone.images.getSnapshot()[kept.media.id],
    'an image is kept in the document itself',
  );
  const hash = kept.ok ? kept.media.id : '';
  assert(hash === (await hashBytes(png())), 'under the hash of its bytes');
  assert((await alone.library.load(hash, 'document')).ok, 'and found there');
  const large = await alone.library.add(file('big', png(MAX_DOCUMENT_IMAGE_BYTES + 1)), 'document');
  assert(!large.ok && /limited to 1 MB/.test(large.message), 'one over the limit is refused');
  const each = MAX_DOCUMENT_IMAGE_BYTES;
  for (let n = 0; n < MAX_DOCUMENT_IMAGES_BYTES / each - 1; n++) {
    await alone.library.add(file('n', png(each, n + 2)), 'document');
  }
  const tooMany = await alone.library.add(file('n', png(each, 99)), 'document');
  assert(!tooMany.ok && /already keeps/.test(tooMany.message), 'and so is one too many');
  assert((await alone.library.add(file(), 'document')).ok, 'but not one it already has');
  assert(!alone.library.canAdd('workspace'), 'there is no workspace to add one to');
  const absent = await alone.library.load('0'.repeat(64), 'document');
  assert(!absent.ok && absent.reason === 'missing', 'one it does not have is missing');

  console.log('\n=== In a workspace ===');
  const store = fakeStore();
  const shared = library({ client: store.client, docId: D, ...W });
  const sent = await shared.library.add(file(), 'document');
  assert(
    sent.ok && !sent.media.dataUrl && store.held.has(key(D, hash)),
    'an image goes to the store, with the document',
  );
  assert(Object.keys(shared.images.getSnapshot()).length === 0, 'and not into the document');
  await shared.library.add(file('t', png(40, 7)), 'workspace');
  assert(
    store.held.has(key(W, await hashBytes(png(40, 7)))),
    'one in a workspace ticket goes with the workspace',
  );
  const reader = library({ client: store.client, docId: D, ...W, editable: false });
  assert((await reader.library.load(hash, 'workspace')).ok, 'one is looked for in both places');
  const before = store.asked.length;
  assert(
    (await reader.library.load(hash, 'document')).ok && store.asked.length === before,
    'and asked for once',
  );
  assert(
    !reader.library.canAdd('document') && !(await reader.library.keep(file(), 'document')).ok,
    'someone who may only read cannot add one',
  );

  const log = new TextEncoder().encode('12:00 it broke');
  const logHash = await hashBytes(log);
  const logFile = () => new File([log], 'run.log', { type: 'text/html' });
  const attached = await shared.library.attach(logFile(), 'document');
  assert(
    attached.ok &&
      !attached.media.dataUrl &&
      attached.media.mimeType === 'application/octet-stream' &&
      store.files.has(key(D, logHash)),
    'a file of any kind goes to the store as it is, whatever it says it is',
  );
  const got = await reader.library.loadFile(logHash, 'document');
  assert(got.ok && (await got.blob.text()) === '12:00 it broke', 'and comes back the same');
  const own = library();
  assert(
    (await own.library.attach(logFile(), 'document')).ok &&
      (await own.library.loadFile(logHash, 'document')).ok,
    'with no store the document keeps a small one',
  );
  const bigFile = await own.library.attach(
    new File([new Uint8Array(MAX_DOCUMENT_IMAGE_BYTES + 1).fill(1)], 'big.zip'),
    'document',
  );
  assert(!bigFile.ok && /Files kept/.test(bigFile.message), 'and refuses a large one');
  assert(
    !(await own.library.attach(new File([], 'empty.log'), 'document')).ok,
    'an empty one is refused too',
  );
  const leaving = fakeStore();
  await moveImagesToStore(leaving.client, own.doc, D);
  assert(
    leaving.files.has(key(D, logHash)) && Object.keys(own.images.getSnapshot()).length === 0,
    'it moves to the store when the document joins a workspace',
  );

  console.log('\n=== When the store does not take it ===');
  store.fail(OFFLINE);
  const away = library({ client: store.client, docId: D, ...W });
  const later = await away.library.add(file(), 'document');
  assert(
    later.ok && !!away.images.getSnapshot()[hash],
    'out of reach, the document keeps the image for now',
  );
  assert(
    !(await away.library.add(file(), 'workspace')).ok,
    'a workspace ticket has nowhere to keep it, and says so',
  );
  const unreachable = await library({ client: store.client, docId: D }).library.load(
    hash,
    'document',
  );
  assert(!unreachable.ok && unreachable.reason === 'offline', 'reading one says why it cannot');
  store.fail(TOO_OLD);
  const old = library({ client: store.client, docId: D, ...W });
  await old.library.add(file(), 'document');
  assert(
    !!old.images.getSnapshot()[hash],
    'a store from before images leaves them to the document',
  );
  store.fail(new StoreClientError('no', 'forbidden', 403));
  const refused = library({ client: store.client, docId: D, ...W });
  assert(
    !(await refused.library.add(file(), 'document')).ok &&
      Object.keys(refused.images.getSnapshot()).length === 0,
    'a refusal is a refusal: it is not put in the document instead',
  );

  console.log('\n=== Joining a workspace ===');
  const joining = new Y.Doc();
  const stores = createDocumentStores(joining);
  const undo = undoControllerFor(joining);
  const one = { id: hash, name: 'a', mimeType: 'image/png', size: 40 };
  const dataUrl = bytesToDataUrl(png(), 'image/png');
  const second = png(40, 8);
  const secondHash = await hashBytes(second);
  stores.images.add({ ...one, dataUrl });
  stores.images.add({ ...one, id: secondHash, dataUrl: bytesToDataUrl(second, 'image/png') });
  stores.demos.setDemo(
    {
      id: 'd',
      title: 'Demo',
      createdAt: '',
      segments: [{ id: 's', kind: 'image', title: '', mediaId: hash }],
    },
    [{ ...one, dataUrl }],
  );
  store.fail(OFFLINE);
  await moveImagesToStore(store.client, joining, D);
  assert(
    Object.keys(stores.images.getSnapshot()).length === 2,
    'while the store is away nothing leaves the document',
  );
  store.fail(null);
  store.held.clear();
  const moved = await moveImagesToStore(store.client, joining, D);
  assert(
    moved === 3 && store.held.has(key(D, hash)) && store.held.has(key(D, secondHash)),
    'its images are moved to the store',
  );
  const sentBytes = new Uint8Array(await store.held.get(key(D, secondHash))!.arrayBuffer());
  assert(
    (await hashBytes(sentBytes)) === secondHash,
    'byte for byte, which their address depends on',
  );
  assert(Object.keys(stores.images.getSnapshot()).length === 0, 'and out of the document');
  const media = stores.demos.getSnapshot().media[hash];
  assert(!!media && !media.dataUrl, 'a demo still knows its image, without its bytes');
  assert(!undo.canUndo(), 'which is not something to undo');

  console.log('\n=== A ticket moving to the workspace ===');
  store.held.delete(key(D, secondHash));
  stores.images.add({ ...one, id: secondHash, dataUrl: bytesToDataUrl(second, 'image/png') });
  await copyImagesToWorkspace(store.client, joining, D, W.workspaceId, [
    hash,
    secondHash,
    '0'.repeat(64),
  ]);
  assert(
    store.held.has(key(W, hash)) && store.held.has(key(W, secondHash)),
    'its images go with it, from the store or the document; a lost one stops nothing',
  );

  console.log('\n=== Copying a document into the browser ===');
  const thirdHash = await hashBytes(png(40, 7));
  store.held.set(key(W, thirdHash), new Blob([png(40, 7)], { type: 'image/png' }));
  const finding = {
    ...store.client,
    findDocument: async () => ({ workspaceId: W.workspaceId }),
  } as unknown as TrustedStoreClient;
  const fetched = await fetchStoredImages(finding, D, [hash, thirdHash, '0'.repeat(64)]);
  assert(
    [...fetched.keys()].sort().join() === [hash, thirdHash].sort().join() &&
      (fetched.get(hash) ?? '').startsWith('data:image/png;base64,'),
    'it is given its images, those of workspace tickets included',
  );
  store.fail(OFFLINE);
  assert(
    (await fetchStoredImages(finding, D, [hash])).size === 0,
    'and is made without them when they cannot be had',
  );
  assert(
    await copyImagesToWorkspace(store.client, joining, D, W.workspaceId, [hash]).then(
      () => false,
      () => true,
    ),
    'out of reach, the ticket is not moved without them',
  );

  console.log('\n=== The document ===');
  const saved = toDiagramFile(
    'T',
    [],
    [],
    [],
    {
      ...EMPTY_REQUIREMENTS_DOCUMENT,
      items: [{ id: 'R-1', typeId: 'requirement', title: '', body: `![a](image:${hash})` }],
    },
    [],
    EMPTY_TEAM_DOCUMENT,
    [],
    undefined,
    undefined,
    { [hash]: { ...one, dataUrl } },
  );
  replaceDocumentContents(joining, saved);
  assert(
    Object.keys(stores.images.getSnapshot()).join() === hash,
    'opening a file brings its images and leaves the old ones',
  );
  const rebased = createYjsImagesStore(rebaseDocument(joining).doc);
  assert(!!rebased.getSnapshot()[hash], 'rebuilding a document keeps them');

  if (failures > 0) {
    console.error(`\n${failures} failed.`);
    (globalThis as unknown as { process: { exit(code: number): never } }).process.exit(1);
  }
  console.log('\nAll image library checks passed.');
}

void run();
