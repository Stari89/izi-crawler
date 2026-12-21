import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pngSize } from '../lib/png.mjs';
import { routeColour } from './fixtures/fake-android/state.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'shoot-android.mjs');
const fakes = path.join(here, 'fixtures', 'fake-android');

const pass = (deviceId, orientation, width, height, density, kind) => ({
  id: `${deviceId}-${orientation}`, deviceId, name: deviceId, platform: 'android', kind, width, height, density, orientation,
});
const PASSES = [
  pass('s22', 'portrait', 1080, 2340, 480, 'phone'),
  pass('s22', 'landscape', 1080, 2340, 480, 'phone'),
  pass('tab', 'portrait', 800, 1340, 240, 'tablet'),
  pass('tab', 'landscape', 800, 1340, 240, 'tablet'),
];
const SIZES = { 's22-portrait': '1080x2340', 's22-landscape': '2340x1080', 'tab-portrait': '800x1340', 'tab-landscape': '1340x800' };
const screen = (index, route, slug) => ({ index, title: slug, group: 'Test', route, slug });
const SCREENS = [
  screen(0, '/', '00-welcome'),
  screen(1, '/crawls', '01-crawls'),
  screen(2, '/new', '02-new'),
  screen(3, '/crawl/plan', '03-plan'),
  screen(4, '/crawl/plan/choose-route', '04-choose-route'),
];
const EXPO_GO = { sdk: 58, version: '58.0.7', file: 'Expo-Go-58.0.7.apk' };
const FAST = ['--emulators', '2', '--route-wait-ms', '10', '--settle-ms', '10', '--cold-wait-ms', '10', '--launch-gap-ms', '10'];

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

// Gone: no such process, or a zombie (the test runner may be PID 1 in a container and not reap orphans).
function gone(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return true;
  }
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').startsWith('Z');
  } catch {
    return true;
  }
}

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function prepare({ screens = SCREENS, passes = PASSES, expoGo = EXPO_GO } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'shoot-android-test-'));
  dirs.push(dir);
  const setup = {
    dir,
    plan: path.join(dir, 'plan.json'),
    expoGo: path.join(dir, 'expo-go.json'),
    cache: path.join(dir, 'cache'),
    project: path.join(dir, 'project'),
    state: path.join(dir, 'state'),
    out: path.join(dir, 'out'),
  };
  writeFileSync(setup.plan, JSON.stringify({ meta: {}, screens, passes }));
  writeFileSync(setup.expoGo, JSON.stringify(expoGo));
  mkdirSync(setup.cache);
  writeFileSync(path.join(setup.cache, EXPO_GO.file), '');
  mkdirSync(path.join(setup.project, 'apps', 'mobile'), { recursive: true });
  mkdirSync(setup.state);
  return setup;
}

function pidsOf(setup) {
  const pids = [];
  const metro = path.join(setup.state, 'metro.json');
  if (existsSync(metro)) pids.push(JSON.parse(readFileSync(metro, 'utf8')).pid);
  for (const name of readdirSync(setup.state).filter((n) => /^emulator-\d+\.pid$/.test(n))) {
    pids.push(Number(readFileSync(path.join(setup.state, name), 'utf8')));
  }
  return pids;
}

function killLeftovers(setup) {
  for (const pid of pidsOf(setup)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone
    }
  }
}

