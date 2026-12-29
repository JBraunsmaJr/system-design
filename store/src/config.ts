/**
 * The store's configuration.
 *
 * Everything comes from the environment, and anything unusable stops
 * startup with a sentence saying what to set. The alternative - starting
 * with a quiet default - is how a deployment ends up unauthenticated, or
 * keeping records for thirty days when it meant seven years.
 */
import { parseRetentionPeriod, describeRetention, type RetentionPeriod } from './retention.ts';
import type { ProviderConfig } from './auth/providers.ts';
import type { S3Config } from './images/bucket.ts';

export interface StoreConfig {
  port: number;
  databaseUrl: string | null;
  /** The store's own public address: where providers send people back to,
   * and what decides whether its cookie is marked Secure. */
  publicUrl: string;
  /** Origins the editor is served from. */
  allowedOrigins: string[];
  /**
   * Where the browser is sent once it has signed in - the editor, not the
   * store. Defaults to the first allowed origin, because landing on the
   * store's own root is never what anyone wanted.
   */
  afterLoginUrl: string;
  providers: ProviderConfig[];
  /** ADMIN_SUBJECTS: `issuer#subject` for each administrator. */
  admins: string[];
  /**
   * ADMIN_GROUPS: identity-provider groups whose members are store
   * administrators in the workspace API. Read from each sign-in, like every
   * other group, so adding or removing an administrator is done at the
   * provider and takes effect when they next sign in.
   */
  adminGroups: string[];
  /** WORKSPACE_CREATION: who may create workspaces in the workspace API. */
  workspaceCreation: 'admins' | 'anyone';
  retention: RetentionPeriod;
  /**
   * RELAY_TOKEN_SECRET: shared with the relay, which admits only peers carrying a
   * room token signed with it. Absent means an open relay. It has to reach
   * the store as well as the relay: a relay that requires tokens beside a
   * store that cannot issue them admits nobody at all.
   */
  relayTokenSecret: string | null;
  maxBlobBytes: number;
  maxBlobsPerDocument: number;
  maxTotalBytes: number;
  /** The largest image taken. */
  maxImageBytes: number;
  /** The largest file of any other kind taken. */
  maxFileBytes: number;
  /** Where images and files are kept. Null keeps them in the database. */
  imageBucket: S3Config | null;
  /**
   * GITLAB_URL and SECRETS_KEY: the GitLab workspaces may connect to, and
   * what the tokens they connect with are encrypted with. Null when there is
   * none to connect to.
   */
  gitlab: { url: string; secretsKey: string } | null;
  /** How often the retention sweep runs. */
  purgeIntervalMs: number;
  /** Development only: no sign-in at all. */
  allowUnauthenticated: boolean;
  /**
   * Settings found in the environment that this version no longer reads.
   * Named at startup, so nobody goes on believing they do something.
   */
  retiredSettings: string[];
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

const required = (env: Env, name: string, why: string): string => {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is required: ${why}`);
  return value;
};

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const positive = (env: Env, name: string, fallback: number): number => {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new ConfigError(`${name} must be a positive number, not "${raw}".`);
  return value;
};

function url(name: string, value: string): string {
  try {
    return new URL(value).origin + new URL(value).pathname.replace(/\/+$/, '');
  } catch {
    throw new ConfigError(`${name} must be an absolute URL, not "${value}".`);
  }
}

export function loadStoreConfig(env: Env = process.env): StoreConfig {
  const allowUnauthenticated = env.ALLOW_UNAUTHENTICATED === 'true';
  const publicUrl = url(
    'PUBLIC_URL',
    required(
      env,
      'PUBLIC_URL',
      'the address people reach this store at, so sign-in can return to it.',
    ),
  );
  const allowedOrigins = list(env.ALLOWED_ORIGINS).map((origin) => url('ALLOWED_ORIGINS', origin));

  const providers: ProviderConfig[] = [];
  for (const id of list(env.AUTH_PROVIDERS)) {
    if (id === 'oidc') {
      providers.push({
        id,
        kind: 'oidc',
        issuer: url(
          'OIDC_ISSUER',
          required(
            env,
            'OIDC_ISSUER',
            "the identity provider's issuer URL, for example a Keycloak realm.",
          ),
        ),
        // Where this server reaches the provider, when that differs from
        // where the browser does - a container network, usually.
        ...(env.OIDC_INTERNAL_URL?.trim()
          ? { internalUrl: url('OIDC_INTERNAL_URL', env.OIDC_INTERNAL_URL.trim()) }
          : {}),
        clientId: required(env, 'OIDC_CLIENT_ID', 'the client this store is registered as.'),
        clientSecret: required(
          env,
          'OIDC_CLIENT_SECRET',
          'the client secret; it stays on the server.',
        ),
        scopes: list(env.OIDC_SCOPES).length ? list(env.OIDC_SCOPES) : undefined,
        // The ID-token claim holding groups, which workspace roles and
        // ADMIN_GROUPS are matched against.
        groupsClaim: env.OIDC_GROUPS_CLAIM?.trim() || 'groups',
        groupsClaimAbsent: parseGroupsClaimAbsent(env.OIDC_GROUPS_CLAIM_ABSENT),
      });
    } else if (id === 'github') {
      providers.push({
        id,
        kind: 'github',
        clientId: required(env, 'GITHUB_CLIENT_ID', "the GitHub OAuth app's client id."),
        clientSecret: required(
          env,
          'GITHUB_CLIENT_SECRET',
          "the GitHub OAuth app's client secret.",
        ),
        ...(env.GITHUB_AUTHORIZE_URL ? { authorizeUrl: env.GITHUB_AUTHORIZE_URL } : {}),
        ...(env.GITHUB_TOKEN_URL ? { tokenUrl: env.GITHUB_TOKEN_URL } : {}),
        ...(env.GITHUB_USER_URL ? { userUrl: env.GITHUB_USER_URL } : {}),
      });
    } else {
      throw new ConfigError(
        `AUTH_PROVIDERS names an unknown provider "${id}". Supported: oidc, github.`,
      );
    }
  }

  if (providers.length === 0 && !allowUnauthenticated) {
    throw new ConfigError(
      'No sign-in is configured. Set AUTH_PROVIDERS (oidc and/or github), or ALLOW_UNAUTHENTICATED=true for development only - a store with neither would be open to anyone who can reach it.',
    );
  }

  // Secure cookies only travel over HTTPS, and a cross-origin editor needs
  // SameSite=None, which requires Secure. Browsers make an exception for
  // localhost, which is what lets development work over plain HTTP.
  const localOnly = (value: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(value);
  const crossOrigin = allowedOrigins.some((origin) => origin !== new URL(publicUrl).origin);
  if (crossOrigin && !publicUrl.startsWith('https://') && !localOnly(publicUrl)) {
    throw new ConfigError(
      `The editor at ${allowedOrigins.join(', ')} is on a different origin from this store (${publicUrl}), which needs a SameSite=None cookie, which browsers only accept over HTTPS. Serve the store over HTTPS, or put both behind one origin.`,
    );
  }

  // Only somewhere this deployment already trusts: an arbitrary address
  // here would be an open redirect off the back of a real sign-in.
  const configuredAfterLogin = env.AFTER_LOGIN_URL?.trim();
  const afterLoginUrl = configuredAfterLogin
    ? url('AFTER_LOGIN_URL', configuredAfterLogin)
    : (allowedOrigins[0] ?? publicUrl);
  if (configuredAfterLogin) {
    const target = new URL(afterLoginUrl).origin;
    const trusted = [
      ...allowedOrigins.map((origin) => new URL(origin).origin),
      new URL(publicUrl).origin,
    ];
    if (!trusted.includes(target)) {
      throw new ConfigError(
        `AFTER_LOGIN_URL points at ${target}, which is neither this store nor an allowed editor origin (${trusted.join(', ')}). ` +
          `Sending people somewhere else after they sign in would be an open redirect.`,
      );
    }
  }

  const relayTokenSecret = env.RELAY_TOKEN_SECRET?.trim() || null;
  if (relayTokenSecret && relayTokenSecret.length < 32) {
    throw new ConfigError(
      `RELAY_TOKEN_SECRET is ${relayTokenSecret.length} characters; use at least 32 random ones (openssl rand -hex 32). It is the only thing between someone who can reach the relay and every session.`,
    );
  }

  const workspaceCreation = (env.WORKSPACE_CREATION ?? 'admins').trim().toLowerCase();
  if (workspaceCreation !== 'admins' && workspaceCreation !== 'anyone') {
    throw new ConfigError(
      `WORKSPACE_CREATION must be "admins" or "anyone", not "${env.WORKSPACE_CREATION}".`,
    );
  }

  return {
    port: positive(env, 'PORT', 8080),
    databaseUrl: env.DATABASE_URL?.trim() || null,
    publicUrl,
    allowedOrigins,
    afterLoginUrl,
    providers,
    admins: list(env.ADMIN_SUBJECTS),
    adminGroups: list(env.ADMIN_GROUPS),
    workspaceCreation,
    retention: parseRetentionPeriod(env.RETENTION_PERIOD),
    relayTokenSecret,
    maxBlobBytes: positive(env, 'MAX_BLOB_BYTES', 8 * 1024 * 1024),
    maxBlobsPerDocument: positive(env, 'MAX_BLOBS_PER_DOCUMENT', 100_000),
    maxTotalBytes: positive(env, 'MAX_TOTAL_BYTES', Number.POSITIVE_INFINITY),
    maxImageBytes: positive(env, 'MAX_IMAGE_BYTES', 10 * 1024 * 1024),
    maxFileBytes: positive(env, 'MAX_FILE_BYTES', 50 * 1024 * 1024),
    imageBucket: imageBucket(env),
    gitlab: gitlab(env),
    purgeIntervalMs: positive(env, 'PURGE_INTERVAL_MINUTES', 60) * 60_000,
    allowUnauthenticated,
    retiredSettings: RETIRED_SETTINGS.filter((name) => env[name]?.trim()),
  };
}

/** Tokens are never kept unencrypted, so there is no GitLab without a key. */
function gitlab(env: Env): StoreConfig['gitlab'] {
  const secretsKey = env.SECRETS_KEY?.trim() ?? '';
  if (secretsKey && secretsKey.length < 32) {
    throw new ConfigError(
      `SECRETS_KEY is ${secretsKey.length} characters; use at least 32 random ones (openssl rand -hex 32). It is what the workspaces' GitLab tokens are encrypted with.`,
    );
  }
  const address = env.GITLAB_URL?.trim();
  if (!address) return null;
  const at = url('GITLAB_URL', address);
  if (!/^https?:/.test(at)) {
    throw new ConfigError(`GITLAB_URL must start with https:// or http://, not "${address}".`);
  }
  return {
    url: at,
    secretsKey: required(
      env,
      'SECRETS_KEY',
      'with GITLAB_URL set, workspaces save GitLab tokens, and this is what they are encrypted with (openssl rand -hex 32).',
    ),
  };
}

