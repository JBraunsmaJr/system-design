/**
 * A store in memory, with sign-in and a bucket, for the browser suites that
 * add images and files.
 */
import type { AddressInfo } from 'net';
import { startTestOidcProvider } from './testIdentityProviders';
import { createMemoryBlobStore, type MemoryTx } from '../../store/src/blobStore';
import { createDocumentService } from '../../store/src/documentService';
import { createHttpService, type StoreBackend } from '../../store/src/httpService';
import { createMemoryUserDirectory } from '../../store/src/userDirectory';
import { createSessionStore } from '../../store/src/auth/sessions';
import { createProvider } from '../../store/src/auth/providers';
import { createMemoryWorkspaceStore } from '../../store/src/workspaces';
import { createMemoryDocumentCatalog } from '../../store/src/documentCatalog';
import { createImageStore, createMemoryImageRows } from '../../store/src/images/imageStore';
import { createMemoryBucket } from '../../store/src/images/bucket';
import { createV2Api } from '../../store/src/v2/api';

export const ADMIN_GROUP = 'notebook-admin';
const RELAY_SECRET = 'images-suite-secret-not-for-use-0123456789abcdef';

export async function startImageStore(appOrigin: string) {
  const blobs = createMemoryBlobStore();
  const documents = createDocumentService<MemoryTx>({
    blobs,
    begin: () => blobs.begin(),
    commit: (tx) => blobs.commit(tx),
    rollback: (tx) => blobs.rollback(tx),
  });
  const directory = createMemoryUserDirectory();
  const workspaces = createMemoryWorkspaceStore({
    userExists: (userId) =>
      directory.getUser(userId).then(
        () => true,
        () => false,
      ),
  });
  const catalog = createMemoryDocumentCatalog({
    workspaceExists: async (id) => (await workspaces.getWorkspace(id)) !== null,
  });
  const bucket = createMemoryBucket();
  const images = createImageStore({
    rows: createMemoryImageRows(
      async (id) =>
        (await workspaces.getWorkspace(id)) !== null ||
        (await documents.head(id, { includeDeleted: true }).catch(() => null)) !== null,
    ),
    bucket,
  });
  const idp = await startTestOidcProvider({ subject: 'ada' });
  let origin = '';
  const server = createHttpService({
    directory,
    sessions: createSessionStore(),
    providers: [
      createProvider({
        id: 'oidc',
        kind: 'oidc',
        issuer: idp.issuer,
        clientId: idp.clientId,
        clientSecret: idp.clientSecret,
      }),
    ],
    publicUrl: () => origin,
    afterLoginUrl: `${appOrigin}/system-design/`,
    allowedOrigins: [appOrigin],
    relayTokenSecret: RELAY_SECRET,
    v2: createV2Api({
      relayTokenSecret: RELAY_SECRET,
      workspaces,
      catalog,
      documents: documents as unknown as StoreBackend,
      directory,
      images,
      isAdmin: ({ groups }) => groups.includes(ADMIN_GROUP),
      workspaceCreation: 'admins',
      publicUrl: () => origin,
      allowedOrigins: [appOrigin],
    }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    idp,
    workspaces,
    /** How many images a document or a workspace has. */
    async imageCount(id: string) {
      let count = 0;
      for await (const page of bucket.list(`images/${encodeURIComponent(id)}/`))
        count += page.length;
      return count;
    },
    async stop() {
      await new Promise<void>((done) => server.close(() => done()));
      await idp.close();
    },
  };
}
