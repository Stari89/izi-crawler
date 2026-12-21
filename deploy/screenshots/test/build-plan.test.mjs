import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'build-plan.mjs');
const devicesFile = path.join(here, '..', 'devices.json');
const dir = mkdtempSync(path.join(tmpdir(), 'plan-test-'));
const screensFile = path.join(dir, 'screens.json');
writeFileSync(
  screensFile,
  JSON.stringify([
    { title: 'Welcome', group: 'Entry', route: '/' },
    { title: 'Who are you? (signed in)', group: 'Join', route: '/crawl/c1/who?signedIn=1', variant: 'signed in' },
  ]),
);

let counter = 0;
function plan(extra = [], { devices = devicesFile, screens = screensFile } = {}) {
  const out = path.join(dir, `plan-${counter++}.json`);
  const args = ['--screens', screens, '--devices', devices, '--out', out, '--ref', 'main', '--sha', 'abc123',
    '--run-id', '7', '--run-url', 'https://example.invalid/run/7', '--platforms', 'web', ...extra];
  return { out, result: spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' }) };
}

test('writes the plan for all screens', () => {
  const { out, result } = plan();
  assert.equal(result.status, 0, result.stderr);
  const p = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(p.meta.ref, 'main');
  assert.equal(p.meta.sha, 'abc123');
  assert.deepEqual(p.meta.platforms, ['web']);
  assert.ok(!Number.isNaN(Date.parse(p.meta.startedAt)));
  assert.ok(p.meta.startedAt.endsWith('Z'));
  assert.equal(p.screens.length, 2);
  assert.equal(p.screens[0].slug, '00-welcome');
  assert.equal(p.screens[1].slug, '01-who-are-you-signed-in');
  assert.equal(p.passes.length, 7);
});

test('--platforms ios plans the 16 iOS passes', () => {
  const { out, result } = plan(['--platforms', 'ios']);
  assert.equal(result.status, 0, result.stderr);
  const p = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(p.passes.length, 16);
  assert.ok(p.passes.every((pass) => pass.platform === 'ios'));
});

test('--only keeps matching screens and their index', () => {
  const { out, result } = plan(['--only', 'WHO']);
  assert.equal(result.status, 0, result.stderr);
  const p = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(p.screens.length, 1);
  assert.equal(p.screens[0].index, 1);
  assert.equal(p.meta.only, 'WHO');
});

test('--only with no match exits 1 and writes nothing', () => {
  const { out, result } = plan(['--only', 'zzz']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no screen matches 'zzz'/);
  assert.ok(!existsSync(out));
});

test('an invalid devices file exits 1 and prints every error', () => {
  const bad = path.join(dir, 'bad-devices.json');
  writeFileSync(bad, JSON.stringify([{ id: 'a' }, { id: 'a' }]));
  const { out, result } = plan([], { devices: bad });
  assert.equal(result.status, 1);
  assert.ok(result.stderr.trim().split('\n').length >= 2, result.stderr);
  assert.ok(!existsSync(out));
});

test('an empty screens file exits 1', () => {
  const empty = path.join(dir, 'empty.json');
  writeFileSync(empty, '[]');
  const { result } = plan([], { screens: empty });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /non-empty array/);
});

test('a screen without a string title, group or route exits 1 with a plain message and writes nothing', () => {
  const cases = [
    [{ group: 'G', route: '/' }, 'title'],
    [{ title: 'T', group: 7, route: '/' }, 'group'],
    [{ title: 'T', group: 'G' }, 'route'],
    [{ title: 'T', group: 'G', route: 'relative' }, 'route'],
    [null, 'title'],
  ];
  for (const [bad, field] of cases) {
    const file = path.join(dir, `bad-screen-${field}-${counter}.json`);
    writeFileSync(file, JSON.stringify([{ title: 'Welcome', group: 'Entry', route: '/' }, bad]));
    const { out, result } = plan([], { screens: file });
    assert.equal(result.status, 1, JSON.stringify(bad));
    assert.equal(result.stderr.trim(), `error: screen 1 in the dev list has no ${field}`);
    assert.ok(!existsSync(out));
  }
});