/** All of it or none: half a bucket is a mistake, and images quietly going
 * to the database instead is not how anyone should find out. */
function imageBucket(env: Env): S3Config | null {
  const names = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;
  if (!names.some((name) => env[name]?.trim())) return null;
  const [endpoint, bucket, accessKeyId, secretAccessKey] = names.map((name) =>
    required(env, name, `images go to a bucket only when ${names.join(', ')} are all set.`),
  );
  return {
    endpoint: url('S3_ENDPOINT', endpoint),
    bucket,
    accessKeyId,
    secretAccessKey,
    // Only AWS and a few others look at it.
    region: env.S3_REGION?.trim() || 'us-east-1',
  };
}

/** What a token without the groups claim means; see ProviderConfig. */
function parseGroupsClaimAbsent(raw: string | undefined): 'no-groups' | 'unknown' {
  const value = (raw ?? 'no-groups').trim().toLowerCase();
  if (value !== 'no-groups' && value !== 'unknown')
    throw new ConfigError(
      `OIDC_GROUPS_CLAIM_ABSENT must be "no-groups" or "unknown", not "${raw}".`,
    );
  return value;
}

/**
 * Settings of the encrypted workspace this store used to keep. Documents
 * are no longer encrypted in the browser, so there is no key to escrow, no
 * mode to choose, and no approval to automate: a workspace's members and
 * mapped groups decide access.
 */
