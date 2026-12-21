// Shoots the plan's web passes with Playwright.
// Usage: node shoot-web.mjs --plan <plan.json> --site <dir> --out <dir> [--concurrency 4] [--timeout-ms 60000]
// Serves <dir> with serve.mjs (single-page fallback), writes <out>/web/<passId>/<slug>.png and
// <out>/results-web.json. Exits 0 when at least one screenshot was taken, 1 when none was.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));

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
        await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 30000) }).catch(() => {});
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

  const shots = [];
  const server = await startServer(path.resolve(values.site));
  let browser;
  try {
    browser = await chromium.launch();
    for (const pass of passes) {
      await mkdir(path.join(outDir, 'web', pass.id), { recursive: true });
      const context = await browser.newContext({
        viewport: { width: pass.width, height: pass.height },
        deviceScaleFactor: pass.scale,
        hasTouch: pass.touch,
        isMobile: false,
      });
      const results = new Array(plan.screens.length);
      let next = 0;
      const worker = async () => {
        while (next < plan.screens.length) {
          const screen = plan.screens[next++];
          const relative = `web/${pass.id}/${screen.slug}.png`;
          try {
            await shootScreen(context, `${server.origin}${screen.route}`, path.join(outDir, relative), timeoutMs);
            results[plan.screens.indexOf(screen)] = { passId: pass.id, screenIndex: screen.index, file: relative };
          } catch (error) {
            results[plan.screens.indexOf(screen)] = { passId: pass.id, screenIndex: screen.index, missing: shortReason(error) };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, plan.screens.length) }, worker));
      shots.push(...results);
      await Promise.race([context.close().catch(() => {}), sleep(5000)]);
    }
  } finally {
    if (browser) await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
    server.stop();
  }

  await writeFile(path.join(outDir, 'results-web.json'), `${JSON.stringify({ platform: 'web', shots }, null, 2)}\n`);
  const taken = shots.filter((shot) => shot.file).length;
  console.log(`web: ${taken} of ${shots.length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`shoot-web: ${shortReason(error)}`);
    process.exit(1);
  },
);
