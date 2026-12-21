// Shoots the plan's web passes with Playwright.
// Usage: node shoot-web.mjs --plan <plan.json> --site <dir> --out <dir> [--concurrency 4] [--timeout-ms 60000]
// Serves <dir> with serve.mjs (single-page fallback), writes <out>/web/<passId>/<slug>.png and
// <out>/results-web.json. Exits 0 when at least one screenshot was taken, 1 when none was.
// results-web.json is rewritten after every pass (complete so far, replaced in one rename), so a run that is
// stopped still leaves what it shot. On SIGTERM or SIGINT it writes what exists, including the current
// pass's finished screens, stops the server and the browser, and exits 143 or 130.
import { spawn } from 'node:child_process';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
// The longest wait for the network to go quiet: an app that polls never does, and must still be shot.
const NETWORK_IDLE_MS = 5000;

// What a signal handler needs: where to write, what was shot, and what to stop.
const state = { outDir: null, shots: [], current: [], server: null, browser: null, stopping: false };

function resultsSoFar() {
  return [...state.shots, ...state.current.filter(Boolean)];
}

// Written to a temporary name and renamed, so a reader never sees half a file.
function writeResults() {
  const file = path.join(state.outDir, 'results-web.json');
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ platform: 'web', shots: resultsSoFar() }, null, 2)}\n`);
  renameSync(temporary, file);
}

// In the image serve.mjs sits beside this script; in the repo it is the app's e2e server.
function findServe() {
  const candidates = [
    path.join(here, 'serve.mjs'),
    path.resolve(here, '..', '..', 'apps', 'mobile', 'e2e', 'serve.mjs'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`serve.mjs not found (looked in ${candidates.join(', ')})`);
  return found;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer(siteDir) {
  const port = await freePort();
  const child = spawn(process.execPath, [findServe(), siteDir, String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  let exited = false;
  child.once('exit', () => (exited = true));
  const origin = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (exited) throw new Error(`the static server exited: ${stderr.trim()}`);
    try {
      const response = await fetch(`${origin}/`, { signal: AbortSignal.timeout(1000) });
      await response.arrayBuffer();
      return { origin, stop: () => child.kill() };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  child.kill();
  throw new Error('the static server did not answer');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Rejects with `timed out` when the work takes longer than ms.
function withTimeout(work, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

function shortReason(error) {
  const line = String(error?.message ?? error).split('\n')[0].trim();
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

/* global document -- only inside the page.evaluate callbacks below, which run in the browser */
async function shootScreen(context, url, file, timeoutMs) {
  const page = await context.newPage();
  try {
    await withTimeout(
      (async () => {
        await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, NETWORK_IDLE_MS) }).catch(() => {});
        await sleep(1500);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: file });
      })(),
      timeoutMs,
    );
  } finally {
    // A hung page must not hold a slot or the process open: close it, but never wait for it long.
    await Promise.race([page.close({ runBeforeUnload: false }).catch(() => {}), sleep(5000)]);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      plan: { type: 'string' },
      site: { type: 'string' },
      out: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
      'timeout-ms': { type: 'string', default: '60000' },
    },
  });
  for (const name of ['plan', 'site', 'out']) {
    if (!values[name]) throw new Error(`missing --${name}`);
  }
  const concurrency = Math.max(1, Number(values.concurrency) || 4);
  const timeoutMs = Number(values['timeout-ms']) || 60000;
  const plan = JSON.parse(await readFile(values.plan, 'utf8'));
  const outDir = path.resolve(values.out);
  const passes = plan.passes.filter((pass) => pass.platform === 'web');
  await mkdir(outDir, { recursive: true });
  state.outDir = outDir;

  const server = await startServer(path.resolve(values.site));
  state.server = server;
  let browser;
  try {
    // The signals are this script's to handle (see onSignal), not Playwright's.
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    state.browser = browser;
    for (const pass of passes) {
      await mkdir(path.join(outDir, 'web', pass.id), { recursive: true });
      const context = await browser.newContext({
        viewport: { width: pass.width, height: pass.height },
        deviceScaleFactor: pass.scale,
        hasTouch: pass.touch,
        isMobile: false,
      });
      const results = new Array(plan.screens.length);
      state.current = results;
      let next = 0;
      const worker = async () => {
        while (next < plan.screens.length) {
          const position = next++;
          const screen = plan.screens[position];
          const relative = `web/${pass.id}/${screen.slug}.png`;
          try {
            await shootScreen(context, `${server.origin}${screen.route}`, path.join(outDir, relative), timeoutMs);
            results[position] = { passId: pass.id, screenIndex: screen.index, file: relative };
          } catch (error) {
            results[position] = { passId: pass.id, screenIndex: screen.index, missing: shortReason(error) };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, plan.screens.length) }, worker));
      if (state.stopping) break;
      state.shots.push(...results);
      state.current = [];
      writeResults();
      await Promise.race([context.close().catch(() => {}), sleep(5000)]);
    }
  } finally {
    if (!state.stopping) {
      if (browser) await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
      server.stop();
    }
  }
  if (state.stopping) return null; // onSignal exits

  writeResults();
  const taken = state.shots.filter((shot) => shot.file).length;
  console.log(`web: ${taken} of ${state.shots.length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

// Keeps what was shot and stops cleanly: the runner signals a step that runs out of time, and
// run-in-container.sh passes that on with docker stop.
function onSignal(signal) {
  if (state.stopping) return;
  state.stopping = true;
  const code = signal === 'SIGINT' ? 130 : 143;
  if (state.outDir) {
    try {
      writeResults();
      const shots = resultsSoFar();
      console.error(`shoot-web: stopped by ${signal}; kept ${shots.filter((shot) => shot.file).length} screenshots`);
    } catch (error) {
      console.error(`shoot-web: stopped by ${signal}; could not write the results: ${shortReason(error)}`);
    }
  }
  state.server?.stop();
  const closing = state.browser ? state.browser.close().catch(() => {}) : Promise.resolve();
  Promise.race([closing, sleep(5000)]).finally(() => process.exit(code));
}
process.on('SIGTERM', () => onSignal('SIGTERM'));
process.on('SIGINT', () => onSignal('SIGINT'));

// Once a signal came, onSignal decides the exit: what breaks while the browser closes does not.
main().then(
  (code) => state.stopping || process.exit(code),
  (error) => {
    if (state.stopping) return;
    console.error(`shoot-web: ${shortReason(error)}`);
    process.exit(1);
  },
);
