// Shoots the plan's web passes with Playwright.
// Usage: node shoot-web.mjs --plan <plan.json> --site <dir> --out <dir> [--concurrency 4] [--timeout-ms 60000]
// Serves <dir> with serve.mjs (single-page fallback), writes <out>/web/<passId>/<slug>.png and
// <out>/results-web.json. Exits 0 when at least one screenshot was taken, 1 when none was. Progress goes to
// stderr as `[HH:MM:SS +mm:ss] web: <text>`; the last line on stdout is `web: <n> of <m> screenshots taken`.
// results-web.json is rewritten after every pass (complete so far, replaced in one rename), so a run that is
// stopped still leaves what it shot. On SIGTERM or SIGINT it writes what exists, including the current
// pass's finished screens, stops the server and the browser, and exits 143 or 130.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createLog, createResults, minutes, onStop, shortReason, shotFile, sleep, withTimeout } from './lib/lane.mjs';
import { safeRoute } from './lib/routes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// The longest wait for the network to go quiet: an app that polls never does, and must still be shot.
const NETWORK_IDLE_MS = 5000;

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

/* global document -- only inside the page.evaluate callbacks below, which run in the browser */
// Every shot gets a browser context of its own: the app keeps its database in the origin's storage
// and only one page can hold it, so pages that shared a context would show "could not open its data".
async function shootScreen(browser, contextOptions, url, file, timeoutMs) {
  const context = await browser.newContext(contextOptions);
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
    await Promise.race([context.close().catch(() => {}), sleep(5000)]);
  }
}

async function main() {
  const log = createLog('web');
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

  const results = createResults('web', outDir);
  const totalShots = passes.length * plan.screens.length;
  let passesDone = 0;
  log(`plan: ${passes.length} passes of ${plan.screens.length} screens (${totalShots} shots)`);
  // How a screen is named in the log: its route when the route is safe, else its slug (main's own).
  const screenName = (screen) => (safeRoute(screen.route) ? screen.route : screen.slug);
  let server;
  let browser;
  stopper = onStop({
    name: 'shoot-web',
    results,
    stop: async () => {
      server?.stop();
      if (browser) await browser.close().catch(() => {});
    },
  });

  server = await startServer(path.resolve(values.site));
  try {
    // The signals are this script's to handle (see onStop), not Playwright's.
    browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    for (const pass of passes) {
      await mkdir(path.join(outDir, 'web', pass.id), { recursive: true });
      const contextOptions = {
        viewport: { width: pass.width, height: pass.height },
        deviceScaleFactor: pass.scale,
        hasTouch: pass.touch,
        isMobile: false,
      };
      const began = Date.now();
      log(`${pass.id}: started`);
      const passResults = results.begin(pass.id);
      let taken = 0;
      let next = 0;
      const worker = async () => {
        while (next < plan.screens.length) {
          const screen = plan.screens[next++];
          const relative = shotFile('web', pass.id, screen.slug);
          try {
            await shootScreen(browser, contextOptions, `${server.origin}${screen.route}`, path.join(outDir, relative), timeoutMs);
            passResults.record({ screenIndex: screen.index, file: relative });
            taken += 1;
          } catch (error) {
            const reason = shortReason(error);
            passResults.record({ screenIndex: screen.index, missing: reason });
            if (!stopper.stopping) log(`${pass.id}: ${screenName(screen)} missing: ${reason}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, plan.screens.length) }, worker));
      if (stopper.stopping) break;
      passResults.finish();
      passesDone += 1;
      log(
        `${pass.id}: done, ${taken} of ${plan.screens.length} in ${minutes(Date.now() - began)} ` +
          `(${passesDone} of ${passes.length} passes, ${results.taken()} of ${totalShots} shots)`,
      );
    }
  } finally {
    if (!stopper.stopping) {
      if (browser) await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
      server.stop();
    }
  }
  if (stopper.stopping) return null; // onStop exits

  results.write();
  const taken = results.taken();
  console.log(`web: ${taken} of ${results.soFar().length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

// Set once the out folder exists; until then a signal ends the process the default way.
let stopper = { stopping: false };

// Once a signal came, onStop decides the exit: what breaks while the browser closes does not.
main().then(
  (code) => stopper.stopping || process.exit(code),
  (error) => {
    if (stopper.stopping) return;
    console.error(`shoot-web: ${shortReason(error)}`);
    process.exit(1);
  },
);
