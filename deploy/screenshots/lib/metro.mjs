// Metro for the native lanes: serves the branch's app to Expo Go.
import { readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { sleep } from './lane.mjs';
import { start } from './proc.mjs';

const READY_MS = 120000;
const POLL_MS = 1000;

// Starts Metro in <project>/apps/mobile. `hostname` is the address the device reaches it at. The environment
// is fixed literals, never taken from the branch or the caller's environment: rotation unlocked, example data,
// and a manifest whose bundle address is `hostname`.
export function startMetro({ npx, port, project, hostname, logFile }) {
  const env = {
    ...process.env,
    CI: '1',
    EXPO_OFFLINE: '1',
    IZI_SCREENSHOTS: '1',
    EXPO_PUBLIC_FIXTURES: '1',
    REACT_NATIVE_PACKAGER_HOSTNAME: hostname,
  };
  const args = ['expo', 'start', '--go', '--port', String(port), '--offline'];
  return start(npx, args, { env, cwd: path.join(project, 'apps', 'mobile'), logFile });
}

// Whether something accepts connections on this port of the loopback, IPv4 or IPv6. Asked by connecting: on
// macOS a second server can bind a port that is taken on one address only. No answer counts as taken.
export async function portInUse(port) {
  const accepts = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ host, port });
      const done = (taken) => {
        socket.destroy();
        resolve(taken);
      };
      socket.setTimeout(POLL_MS, () => done(true));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  const taken = await Promise.all(['127.0.0.1', '::1'].map(accepts));
  return taken.includes(true);
}

// null when Metro answers while its process runs, else why not. An answer after it exited is another server's.
export async function metroReady(port, metro) {
  let exited = false;
  metro.exited.then(() => {
    exited = true;
  });
  const deadline = Date.now() + READY_MS;
  while (!exited && Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(POLL_MS) });
      if ((await response.text()).includes('running') && !exited) return null;
    } catch {
      // not listening yet
    }
    if (!exited) await sleep(POLL_MS);
  }
  return exited ? 'it exited' : `it did not answer in ${Math.round(READY_MS / 1000)} s`;
}

// The last lines of a log file, for the run's own log.
export function tail(file, lines) {
  try {
    return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
  } catch {
    return '(no log)';
  }
}
