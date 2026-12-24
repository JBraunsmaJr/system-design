/**
 * Builds and runs the whole stack locally: nginx, the editor, the docs, the
 * store, the relay, PostgreSQL, SeaweedFS and Keycloak.
 *
 *   npm run stack            build what changed, start, and hot-reload src/
 *   npm run stack -- help    everything else it does
 *
 * Runs on Node alone, so it works in a fresh clone before `npm install`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const HELP = `Usage: npm run stack -- [command] [options]

Commands
  up               Build what changed and start everything (default). Run it
                   again after changing the store, the relay or a dependency.
  stop             Stop the containers. Data is kept.
  logs [service]   Follow the logs.
  ps               Show what is running.
  reset            Remove the containers and DELETE the local database
                   and images.
  help             Show this.

Options for up
  --prod           Serve the production build from the real editor image
                   instead of the dev servers. No hot reload.
  --poll           Watch files by polling. Try it if edits do not appear, which
                   happens when the source is on a Windows or network drive.

Services: editor (nginx), frontend, docs, store, relay, postgres, bucket,
keycloak`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Docker if it is here, Podman otherwise. Either needs Compose. */
function findEngine(): string {
  const works = (engine: string, ...args: string[]) =>
    spawnSync(engine, args, { stdio: 'ignore' }).status === 0;

  const engine = ['docker', 'podman'].find((name) => works(name, '--version'));
  if (!engine) fail('Docker is not installed: https://docs.docker.com/get-docker/');
  if (!works(engine, 'compose', 'version')) {
    fail(
      `${engine} is installed, but Compose is not: https://docs.docker.com/compose/install/` +
        (engine === 'podman' ? '\nPodman uses the same docker-compose program.' : ''),
    );
  }
  if (!works(engine, 'info')) {
    fail(`Cannot reach ${engine}. Is it running, and are you allowed to use it?`);
  }
  return engine;
}

const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('-'));
const [command = 'up', ...rest] = args.filter((arg) => !arg.startsWith('-'));

if (command === 'help' || flags.includes('--help') || flags.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}
if (!['up', 'stop', 'logs', 'ps', 'reset'].includes(command)) {
  fail(`Unknown command: ${command}\n\n${HELP}`);
}
const unknown = flags.find((flag) => command !== 'up' || !['--prod', '--poll'].includes(flag));
if (unknown) fail(`Unknown option for ${command}: ${unknown}\n\n${HELP}`);
if (rest.length > 0 && command !== 'logs') fail(`Unexpected: ${rest.join(' ')}\n\n${HELP}`);

const engine = findEngine();
const prod = flags.includes('--prod');

const BASE = ['docker/store/compose.yaml'];
const DEV = [...BASE, 'docker/store/compose.dev.yaml'];

function compose(files: string[], ...composeArgs: string[]): number {
  const result = spawnSync(
    engine,
    // Its own project name, so its database is not the one that running
    // compose.yaml by hand uses.
    ['compose', '-p', 'system-design-dev', ...files.flatMap((f) => ['-f', f]), ...composeArgs],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, DEV_POLL: flags.includes('--poll') ? '1' : '0' },
    },
  );
  return result.status ?? 1;
}

function up(): number {
  // Mount points inside the read-only source mount. They have to exist, and
  // made here they belong to you rather than to root.
  for (const dir of ['node_modules', 'docs-site/node_modules', 'docs-site/docs/.vitepress/cache']) {
    mkdirSync(join(ROOT, dir), { recursive: true });
  }

  // The dev servers start afresh each time, and their volumes go with them.
  // Otherwise node_modules from before a dependency change would be reused,
  // or left behind on disk.
  compose(DEV, 'rm', '--stop', '--force', '--volumes', 'frontend', 'docs');

  const status = compose(
    prod ? BASE : DEV,
    'up',
    '--build',
    '--detach',
    '--wait',
    // Switching to or from --prod leaves no containers behind.
    '--remove-orphans',
  );
  if (status !== 0) {
    console.error(
      '\nThe stack did not start. For the reason: npm run stack -- logs' +
        '\nIt needs ports 4444, 5432, 8080, 8081 and 8088 to be free.',
    );
    return status;
  }

  console.log(`
  Editor     http://localhost:8088        ${prod ? 'production build' : 'hot-reloads src/'}
  Docs       http://localhost:8088/docs/
  Store      http://localhost:8080
  Relay      ws://localhost:4444
  Keycloak   http://localhost:8081        admin / change-me
  Postgres   localhost:5432               store / change-me

  Sign in as demo / demo (administrator), otter / otter or badger / badger.

  npm run stack -- logs     follow the logs
  npm run stack -- stop     stop it, keeping the data
`);
  return 0;
}

switch (command) {
  case 'up':
    process.exitCode = up();
    break;
  case 'logs':
    process.exitCode = compose(DEV, 'logs', '--follow', '--tail', '100', ...rest);
    break;
  case 'reset':
    process.exitCode = compose(DEV, 'down', '--volumes', '--remove-orphans');
    break;
  default:
    process.exitCode = compose(DEV, command);
}
