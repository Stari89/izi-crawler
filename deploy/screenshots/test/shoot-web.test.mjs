import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function run(screens) {
  const dir = mkdtempSync(path.join(tmpdir(), 'shoot-web-'));
  const plan = path.join(dir, 'plan.json');
  writeFileSync(plan, JSON.stringify({ meta: {}, screens, passes }));
  const out = path.join(dir, 'out');
  const result = spawnSync(
    process.execPath,
    [script, '--plan', plan, '--site', site, '--out', out, '--timeout-ms', '5000'],
    { encoding: 'utf8', timeout: 120000 },
  );
  return { dir, out, result, results: existsSync(path.join(out, 'results-web.json')) ? JSON.parse(readFileSync(path.join(out, 'results-web.json'), 'utf8')) : null };
}

function pngSize(file) {
  const buf = readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('shoots every screen of every pass and records the hung one', { skip }, () => {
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
