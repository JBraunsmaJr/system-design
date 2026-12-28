/**
 * Starts a signaling relay and an instrumented Vite dev server for a browser
 * verification script, and stops them again.
 *
 * Mirrors the setup in verify-session-link.ts. Kept in lib/ so the test runner
 * (which picks up scripts/verify-*.ts) does not treat it as a suite.
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { connect } from 'net';
import { freePort } from './freePort';

function tryConnect(host: string, port: number): Promise<boolean> {
  return new Promise<boolean>((res) => {
    const socket = connect({ host, port });
    socket.setTimeout(1000);
    const done = (ok: boolean) => {
      socket.destroy();
      res(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/** Resolves once either loopback family accepts on `port` - see
 * verify-session-link.ts for why both are probed. */
export async function waitForPort(
  port: number,
  timeoutMs = 60000,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const results = await Promise.all([tryConnect('127.0.0.1', port), tryConnect('::1', port)]);
    if (results.some(Boolean) || signal?.aborted) return;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for port ${port}`);
    await new Promise((res) => setTimeout(res, 250));
  }
}

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const START_ATTEMPTS = 3;
/** How much of a server's output is kept, to show if it fails to start. */
const KEPT_OUTPUT = 4000;

export interface DevServers {
  appUrl: string;
  relayUrl: string;
  stop(): void;
}

/**
 * Starts both servers on free ports. A server that exits while starting is
 * tried again on new ports, in case something took the port first; if it
 * keeps exiting, the error says what it printed.
 */
export async function startDevServers(options: { verbose?: boolean } = {}): Promise<DevServers> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(options.verbose ?? false);
    } catch (err) {
      if (attempt === START_ATTEMPTS || !(err instanceof ServerExited)) throw err;
      console.warn(`${err.message}\nTrying again on other ports.`);
    }
  }
}

class ServerExited extends Error {}

async function startOnce(verbose: boolean): Promise<DevServers> {
  const vitePort = await freePort();
  const signalingPort = await freePort();
  const children: ChildProcess[] = [];
  let stopped = false;

  /** Starts a server; resolves once it is listening on `port`. */
  const start = async (name: string, port: number, args: string[], env: NodeJS.ProcessEnv) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ...env },
      // Each child leads its own process group so stop() can take down
      // everything it started as well.
      detached: process.platform !== 'win32',
    });
    children.push(child);
    // Always read, even when not shown: a server blocks once nobody empties
    // the pipe it writes to.
    let output = '';
    const keep = (data: Buffer) => {
      output = (output + String(data)).slice(-KEPT_OUTPUT);
      if (verbose) process.stdout.write(`[${name}] ${data}`);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);

    const giveUp = new AbortController();
    const exited = new Promise<never>((_, reject) => {
      child.once('error', reject);
      // 'close', not 'exit': by then everything it printed has been read.
      child.once('close', (code) =>
        reject(new ServerExited(`${name} exited (${code}) before it was ready:\n${output.trim()}`)),
      );
    });
    try {
      await Promise.race([waitForPort(port, 60000, giveUp.signal), exited]);
    } catch (err) {
      if (err instanceof ServerExited) throw err;
      throw new Error(`${name} did not start: ${(err as Error).message}\n${output.trim()}`, {
        cause: err,
      });
    } finally {
      giveUp.abort();
      // Exiting later, as when stopped, is no longer a failure to start.
      exited.catch(() => {});
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    process.off('exit', stop);
    for (const signal of STOP_SIGNALS) process.off(signal, stopOnSignal);
    for (const child of children) {
      if (child.pid === undefined || child.exitCode !== null) continue;
      if (process.platform === 'win32') {
        try {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          child.kill();
        }
      } else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          child.kill();
        }
      }
    }
  };
  const stopOnSignal = (signal: NodeJS.Signals) => {
    stop();
    process.kill(process.pid, signal);
  };
  // However the suite ends - a browser that will not launch, an uncaught
  // error, Ctrl+C - its servers go with it. Outside Windows they are in their
  // own process groups, so nothing else would stop them.
  process.once('exit', stop);
  for (const signal of STOP_SIGNALS) process.once(signal, stopOnSignal);

  try {
    await Promise.all([
      start('relay', signalingPort, ['node_modules/y-webrtc/bin/server.js'], {
        PORT: String(signalingPort),
      }),
      start(
        'vite',
        vitePort,
        [
          'node_modules/vite/bin/vite.js',
          '--port',
          String(vitePort),
          '--strictPort',
          // Vite allows one dev server per project unless told otherwise.
          // Suites run side by side, each with its own, and someone may have
          // `npm run dev` open as well.
          '--bypass-lock',
        ],
        // Defines window.__PERF__, which these scripts use to load fixtures
        // and navigate - never rely on a local .env for it.
        { VITE_PERF_INSTRUMENTATION: '1' },
      ),
    ]);
  } catch (err) {
    stop();
    throw err;
  }
  return {
    appUrl: `http://localhost:${vitePort}`,
    relayUrl: `ws://localhost:${signalingPort}`,
    stop,
  };
}