const RETIRED_SETTINGS = [
  'CRYPTO_MODE',
  'RECOVERY_PUBLIC_KEY',
  'RECOVERY_PUBLIC_KEY_FILE',
  'AUTO_ACCESS',
  'JOIN_EVIDENCE_RETENTION',
];

/** What the store prints at startup, so an operator can see what it is. */
export function describeConfig(config: StoreConfig): string[] {
  return [
    `Listening on port ${config.port}, public address ${config.publicUrl}`,
    config.databaseUrl
      ? 'Storage: PostgreSQL'
      : 'Storage: in memory (nothing is kept when this process stops)',
    config.imageBucket
      ? `Images: bucket "${config.imageBucket.bucket}" at ${config.imageBucket.endpoint}`
      : 'Images: with the documents',
    config.gitlab
      ? `GitLab: ${config.gitlab.url}, with a token each workspace's owners set`
      : 'GitLab: not connected',
    config.providers.length
      ? `Sign-in: ${config.providers
          .map(
            (p) =>
              `${p.id}${p.issuer ? ` at ${p.issuer}` : ''}${p.internalUrl ? ` (reached here as ${p.internalUrl})` : ''}`,
          )
          .join(', ')}`
      : 'Sign-in: NONE - this store is open to anyone who can reach it',
    config.allowedOrigins.length
      ? `Editor origins: ${config.allowedOrigins.join(', ')}`
      : 'Editor origins: same origin only',
    `After signing in, people are sent to ${config.afterLoginUrl}`,
    config.admins.length || config.adminGroups.length
      ? `Administrators: ${[
          config.admins.length ? `${config.admins.length} listed` : '',
          config.adminGroups.length ? `members of ${config.adminGroups.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(', and ')}`
      : 'Administrators: none configured - holds and purges are refused to everyone',
    `Workspaces: ${
      config.workspaceCreation === 'anyone'
        ? 'anyone signed in can create one'
        : 'only administrators can create one'
    }`,
    describeRetention(config.retention),
    'Documents: stored as the editor sends them. This server and its administrators can read them.',
    config.relayTokenSecret
      ? 'Relay: sessions require a token from this store (set the same RELAY_TOKEN_SECRET on the relay)'
      : 'Relay: OPEN - anyone who can reach it and knows a room name can join a session',
    ...(config.providers.some((provider) => provider.kind === 'oidc')
      ? [
          `Groups: read from the "${config.providers.find((provider) => provider.kind === 'oidc')?.groupsClaim ?? 'groups'}" claim at sign-in, for workspace roles and ADMIN_GROUPS (${config.providers.find((provider) => provider.kind === 'oidc')?.groupsClaimAbsent === 'unknown' ? 'a token without it tells nothing' : 'a token without it means no groups'})`,
        ]
      : []),
    ...(config.retiredSettings.length
      ? [
          `No longer used, and safe to remove: ${config.retiredSettings.join(', ')}. Documents are not encrypted in the browser any more; see docs/trusted-store.md.`,
        ]
      : []),
  ];
}
