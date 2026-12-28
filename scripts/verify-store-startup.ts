/**
 * The store as a process (WS8-R9).
 *
 * Starts the real entry point the container runs, and checks it comes up,
 * serves, and shuts down cleanly - and that a misconfigured one refuses to
 * start with a sentence an operator can act on rather than a stack trace.
 */
import { spawn, type ChildProcess } from 'child_process';
import { resolve } from 'path';
import { freePort } from './lib/freePort';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ✓ ${message}`);
  else {
    failures++;
    console.error(`  FAIL: ${message}`);
  }
}

const root = resolve('.');
const PORT = await freePort();
const SETTINGS_PORT = await freePort();
/** For the starts that are refused, so nothing ever listens on it. */
const REFUSED_PORT = await freePort();

function start(env: Record<string, string>): {
  child: ChildProcess;
  output: () => string;
  exit: Promise<number>;
} {
  const child = spawn(process.execPath, ['--experimental-strip-types', 'store/src/main.ts'], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout?.on('data', (chunk) => (output += String(chunk)));
  child.stderr?.on('data', (chunk) => (output += String(chunk)));
  const exit = new Promise<number>((resolveExit) =>
    child.on('exit', (code) => resolveExit(code ?? -1)),
  );
  return { child, output: () => output, exit };
}

async function waitForHealth(port: number, timeoutMs = 20000): Promise<Response | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/health`);
      if (response.ok) return response;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

console.log('=== It starts, serves, and stops ===');
{
  const running = start({
    PORT: String(PORT),
    PUBLIC_URL: `http://localhost:${PORT}`,
    ALLOW_UNAUTHENTICATED: 'true',
    RETENTION_PERIOD: '7y',
    // Left behind by a deployment that ran the encrypted workspace. The
    // key file does not exist: nothing may try to read it.
    CRYPTO_MODE: 'passthrough',
    RECOVERY_PUBLIC_KEY_FILE: '/nowhere/recovery.pub',
    ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
  });
  const health = await waitForHealth(PORT);
  check(health !== null, 'the process comes up and serves /v1/health');
  if (health) {
    const body = (await health.json()) as {
      status: string;
      authentication: string;
    };
    check(body.status === 'ok', 'reporting that it is up');
    check(
      body.authentication === 'none',
      'and that this one has no sign-in, which it was told to allow',
    );
  }
  const workspaceApi = await fetch(`http://127.0.0.1:${PORT}/v2/health`).then(
    (response) => response.json() as Promise<{ mode?: string }>,
    () => ({}) as { mode?: string },
  );
  check(workspaceApi.mode === 'trusted', 'the workspace API is served by the running process');
  const made = await fetch(`http://127.0.0.1:${PORT}/v2/workspaces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Startup check ${Date.now()}` }),
  });
  check(made.status === 201, `and a workspace can be created through it (${made.status})`);
  const printed = running.output();
  check(
    /No longer used, and safe to remove: CRYPTO_MODE, RECOVERY_PUBLIC_KEY_FILE/.test(printed),
    'settings of the encrypted workspace do not stop it starting, and are named as unused',
  );
  check(
    /Deleted documents are kept.*7y/.test(printed),
    `startup prints the retention it will apply (${/(Deleted documents[^\n]*)/.exec(printed)?.[1] ?? 'nothing'})`,
  );
  check(/Sign-in: NONE/.test(printed), 'and says plainly that it has no sign-in');
  check(
    process.env.DATABASE_URL
      ? /Storage: PostgreSQL/.test(printed)
      : /Storage: in memory/.test(printed),
    'and which storage it is using',
  );

  if (process.platform === 'win32' && running.child.send) {
    running.child.send('SIGTERM');
  } else {
    running.child.kill('SIGTERM');
  }
  const code = await running.exit;
  check(code === 0, `SIGTERM shuts it down cleanly (exit ${code})`);
  check(/shutting down/.test(running.output()), 'saying so');
}

console.log('\n=== Settings reach the running process ===');
{
  // The service's own tests construct it with every option directly, so
  // they cannot notice a setting that is read nowhere. RELAY_TOKEN_SECRET
  // was exactly that: documented, tested, and never read from the
  // environment - so a relay requiring tokens sat beside a store that could
  // not issue them, and nobody could join a session.
  const running = start({
    PORT: String(SETTINGS_PORT),
    PUBLIC_URL: `http://localhost:${SETTINGS_PORT}`,
    ALLOW_UNAUTHENTICATED: 'true',
    RELAY_TOKEN_SECRET: 'r'.repeat(64),
  });
  const health = await waitForHealth(SETTINGS_PORT);
  const body = health ? ((await health.json()) as { relayAuthentication?: string }) : {};
  check(
    body.relayAuthentication === 'required',
    `RELAY_TOKEN_SECRET in the environment makes the store issue relay tokens (${body.relayAuthentication})`,
  );
  const token = await fetch(`http://127.0.0.1:${SETTINGS_PORT}/v1/rooms/some-room/token`, {
    method: 'POST',
  });
  check(token.status === 200, `and it does issue one (${token.status})`);
  check(/Relay: sessions require a token/.test(running.output()), 'and says so at startup');
  running.child.kill('SIGTERM');
  await running.exit;
}

console.log('\n=== It refuses to start badly configured ===');
{
  const cases: [string, Record<string, string>, RegExp][] = [
    [
      'with no public address',
      { PORT: String(REFUSED_PORT), ALLOW_UNAUTHENTICATED: 'true' },
      /PUBLIC_URL is required/,
    ],
    [
      'with no sign-in configured',
      { PORT: String(REFUSED_PORT), PUBLIC_URL: `http://localhost:${REFUSED_PORT}` },
      /No sign-in is configured/,
    ],
    [
      'with a cross-origin editor over plain HTTP',
      {
        PORT: String(REFUSED_PORT),
        PUBLIC_URL: 'http://store.example.gov',
        ALLOWED_ORIGINS: 'http://design.example.gov',
        ALLOW_UNAUTHENTICATED: 'true',
      },
      /HTTPS/,
    ],
    [
      'with a relay secret too short to be one',
      {
        PORT: String(REFUSED_PORT),
        PUBLIC_URL: `http://localhost:${REFUSED_PORT}`,
        ALLOW_UNAUTHENTICATED: 'true',
        RELAY_TOKEN_SECRET: 'short',
      },
      /RELAY_TOKEN_SECRET is 5 characters/,
    ],
    [
      'with an unparseable retention period',
      {
        PORT: String(REFUSED_PORT),
        PUBLIC_URL: `http://localhost:${REFUSED_PORT}`,
        ALLOW_UNAUTHENTICATED: 'true',
        RETENTION_PERIOD: 'forever-ish',
      },
      /Unrecognized retention period/,
    ],
  ];
  for (const [description, env, expected] of cases) {
    const attempt = start(env);
    const code = await attempt.exit;
    const printed = attempt.output();
    check(code === 2 && expected.test(printed), `${description}: exits 2 with an explanation`);
    check(!/at Object|\.ts:\d+:\d+/.test(printed), `${description}: and no stack trace`);
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nAll store startup checks passed.');
