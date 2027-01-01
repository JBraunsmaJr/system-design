/**
 * A workspace's security record following the store: two people's copies come
 * to agree, a viewer's sends nothing, and a store with none says so.
 *
 *   npx tsx --tsconfig tsconfig.app.json src/collab/trusted/workspaceSecurity.verify.ts
 */
import * as Y from 'yjs';
import { createYjsDiagramStore } from '../stores/yjsDiagramStore.ts';
import { StoreClientError } from '../access/storeErrors.ts';
import type { DocumentLog } from '../sync/documentSync.ts';
import { loadWorkspaceComponents, openWorkspaceSecurity } from './workspaceSecurity.ts';

declare const process: { exit(code: number): never };

let failures = 0;
function check(condition: boolean, label: string) {
  if (condition) console.log(`  ✓ ${label}`);
  else {
    failures++;
    console.log(`  FAIL: ${label}`);
  }
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function eventually(test: () => boolean) {
  for (let i = 0; i < 100 && !test(); i++) await sleep(20);
  return test();
}

const blobs: { kind: string; bytes: Uint8Array }[] = [];
const log: DocumentLog = {
  all: async () => ({ version: blobs.length, blobs: [...blobs] }),
  since: async (version) => ({
    version: blobs.length,
    updates: blobs.slice(version).map((blob) => blob.bytes),
  }),
  append: async (update, expectedVersion) => {
    if (expectedVersion !== blobs.length) throw new Error('conflict');
    blobs.push({ kind: 'update', bytes: update });
    return blobs.length;
  },
  compact: async () => blobs.length,
};
const findings = {
  read: async () => {
    throw new Error('no findings');
  },
  write: async () => {},
};
const open = (readOnly: boolean, from: DocumentLog = log) =>
  openWorkspaceSecurity({
    workspaceId: 'w',
    log: from,
    findings,
    readOnly,
    retryMs: 20,
    pollMs: 20,
    debounceMs: 5,
    longPollSeconds: 0,
  });

const editor = open(false);
const viewer = open(true);
await eventually(() => editor.isSynced() && viewer.isSynced());
editor.store.addService('Orders');
check(
  await eventually(() => viewer.store.getSnapshot().services[0]?.name === 'Orders'),
  'a service one person adds arrives for another',
);
const sent = blobs.length;
viewer.store.addService('Mine');
await sleep(100);
check(blobs.length === sent, 'a viewer’s copy sends nothing');

const none = open(false, {
  ...log,
  all: async () => {
    throw new StoreClientError('not here', 'not-found', 404);
  },
});
check(
  await eventually(() => none.isUnavailable()),
  'a store that keeps no such record says so, and the page then has no Security',
);
check(!none.isSynced(), 'and nothing is taken for an empty record');
for (const one of [editor, viewer, none]) one.close();

const drawn = new Y.Doc();
const diagram = createYjsDiagramStore(drawn);
diagram.addNode([], 'typed', { x: 0, y: 0 }, {
  nodeType: 'microservice',
  label: 'Order Service',
} as never);
diagram.addNode([], 'typed', { x: 0, y: 90 }, { nodeType: 'return', label: '200 OK' } as never);
const components = await loadWorkspaceComponents({
  listDocuments: async () => [{ docId: 'd', title: 'Shop' }],
  documentLog: () => ({
    all: async () => ({
      version: 1,
      blobs: [{ kind: 'update', bytes: Y.encodeStateAsUpdate(drawn) }],
    }),
  }),
});
check(
  components.map((one) => one.label).join() === 'Order Service',
  'a service can be linked to the parts of a system, and not to steps in its code',
);

if (failures > 0) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll workspace security record checks passed.');
process.exit(0);
