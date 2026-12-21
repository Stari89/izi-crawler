import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'shoot-web.mjs');
const site = path.join(here, 'fixtures', 'site');

// Skip, with a message, when Playwright cannot launch Chromium here.
async function canLaunch() {
  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    await browser.close();
    return null;
  } catch (error) {
    return `Playwright cannot launch Chromium here: ${String(error.message).split('\n')[0]}`;
  }
}
const skip = (await canLaunch()) ?? false;

const passes = [
  { id: 'web-360x640', deviceId: 'web-360x640', name: '360 × 640', platform: 'web', kind: 'window', orientation: null, width: 360, height: 640, scale: 3, touch: true },
  { id: 'web-1366x768', deviceId: 'web-1366x768', name: '1366 × 768', platform: 'web', kind: 'window', orientation: null, width: 1366, height: 768, scale: 1, touch: false },
];
const screen = (index, route, slug) => ({ index, title: slug, group: 'Test', route, slug });

function prepare(screens, planPasses = passes) {
  const dir = mkdtempSync(path.join(tmpdir(), 'shoot-web-'));
  const plan = path.join(dir, 'plan.json');
  writeFileSync(plan, JSON.stringify({ meta: {}, screens, passes: planPasses }));
  return { dir, plan, out: path.join(dir, 'out') };
}

