import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'build-page.mjs');
const pageDir = path.join(here, '..', 'page');
const dir = mkdtempSync(path.join(tmpdir(), 'build-page-test-'));

const plan = {
  meta: {
    ref: 'main',
    sha: '0123456789abcdef0123456789abcdef01234567',
    runId: '7',
    runUrl: 'https://example.invalid/run/7',
    startedAt: '2026-12-21T10:00:00.000Z',
    only: null,
    skipPhoneLandscape: false,
    platforms: ['web', 'ios'],
  },
  screens: [
    { index: 0, title: 'Welcome', group: 'Entry', route: '/', slug: '00-welcome' },
    { index: 1, title: 'Sign in', group: 'Entry', route: '/sign-in', slug: '01-sign-in' },
  ],
  passes: [
    { id: 'web-360x640', deviceId: 'web-360x640', name: '360 × 640', platform: 'web', kind: 'window', orientation: null, width: 360, height: 640, scale: 2, touch: true },
    { id: 'web-200x100', deviceId: 'web-200x100', name: '200 × 100', platform: 'web', kind: 'window', orientation: null, width: 200, height: 100, scale: 1, touch: false },
    { id: 'iphone-portrait', deviceId: 'iphone', name: 'iPhone', platform: 'ios', kind: 'phone', orientation: 'portrait', deviceType: 'iPhone 17' },
  ],
};
const planFile = path.join(dir, 'plan.json');
writeFileSync(planFile, JSON.stringify(plan));

async function png(file, width, height) {
  mkdirSync(path.dirname(file), { recursive: true });
  await sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toFile(file);
}

let counter = 0;
function build(input, extra = []) {
  const out = path.join(dir, `out-${counter++}`);
  const result = spawnSync(process.execPath, [script, '--plan', planFile, '--in', input, '--out', out, ...extra], { encoding: 'utf8' });
  return { out, result };
}

const input = path.join(dir, 'in');
await png(path.join(input, 'web', 'web-360x640', '00-welcome.png'), 720, 1280);
await png(path.join(input, 'web', 'web-200x100', '00-welcome.png'), 200, 100);
writeFileSync(
  path.join(input, 'results-web.json'),
  JSON.stringify({
    platform: 'web',
    shots: [
      { passId: 'web-360x640', screenIndex: 0, file: 'web/web-360x640/00-welcome.png' },
      { passId: 'web-200x100', screenIndex: 0, file: 'web/web-200x100/00-welcome.png' },
      { passId: 'web-360x640', screenIndex: 1, missing: 'timed out after 60 s' },
    ],
  }),
);
const built = build(input);
const run = () => JSON.parse(readFileSync(path.join(built.out, 'run.json'), 'utf8'));

test('writes run.json with both shots at the size of the originals', () => {
  assert.equal(built.result.status, 0, built.result.stderr);
  const { shots } = run();
  assert.deepEqual(shots['web-360x640']['0'], {
    file: 'shots/web/web-360x640/00-welcome.png',
    preview: 'previews/web/web-360x640/00-welcome.webp',
    width: 720,
    height: 1280,
  });
  assert.equal(shots['web-200x100']['0'].width, 200);
  assert.equal(shots['web-200x100']['0'].height, 100);
  assert.deepEqual(shots['web-360x640']['1'], { missing: 'timed out after 60 s' });
});

test('keeps the plan in run.json', () => {
  const data = run();
  assert.deepEqual(data.meta, plan.meta);
  assert.deepEqual(data.screens, plan.screens);
  assert.deepEqual(data.passes, plan.passes);
});

test('copies the full-size PNGs', () => {
  const copy = readFileSync(path.join(built.out, 'shots', 'web', 'web-360x640', '00-welcome.png'));
  assert.deepEqual(copy, readFileSync(path.join(input, 'web', 'web-360x640', '00-welcome.png')));
});

test('the previews are WebP, 640 wide, never upscaled', async () => {
  const first = await sharp(path.join(built.out, 'previews', 'web', 'web-360x640', '00-welcome.webp')).metadata();
  assert.equal(first.format, 'webp');
  assert.equal(first.width, 640);
  assert.equal(first.height, 1138);
  const second = await sharp(path.join(built.out, 'previews', 'web', 'web-200x100', '00-welcome.webp')).metadata();
  assert.equal(second.format, 'webp');
  assert.equal(second.width, 200);
});

test('copies the four page files', () => {
  for (const name of ['index.html', 'page.js', 'page-model.js', 'style.css']) {
    assert.deepEqual(readFileSync(path.join(built.out, name)), readFileSync(path.join(pageDir, name)), name);
  }
});

test('a plan platform with no results file is not-shot; one with shots is shot', () => {
  assert.deepEqual(run().platforms, { web: { state: 'shot' }, ios: { state: 'not-shot' } });
});

test('a lane with no results file gets the reason it was given', () => {
  const { out, result } = build(input, ['--reason', 'ios=Mac offline', '--reason', 'android=not in this plan']);
  assert.equal(result.status, 0, result.stderr);
  const { platforms } = JSON.parse(readFileSync(path.join(out, 'run.json'), 'utf8'));
  assert.deepEqual(platforms.ios, { state: 'not-shot', reason: 'Mac offline' });
  assert.deepEqual(platforms.web, { state: 'shot' });
  assert.equal('android' in platforms, false);
});

