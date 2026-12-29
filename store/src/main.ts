/**
 * The store, as a process.
 *
 *   node --experimental-strip-types store/src/main.ts
 *
 * Reads its configuration from the environment, prints what it is, applies
 * the schema, and serves. Without DATABASE_URL it runs in memory, which is
 * useful for a demonstration and says so at startup and in /v1/health.
 */
import { createMemoryBlobStore, type MemoryTx } from './blobStore.ts';
import { createDocumentService } from './documentService.ts';
import { createPostgresStore } from './postgresStore.ts';
import { createPostgresUserDirectory } from './postgresUserDirectory.ts';
import { createMemoryUserDirectory } from './userDirectory.ts';
import { createHttpService, createMemoryAuditSink, type StoreBackend } from './httpService.ts';
import { createSessionStore } from './auth/sessions.ts';
import { createPostgresSessionStore } from './auth/postgresSessions.ts';
import { createProvider } from './auth/providers.ts';
import { ConfigError, describeConfig, loadStoreConfig } from './config.ts';
import { createMemoryWorkspaceStore, type WorkspaceStore } from './workspaces.ts';
import { createPostgresWorkspaceStore } from './postgresWorkspaces.ts';
import { createMemoryDocumentCatalog, type DocumentCatalog } from './documentCatalog.ts';
import { createPostgresDocumentCatalog } from './postgresDocumentCatalog.ts';
import { createS3Bucket } from './images/bucket.ts';
import { createImageStore, createMemoryImageRows, type ImageRows } from './images/imageStore.ts';
import { createPostgresImageRows } from './images/postgresImageRows.ts';
import { createGitlabClient } from './gitlab.ts';
import { createSecretBox } from './secrets.ts';
import { createV2Api } from './v2/api.ts';
import pg from 'pg';