function readResults(out) {
  const file = path.join(out, 'results-web.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function run(screens, { timeoutMs = 5000, planPasses } = {}) {
  const { dir, plan, out } = prepare(screens, planPasses);
  const started = Date.now();
  const result = spawnSync(
    process.execPath,
    [script, '--plan', plan, '--site', site, '--out', out, '--timeout-ms', String(timeoutMs)],
    { encoding: 'utf8', timeout: 120000 },
  );
  return { dir, out, result, seconds: (Date.now() - started) / 1000, results: readResults(out) };
}

// The colour the fixture paints for a path and query (the same hash as fixtures/site/index.html).
function routeColour(where) {
  let hash = 0;
  for (const char of where) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return [hash & 255, (hash >>> 8) & 255, (hash >>> 16) & 255];
}

// One pixel near the bottom right, away from the text in the top left.
async function pixel(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = ((info.height - 4) * info.width + (info.width - 4)) * info.channels;
  return [data[at], data[at + 1], data[at + 2]];
}

function assertColour(actual, expected, what) {
  const close = actual.every((value, i) => Math.abs(value - expected[i]) <= 2);
  assert.ok(close, `${what}: pixel ${actual}, wanted ${expected}`);
}

function pngSize(file) {
  const buf = readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('shoots every screen of every pass and records the hung one', { skip }, async () => {
  const { dir, out, result, results } = run([
    screen(0, '/', '00-home'),
    screen(1, '/a?x=1', '01-a'),
    screen(2, '/hang', '02-hang'),
  ]);
  try {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(results.platform, 'web');
    assert.equal(results.shots.length, 6);
    const ok = results.shots.filter((s) => s.file);
    const bad = results.shots.filter((s) => s.missing);
    assert.equal(ok.length, 4);
    assert.equal(bad.length, 2);
    for (const s of bad) {
      assert.equal(s.screenIndex, 2);
      assert.equal(s.file, undefined);
      assert.ok(s.missing.length > 0);
    }
    for (const s of ok) assert.ok(existsSync(path.join(out, s.file)), s.file);
    assert.deepEqual(pngSize(path.join(out, 'web/web-360x640/00-home.png')), { width: 1080, height: 1920 });
    assert.deepEqual(pngSize(path.join(out, 'web/web-360x640/01-a.png')), { width: 1080, height: 1920 });
    assert.deepEqual(pngSize(path.join(out, 'web/web-1366x768/00-home.png')), { width: 1366, height: 768 });
    assert.deepEqual(pngSize(path.join(out, 'web/web-1366x768/01-a.png')), { width: 1366, height: 768 });
    // Each shot shows its own route: the fixture paints every path and query its own colour.
    assert.notDeepEqual(routeColour('/'), routeColour('/a?x=1'));
    assertColour(await pixel(path.join(out, 'web/web-360x640/00-home.png')), routeColour('/'), '00-home');
    assertColour(await pixel(path.join(out, 'web/web-1366x768/01-a.png')), routeColour('/a?x=1'), '01-a');
    // The progress log: the plan, each pass as it starts and ends, each missing screen with its reason.
    const lines = result.stderr
      .trim()
      .split('\n')
      .map((line) => {
        assert.match(line, /^\[\d\d:\d\d:\d\d \+\d\d+:\d\d\] web: /, 'a line without the log format');
        return line.replace(/^\[[^\]]+\] web: /, '');
      });
    assert.equal(lines[0], 'plan: 2 passes of 3 screens (6 shots)');
    for (const [n, id] of ['web-360x640', 'web-1366x768'].entries()) {
      const mine = lines.filter((line) => line.startsWith(`${id}: `));
      assert.equal(mine[0], `${id}: started`);
      assert.match(mine[1], new RegExp(`^${id}: /hang missing: \\S`));
      assert.match(mine[2], new RegExp(`^${id}: done, 2 of 3 in \\d+:\\d\\d \\(${n + 1} of 2 passes, ${2 * (n + 1)} of 6 shots\\)$`));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exits 1 and still writes the results when nothing was shot', { skip }, () => {
  const { dir, result, results } = run([screen(0, '/hang', '00-hang')]);
  try {
    assert.equal(result.status, 1);
    assert.ok(results, 'results-web.json was not written');
    assert.equal(results.shots.length, 2);
    assert.ok(results.shots.every((s) => s.missing && !s.file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page that never lets the network go quiet is still shot, about 5 s later than a quiet one', { skip }, () => {
  const one = [passes[1]];
  // A long per-screen limit, so only the network-idle cap can keep the busy page from waiting long.
  const quiet = run([screen(0, '/', '00-quiet')], { timeoutMs: 60000, planPasses: one });
  const busy = run([screen(0, '/busy', '00-busy')], { timeoutMs: 60000, planPasses: one });
  try {
    assert.equal(busy.result.status, 0, busy.result.stderr);
    assert.ok(busy.results.shots[0].file, JSON.stringify(busy.results.shots[0]));
    const extra = busy.seconds - quiet.seconds;
    assert.ok(extra < 8, `the busy page took ${extra.toFixed(1)} s more than the quiet one`);
  } finally {
    rmSync(quiet.dir, { recursive: true, force: true });
    rmSync(busy.dir, { recursive: true, force: true });
  }
});

test('results-web.json is complete after the first pass, before the second ends', { skip }, async () => {
  const { dir, plan, out } = prepare([screen(0, '/', '00-home'), screen(1, '/hang', '01-hang')]);
  const child = spawn(process.execPath, [script, '--plan', plan, '--site', site, '--out', out, '--timeout-ms', '5000'], {
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  try {
    const first = await waitFor(() => {
      const results = readResults(out);
      return results?.shots.length > 0 ? results : null;
    }, 60000);
    assert.deepEqual(
      first.shots.map((s) => [s.passId, s.screenIndex, Boolean(s.file)]),
      [['web-360x640', 0, true], ['web-360x640', 1, false]],
    );
    // Windows cannot deliver SIGTERM to a Node process (it is a hard kill there); the image runs this part.
    if (process.platform === 'win32') {
      child.kill();
      await exited;
      return;
    }
    const startedStop = Date.now();
    child.kill('SIGTERM');
    const { code } = await exited;
    assert.equal(code, 143);
    assert.ok(Date.now() - startedStop < 10000, 'took more than 10 s to stop');
    const kept = readResults(out);
    assert.equal(kept.platform, 'web');
    const firstPass = kept.shots.filter((s) => s.passId === 'web-360x640');
    assert.deepEqual(firstPass, first.shots);
    assert.ok(existsSync(path.join(out, 'web/web-360x640/00-home.png')));
    assert.ok(!existsSync(path.join(out, 'results-web.json.tmp')));
  } finally {
    child.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

async function waitFor(check, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`gave up after ${ms / 1000} s`);
}