// Starts the shooter with the fakes; returns the child, and `done` with code, signal, stdout, stderr, seconds.
async function launch(setup, { switches = {}, args = [], env = {} } = {}) {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [
      script, '--plan', setup.plan, '--expo-go', setup.expoGo, '--expo-go-dir', setup.cache,
      '--project', setup.project, '--out', setup.out, '--metro-port', String(port), ...FAST, ...args,
    ],
    {
      env: {
        ...process.env,
        IZI_ADB: path.join(fakes, 'adb'),
        IZI_EMULATOR: path.join(fakes, 'emulator'),
        IZI_AVDMANAGER: path.join(fakes, 'avdmanager'),
        IZI_NPX: path.join(fakes, 'npx'),
        FAKE_ANDROID_STATE: setup.state,
        FAKE_ANDROID: JSON.stringify(switches),
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const started = Date.now();
  const done = new Promise((resolve) => {
    child.once('close', (code, signal) => {
      resolve({ code, signal, stdout, stderr, seconds: (Date.now() - started) / 1000, port });
    });
  });
  return { child, done, port };
}

async function shoot(options = {}) {
  const setup = prepare(options);
  const { done } = await launch(setup, options);
  const run = await done;
  killLeftovers(setup); // only if the shooter is broken: the SIGTERM test checks it leaves none
  return { ...setup, ...run, results: readResults(setup.out) };
}

function readResults(out) {
  const file = path.join(out, 'results-android.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

// calls.log as { serial: [the arguments after -s <serial>] }.
function callsBySerial(setup) {
  const file = path.join(setup.state, 'calls.log');
  const calls = {};
  if (!existsSync(file)) return calls;
  for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
    const at = line.indexOf(' ');
    (calls[line.slice(0, at)] ??= []).push(line.slice(at + 1));
  }
  return calls;
}

// Each pass's calls (from its `wm size` to the next one on that serial), by pass id.
function callsByPass(setup) {
  const byPass = {};
  for (const lines of Object.values(callsBySerial(setup))) {
    let current = null;
    for (const line of lines) {
      const size = /^shell wm size (\S+)$/.exec(line);
      if (size) {
        current = Object.keys(SIZES).find((id) => SIZES[id] === size[1]);
        byPass[current] = [];
      }
      if (current) byPass[current].push(line);
    }
  }
  return byPass;
}

// The routes a pass opened (the text after /--).
const opened = (lines) =>
  lines.filter((line) => line.startsWith('shell am start') && line.includes('/--')).map((line) => /\/--([^']*)'/.exec(line)[1]);

async function pixel(file, x, y) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at], data[at + 1], data[at + 2]];
}

let normalRun;
const normal = () => (normalRun ??= shoot());

test('shoots every pass at its size, both ways round', { skip }, async () => {
  const run = await normal();
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout.trim().split('\n').at(-1), 'android: 20 of 20 screenshots taken');
  assert.equal(run.results.platform, 'android');
  assert.equal(run.results.shots.length, 20);
  for (const shot of run.results.shots) {
    const slug = SCREENS[shot.screenIndex].slug;
    assert.equal(shot.file, `android/${shot.passId}/${slug}.png`, JSON.stringify(shot));
    assert.ok(existsSync(path.join(run.out, shot.file)), shot.file);
  }
  const size = (file) => pngSize(readFileSync(path.join(run.out, file)));
  assert.deepEqual(size('android/s22-portrait/01-crawls.png'), { width: 1080, height: 2340 });
  assert.deepEqual(size('android/s22-landscape/01-crawls.png'), { width: 2340, height: 1080 });
  assert.deepEqual(size('android/tab-landscape/00-welcome.png'), { width: 1340, height: 800 });
});

test('pins the rotation after every size change', { skip }, async () => {
  const run = await normal();
  const calls = callsBySerial(run);
  assert.deepEqual(Object.keys(calls).sort(), ['emulator-5554', 'emulator-5556']);
  for (const [serial, lines] of Object.entries(calls)) {
    let sizes = 0;
    lines.forEach((line, i) => {
      if (!line.startsWith('shell wm size ')) return;
      sizes += 1;
      const next = lines.findIndex((other, j) => j > i && other === 'exec-out screencap -p');
      assert.ok(next > i, `${serial}: no screencap after ${line}`);
      const between = lines.slice(i + 1, next);
      const density = between.findIndex((other) => other.startsWith('shell wm density '));
      const pin = between.indexOf('shell wm user-rotation lock 0');
      assert.ok(density >= 0 && pin > density, `${serial}: ${line} is not followed by density and the pin`);
    });
    assert.ok(sizes > 0, `${serial} took no pass`);
  }
});

test('closes the developer menu before the first shot of every pass', { skip }, async () => {
  const run = await normal();
  let taps = 0;
  for (const [serial, lines] of Object.entries(callsBySerial(run))) {
    let afterSize = false;
    for (const line of lines) {
      if (line.startsWith('shell wm size ')) afterSize = true;
      if (line === 'exec-out screencap -p') afterSize = false;
      if (line.startsWith('shell input tap ')) {
        assert.ok(afterSize, `${serial}: a tap that is not between a size change and the next screencap`);
        taps += 1;
      }
    }
  }
  assert.ok(taps >= PASSES.length, `${taps} taps`);
  for (const shot of run.results.shots) {
    const file = path.join(run.out, shot.file);
    const { width, height } = pngSize(readFileSync(file));
    assert.notDeepEqual(await pixel(file, Math.floor(width / 2), height - 1), [255, 0, 255], `${shot.file} shows the sheet`);
  }
});

test('opens / as /?r=1, parents first, and the sheets last', { skip }, async () => {
  const run = await normal();
  assert.deepEqual(opened(callsByPass(run)['s22-portrait']), [
    '/?r=1', '/crawls', '/crawl/plan', '/crawl/plan', '/crawl/plan/choose-route', '/crawls', '/new',
  ]);
});

test('starts Metro for a screenshot run', { skip }, async () => {
  const want = {
    CI: '1', EXPO_OFFLINE: '1', IZI_SCREENSHOTS: '1', EXPO_PUBLIC_FIXTURES: '1', REACT_NATIVE_PACKAGER_HOSTNAME: '10.0.2.2',
  };
  const run = await normal();
  const metro = JSON.parse(readFileSync(path.join(run.state, 'metro.json'), 'utf8'));
  assert.deepEqual(metro.argv.slice(-6), ['expo', 'start', '--go', '--port', String(run.port), '--offline']);
  assert.ok(metro.cwd.endsWith(path.join('apps', 'mobile')), metro.cwd);
  assert.deepEqual(metro.env, want);

  // The script's literals win over the caller's environment.
  const again = await shoot({
    screens: [SCREENS[1]],
    passes: [PASSES[0]],
    env: { EXPO_PUBLIC_FIXTURES: '0', IZI_SCREENSHOTS: '0' },
  });
  assert.equal(again.code, 0, again.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(again.state, 'metro.json'), 'utf8')).env, want);
});