async function main() {
  let config;
  try {
    config = loadStoreConfig();
  } catch (error) {
    // Configuration problems are the operator's to fix, so they get a
    // sentence rather than a stack trace.
    console.error(
      `\nThe store cannot start:\n\n  ${error instanceof ConfigError ? error.message : String(error)}\n`,
    );
    process.exit(2);
  }

  console.log('system-design store');
  for (const line of describeConfig(config)) console.log(`  ${line}`);

  let store: StoreBackend;
  let directory;
  let audit;
  let sessions;
  let workspaces: WorkspaceStore;
  let catalog: DocumentCatalog;
  let imageRows: ImageRows;
  let close = async () => {};

  if (config.databaseUrl) {
    const postgres = createPostgresStore({
      connectionString: config.databaseUrl,
      retention: config.retention,
      maxBlobBytes: config.maxBlobBytes,
      maxBlobsPerDocument: config.maxBlobsPerDocument,
      maxTotalBytes: config.maxTotalBytes,
    });
    await postgres.migrate();
    const pool = new pg.Pool({ connectionString: config.databaseUrl });
    store = postgres as unknown as StoreBackend;
    directory = createPostgresUserDirectory(pool);
    audit = postgres.audit;
    // Sessions in the database, so a restart or a second instance does not
    // sign everyone out.
    sessions = createPostgresSessionStore(pool);
    workspaces = createPostgresWorkspaceStore(pool);
    catalog = createPostgresDocumentCatalog(pool);
    imageRows = createPostgresImageRows(pool);
    close = async () => {
      await pool.end();
      await postgres.close();
    };
  } else {
    const blobs = createMemoryBlobStore();
    store = createDocumentService<MemoryTx>({
      blobs,
      begin: () => blobs.begin(),
      commit: (tx) => blobs.commit(tx),
      rollback: (tx) => blobs.rollback(tx),
      retention: config.retention,
      maxBlobBytes: config.maxBlobBytes,
      maxBlobsPerDocument: config.maxBlobsPerDocument,
      maxTotalBytes: config.maxTotalBytes,
    }) as unknown as StoreBackend;
    directory = createMemoryUserDirectory();
    audit = createMemoryAuditSink();
    sessions = createSessionStore();
    // PostgreSQL enforces these two with foreign keys; in memory they are
    // checked against the directory and the workspace store.
    const memoryDirectory = directory;
    const memoryWorkspaces = createMemoryWorkspaceStore({
      userExists: (userId) =>
        memoryDirectory.getUser(userId).then(
          () => true,
          () => false,
        ),
    });
    workspaces = memoryWorkspaces;
    catalog = createMemoryDocumentCatalog({
      workspaceExists: async (id) => (await memoryWorkspaces.getWorkspace(id)) !== null,
    });
    const memoryStore = store;
    imageRows = createMemoryImageRows((ownerId) =>
      memoryStore.head(ownerId, { includeDeleted: true }).then(
        () => true,
        () => false,
      ),
    );
  }

  const bucket = config.imageBucket ? createS3Bucket(config.imageBucket) : null;
  const images = createImageStore({ rows: imageRows, bucket });
  // Said now, by name, and not first by someone's image failing. The store
  // starts regardless: documents do not need the bucket.
  if (bucket) {
    void bucket
      .list('images/')
      .next()
      .catch((error: unknown) => console.error('The image bucket cannot be used yet:', error));
  }

  const admins = new Set(config.admins);
  const adminGroups = new Set(config.adminGroups);
  const server = createHttpService({
    directory,
    audit,
    sessions,
    providers: config.providers.map((provider) => createProvider(provider)),
    publicUrl: config.publicUrl,
    allowedOrigins: config.allowedOrigins,
    afterLoginUrl: config.afterLoginUrl,
    allowUnauthenticated: config.allowUnauthenticated,
    relayTokenSecret: config.relayTokenSecret,
    v2: createV2Api({
      relayTokenSecret: config.relayTokenSecret,
      gitlab: config.gitlab
        ? {
            client: createGitlabClient({ url: config.gitlab.url }),
            secrets: createSecretBox(config.gitlab.secretsKey),
          }
        : null,
      workspaces,
      catalog,
      documents: store,
      images,
      maxImageBytes: config.maxImageBytes,
      maxFileBytes: config.maxFileBytes,
      directory,
      // An administrator is someone listed in ADMIN_SUBJECTS, or in one of
      // ADMIN_GROUPS at their last sign-in.
      isAdmin: ({ issuer, subject, groups }) =>
        admins.has(`${issuer}#${subject}`) || groups.some((group) => adminGroups.has(group)),
      workspaceCreation: config.workspaceCreation,
      allowUnauthenticated: config.allowUnauthenticated,
      publicUrl: () => config.publicUrl,
      allowedOrigins: config.allowedOrigins,
    }),
  });

  // The retention sweep: deleted documents past their retention are
  // removed. Held documents, and anything still inside its retention, are
  // left alone.
  const sweep = setInterval(() => {
    void (store as unknown as { purgeDue?: () => Promise<string[]> })
      .purgeDue?.()
      .then((purged) => {
        if (purged.length > 0)
          console.log(`Purged ${purged.length} document(s) past their retention.`);
      })
      // After it, so that the images of what was just purged go too.
      .then(() => images.removeOrphans())
      .then((removed) => {
        if (removed) console.log(`Removed ${removed} image(s) that belonged to nothing any more.`);
      })
      .catch((error) => console.error('Purge sweep failed:', error));
  }, config.purgeIntervalMs);

  server.listen(config.port, () => console.log(`Ready on port ${config.port}.`));

  const shutdown = async (signal: string) => {
    console.log(`\n${signal}: shutting down.`);
    clearInterval(sweep);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('message', (msg) => {
    if (msg === 'SIGTERM' || msg === 'SIGINT' || msg === 'shutdown') {
      void shutdown(typeof msg === 'string' && msg.startsWith('SIG') ? msg : 'SIGTERM');
    }
  });
}

void main();