test('a reason does not replace a lane\'s own results', () => {
  const { out, result } = build(input, ['--reason', 'web=never mind']);
  assert.equal(result.status, 0, result.stderr);
  const { platforms } = JSON.parse(readFileSync(path.join(out, 'run.json'), 'utf8'));
  assert.deepEqual(platforms.web, { state: 'shot' });
});

test('refuses a malformed reason', () => {
  for (const value of ['ios', 'iOS=x', 'ios=', `ios=${'x'.repeat(81)}`]) {
    const { out, result } = build(input, ['--reason', value]);
    assert.equal(result.status, 1, value);
    assert.match(result.stderr, /bad --reason/, value);
    assert.equal(existsSync(out), false, value);
  }
});

test('a results file with no screenshot makes the platform failed', async () => {
  const failed = path.join(dir, 'in-failed');
  await png(path.join(failed, 'web', 'web-200x100', '00-welcome.png'), 200, 100);
  writeFileSync(
    path.join(failed, 'results-web.json'),
    JSON.stringify({ platform: 'web', shots: [{ passId: 'web-200x100', screenIndex: 0, file: 'web/web-200x100/00-welcome.png' }] }),
  );
  writeFileSync(
    path.join(failed, 'results-ios.json'),
    JSON.stringify({ platform: 'ios', shots: [{ passId: 'iphone-portrait', screenIndex: 0, missing: 'simulator crashed' }] }),
  );
  const { out, result } = build(failed);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(readFileSync(path.join(out, 'run.json'), 'utf8'));
  assert.equal(data.platforms.ios.state, 'failed');
  assert.deepEqual(data.shots['iphone-portrait']['0'], { missing: 'simulator crashed' });
});

test('what a stopped lane never reached is missing with a reason', async () => {
  const stopped = path.join(dir, 'in-stopped');
  await png(path.join(stopped, 'web', 'web-360x640', '00-welcome.png'), 720, 1280);
  // One pass partial (screen 1 never recorded), the other absent: the lane was stopped in the first.
  writeFileSync(
    path.join(stopped, 'results-web.json'),
    JSON.stringify({ platform: 'web', shots: [{ passId: 'web-360x640', screenIndex: 0, file: 'web/web-360x640/00-welcome.png' }] }),
  );
  const { out, result } = build(stopped);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(readFileSync(path.join(out, 'run.json'), 'utf8'));
  const notReached = { missing: 'not reached: the lane stopped first' };
  assert.equal(data.shots['web-360x640']['0'].width, 720);
  assert.deepEqual(data.shots['web-360x640']['1'], notReached);
  assert.deepEqual(data.shots['web-200x100'], { 0: notReached, 1: notReached });
  // A lane with no results file at all is told by its platform's state, not cell by cell.
  assert.equal(data.shots['iphone-portrait'], undefined);
  assert.deepEqual(data.platforms.ios, { state: 'not-shot' });
});

test('only missing results and no PNG at all exits 1 and leaves the output absent', () => {
  const none = path.join(dir, 'in-none');
  mkdirSync(none, { recursive: true });
  writeFileSync(
    path.join(none, 'results-web.json'),
    JSON.stringify({ platform: 'web', shots: [{ passId: 'web-360x640', screenIndex: 0, missing: 'crashed' }] }),
  );
  const { out, result } = build(none);
  assert.equal(result.status, 1);
  assert.ok(!existsSync(out));
});

test('a malformed results file makes its platform not-shot with a reason', async () => {
  const mixed = path.join(dir, 'in-malformed');
  await png(path.join(mixed, 'web', 'web-200x100', '01-sign-in.png'), 200, 100);
  writeFileSync(
    path.join(mixed, 'results-web.json'),
    JSON.stringify({
      platform: 'web',
      shots: [
        { passId: 'web-200x100', screenIndex: 1, file: 'web/web-200x100/01-sign-in.png' },
        { passId: 'web-200x100', screenIndex: 0, file: '../../etc/passwd.png' },
        { passId: 'nope', screenIndex: 0, file: 'web/web-200x100/01-sign-in.png' },
        { passId: 'web-360x640', screenIndex: 0, file: 'web/web-360x640/00-welcome.png' },
      ],
    }),
  );
  writeFileSync(path.join(mixed, 'results-ios.json'), '{ not json');
  const { out, result } = build(mixed);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(readFileSync(path.join(out, 'run.json'), 'utf8'));
  assert.equal(data.platforms.web.state, 'shot');
  assert.equal(data.platforms.ios.state, 'not-shot');
  assert.match(data.platforms.ios.reason, /unreadable/);
  assert.equal(data.shots['web-200x100']['1'].width, 200);
  assert.deepEqual(data.shots['web-200x100']['0'], { missing: 'bad file name in the results' });
  assert.equal(data.shots.nope, undefined);
  assert.deepEqual(data.shots['web-360x640']['0'], { missing: 'the screenshot file is absent' });
});

test('an input with no PNG exits 1 and leaves the output absent', () => {
  const empty = path.join(dir, 'in-empty');
  mkdirSync(empty, { recursive: true });
  const { out, result } = build(empty);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no screenshot/);
  assert.ok(!existsSync(out));
});