test('installs the Expo Go the fetcher chose', { skip }, async () => {
  const run = await normal();
  for (const [serial, lines] of Object.entries(callsBySerial(run))) {
    const install = lines.indexOf(`install -r ${path.join(run.cache, 'Expo-Go-58.0.7.apk')}`);
    const firstStart = lines.findIndex((line) => line.startsWith('shell am start'));
    assert.ok(install >= 0 && install < firstStart, `${serial}: install ${install}, first am start ${firstStart}`);
  }

  const bad = await shoot({ expoGo: { ...EXPO_GO, file: '../x.apk' } });
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /^error: /m);
  assert.equal(existsSync(path.join(bad.state, 'metro.json')), false);
  assert.equal(existsSync(path.join(bad.state, 'calls.log')), false);
  assert.equal(existsSync(bad.out), false);
});

test('a dialog that will not close fails the pass with a reason', { skip }, async () => {
  const run = await shoot({ switches: { stickySheet: true } });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.results.shots.length, 20);
  for (const shot of run.results.shots) assert.deepEqual(shot.missing, 'a dialog would not close');
  for (const [id, lines] of Object.entries(callsByPass(run))) {
    assert.equal(lines.filter((line) => line.startsWith('shell input tap ')).length, 3, id);
  }
});

test('a failed screen dump is tried again, and the sheet still closed', { skip }, async () => {
  const run = await shoot({ switches: { dumpFails: 1 } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.results.shots.filter((shot) => shot.file).length, 20, JSON.stringify(run.results.shots));
  for (const file of run.results.shots.map((shot) => path.join(run.out, shot.file))) {
    const { width, height } = pngSize(readFileSync(file));
    assert.notDeepEqual(await pixel(file, Math.floor(width / 2), height - 1), [255, 0, 255], `${file} shows the sheet`);
  }
  for (const [serial, lines] of Object.entries(callsBySerial(run))) {
    lines.forEach((line, i) => {
      if (line === 'shell uiautomator dump /sdcard/u.xml') {
        assert.equal(lines[i - 1], 'shell rm -f /sdcard/u.xml', `${serial}: a dump without removing the old one`);
      }
    });
  }
});

test('a screen dump that keeps failing fails the pass with the reason', { skip }, async () => {
  const run = await shoot({ switches: { dumpFails: 1000 } });
  assert.equal(run.code, 1, run.stderr);
  assert.equal(run.results.shots.length, 20);
  for (const shot of run.results.shots) {
    assert.equal(shot.missing, 'uiautomator dump failed: ERROR: could not get idle state.', JSON.stringify(shot));
  }
  for (const [id, lines] of Object.entries(callsByPass(run))) {
    assert.equal(lines.filter((line) => line === 'shell uiautomator dump /sdcard/u.xml').length, 3, id);
    assert.equal(lines.filter((line) => line.startsWith('shell input tap ')).length, 0, id);
    assert.equal(lines.filter((line) => line === 'exec-out screencap -p').length, 0, id);
  }
});

test("the app's own Continue button is never tapped", { skip }, async () => {
  const run = await shoot({ switches: { appContinue: true } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.results.shots.filter((shot) => shot.file).length, 20, JSON.stringify(run.results.shots));
  const taps = Object.values(callsBySerial(run))
    .flat()
    .filter((line) => line.startsWith('shell input tap '));
  assert.ok(taps.length >= PASSES.length, `${taps.length} taps`);
  for (const tap of taps) assert.equal(tap, 'shell input tap 200 850'); // the sheet's, never the app's (600 1550)
  assert.match(run.stderr, /a Continue button without Expo Go's developer menu; not tapped/);
});

test('retries once a shot that looks like Welcome', { skip }, async () => {
  const run = await shoot({ switches: { welcomeFirst: ['/crawls'] } });
  assert.equal(run.code, 0, run.stderr);
  const byPass = callsByPass(run);
  assert.deepEqual(Object.keys(byPass).sort(), Object.keys(SIZES).sort());
  for (const [id, lines] of Object.entries(byPass)) {
    const routes = opened(lines);
    const first = routes.indexOf('/crawls');
    assert.equal(routes[first + 1], '/crawls', `${id}: ${routes}`);
    assert.equal(routes.filter((route) => route === '/?r=1').length, 1, `${id}: ${routes}`);
  }
  const file = path.join(run.out, 'android/tab-portrait/01-crawls.png');
  assert.deepEqual(await pixel(file, 10, 10), routeColour('/crawls'));
  assert.notDeepEqual(routeColour('/crawls'), routeColour('/'));
});

test('a branch without the rotation unlock', { skip }, async () => {
  const run = await shoot({ switches: { portraitOnly: true } });
  assert.equal(run.code, 0, run.stderr);
  for (const shot of run.results.shots) {
    if (shot.passId.endsWith('-landscape')) {
      assert.deepEqual(shot.missing, 'this branch does not unlock rotation');
    } else {
      assert.ok(shot.file && existsSync(path.join(run.out, shot.file)), JSON.stringify(shot));
    }
  }
  assert.equal(run.results.shots.length, 20);
  const byPass = callsByPass(run);
  for (const id of ['s22-landscape', 'tab-landscape']) {
    assert.equal(byPass[id].filter((line) => line === 'exec-out screencap -p').length, 1, id);
  }
});

test('a hung adb fails that pass and the others carry on', { skip }, async () => {
  const run = await shoot({ switches: { hangAfter: { 'emulator-5556': 3 } }, args: ['--adb-timeout-ms', '500'] });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(run.seconds < 60, `took ${run.seconds} s`);
  assert.equal(run.results.shots.length, 20);
  const broken = [...new Set(run.results.shots.filter((shot) => !shot.file).map((shot) => shot.passId))];
  assert.equal(broken.length, 1, JSON.stringify(run.results.shots));
  const missing = run.results.shots.filter((shot) => shot.passId === broken[0] && !shot.file).map((shot) => shot.missing);
  assert.equal(missing.filter((reason) => /timed out/.test(reason)).length, 1, JSON.stringify(missing));
  assert.ok(missing.length >= 2, JSON.stringify(missing));
  for (const reason of missing.filter((reason) => !/timed out/.test(reason))) {
    assert.equal(reason, 'the emulator stopped answering');
  }
  for (const shot of run.results.shots.filter((shot) => shot.passId !== broken[0])) assert.ok(shot.file, JSON.stringify(shot));
  const pid = Number(readFileSync(path.join(run.state, 'emulator-5556.pid'), 'utf8'));
  assert.ok(gone(pid), `emulator-5556 (${pid}) is still there`);
});

test('an emulator that never boots is left out', { skip }, async () => {
  const run = await shoot({ switches: { noBoot: [5556] }, args: ['--boot-timeout-ms', '1000'] });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.results.shots.filter((shot) => shot.file && existsSync(path.join(run.out, shot.file))).length, 20);
  assert.match(run.stderr, /emulator-5556/);
});

test('Metro that does not start fails the lane with a reason', { skip }, async () => {
  const run = await shoot({ switches: { metroDown: true } });
  assert.equal(run.code, 1);
  assert.equal(run.results.shots.length, 20);
  for (const shot of run.results.shots) assert.equal(shot.missing, 'Metro did not start');
  assert.deepEqual(readdirSync(run.state).filter((name) => name.startsWith('emulator-')), []);
});

test('a route with shell characters is not opened', { skip }, async () => {
  const run = await shoot({ screens: [...SCREENS, screen(5, "/x';reboot;'", '05-x')] });
  assert.equal(run.code, 0, run.stderr);
  const bad = run.results.shots.filter((shot) => shot.screenIndex === 5);
  assert.equal(bad.length, 4);
  for (const shot of bad) assert.equal(shot.missing, 'the route has characters the shooter does not open');
  const good = run.results.shots.filter((shot) => shot.screenIndex !== 5);
  assert.equal(good.length, 20);
  for (const shot of good) assert.ok(shot.file, JSON.stringify(shot));
  assert.ok(!readFileSync(path.join(run.state, 'calls.log'), 'utf8').includes('reboot'));
});

test('the plan without / still gets its Welcome thumbnail', { skip }, async () => {
  const run = await shoot({ screens: [SCREENS[1], SCREENS[2]] });
  assert.equal(run.code, 0, run.stderr);
  for (const [id, lines] of Object.entries(callsByPass(run))) {
    const routes = opened(lines);
    assert.equal(routes.filter((route) => route === '/?r=1').length, 1, `${id}: ${routes}`);
    assert.ok(routes.indexOf('/?r=1') < routes.indexOf('/crawls'), `${id}: ${routes}`);
  }
  for (const id of Object.keys(SIZES)) assert.equal(existsSync(path.join(run.out, 'android', id, '00-welcome.png')), false);
});

test('refuses an out folder that exists', { skip }, async () => {
  const setup = prepare();
  mkdirSync(setup.out);
  const { done } = await launch(setup);
  const run = await done;
  assert.equal(run.code, 1);
  assert.match(run.stderr, /already exists/);
  assert.equal(existsSync(path.join(setup.state, 'metro.json')), false);
});

test('refuses more emulators than it can run, naming the maximum', { skip }, async () => {
  const setup = prepare();
  const { done } = await launch(setup, { args: ['--emulators', '17'] });
  const run = await done;
  assert.equal(run.code, 1);
  assert.match(run.stderr, /^error: --emulators must be a whole number from 1 to 16$/m);
  assert.equal(existsSync(setup.out), false);
});

test('SIGTERM keeps the results and leaves no process', { skip }, async () => {
  const setup = prepare();
  const { child, done } = await launch(setup, { args: ['--route-wait-ms', '300'] });
  const until = Date.now() + 60000;
  while (!readResults(setup.out)) {
    assert.ok(Date.now() < until, 'no pass finished in 60 s');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const stopped = Date.now();
  child.kill('SIGTERM');
  try {
    const run = await done;
    assert.equal(run.code, 143, run.stderr);
    assert.ok(Date.now() - stopped < 6000, `took ${Date.now() - stopped} ms to stop`);
    assert.match(run.stderr, /stopped by SIGTERM; kept \d+ screenshots/);
    const kept = readResults(setup.out);
    assert.ok(kept.shots.filter((shot) => shot.file).length >= 5, JSON.stringify(kept.shots));
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const pids = pidsOf(setup);
    assert.equal(pids.length, 3, `pids ${pids}`); // Metro and two emulators
    assert.deepEqual(pids.filter((pid) => !gone(pid)), [], 'processes left behind');
  } finally {
    killLeftovers(setup);
  }
});
