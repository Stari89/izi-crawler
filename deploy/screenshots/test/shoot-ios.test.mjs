import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { looksBlack, looksLikeIosClientScreen, looksLikeIosSheet, pngSize } from '../lib/png.mjs';
import { RUNTIME } from '../lib/simulator.mjs';
import { routeColour } from './fixtures/fake-ios/state.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'shoot-ios.mjs');
const fakes = path.join(here, 'fixtures', 'fake-ios');

const TYPE = 'com.apple.CoreSimulator.SimDeviceType.';
const pass = (deviceId, orientation, type, extra = {}) => ({
  id: `${deviceId}-${orientation}`, deviceId, name: deviceId, platform: 'ios', kind: 'phone', deviceType: `${TYPE}${type}`,
  scale: 3, ...extra, orientation,
});
const CLOSED = { display: 1, hinge: 'closed' };
const OPEN = { display: 3, hinge: 'open' };
const PASSES = [
  pass('iphone-17', 'portrait', 'iPhone-17'),
  pass('iphone-17', 'landscape', 'iPhone-17'),
  pass('iphone-duo-closed', 'portrait', 'iPhone-Duo', CLOSED),
  pass('iphone-duo-open', 'portrait', 'iPhone-Duo', OPEN),
  pass('iphone-duo-open', 'landscape', 'iPhone-Duo', OPEN),
  pass('ipad', 'portrait', 'iPad-A16'),
  pass('ipad', 'landscape', 'iPad-A16'),
];
const PHONE = 'izi-shots-iPhone-17';
const DUO = 'izi-shots-iPhone-Duo';
const IPAD = 'izi-shots-iPad-A16';
const CLOSED_LANDSCAPE = pass('iphone-duo-closed', 'landscape', 'iPhone-Duo', CLOSED);
const DUO_PASSES = [PASSES[2], CLOSED_LANDSCAPE, PASSES[3], PASSES[4]];
const screen = (index, route, slug) => ({ index, title: slug, group: 'Test', route, slug });
const SCREENS = [
  screen(0, '/', '00-welcome'),
  screen(1, '/crawls', '01-crawls'),
  screen(2, '/new', '02-new'),
  screen(3, '/crawl/plan', '03-plan'),
  screen(4, '/crawl/plan/choose-route', '04-choose-route'),
];
const EXPO_GO = { sdk: 58, version: '58.0.9', file: 'Exponent-58.0.9.app' };
const FAST = [
  '--simulators', '2', '--route-wait-ms', '10', '--settle-ms', '10', '--cold-wait-ms', '10', '--client-wait-ms', '10',
];
const LOG_LINE = /^\[\d\d:\d\d:\d\d \+\d\d:\d\d\] ios: /;
const CLIENT_SCREEN = 'Expo Go shows its own screen';
const DOES_NOT_TURN = 'the simulator does not turn this display';
const SHEET_STAYS = "Expo Go's sheet would not go away";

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
  const dir = mkdtempSync(path.join(tmpdir(), 'shoot-ios-test-'));
  dirs.push(dir);
  const setup = {
    dir,
    plan: path.join(dir, 'plan.json'),
    expoGo: path.join(dir, 'expo-go.json'),
    cache: path.join(dir, 'cache'),
    project: path.join(dir, 'project'),
    hinge: path.join(dir, 'hinge'),
    hingeCache: path.join(dir, 'hinge-cache'),
    state: path.join(dir, 'state'),
    tmp: path.join(dir, 'tmp'),
    out: path.join(dir, 'out'),
  };
  writeFileSync(setup.plan, JSON.stringify({ meta: {}, screens, passes }));
  writeFileSync(setup.expoGo, JSON.stringify(expoGo));
  mkdirSync(path.join(setup.cache, EXPO_GO.file), { recursive: true });
  writeFileSync(path.join(setup.cache, EXPO_GO.file, 'Info.plist'), JSON.stringify({ CFBundleShortVersionString: '58.0.9' }));
  mkdirSync(path.join(setup.project, 'apps', 'mobile'), { recursive: true });
  for (const file of [
    'Hinge.xcodeproj/project.pbxproj', 'Hinge.xcodeproj/xcshareddata/xcschemes/Hinge.xcscheme',
    'HingeUITests/HingeUITests.swift',
  ]) {
    mkdirSync(path.dirname(path.join(setup.hinge, file)), { recursive: true });
    writeFileSync(path.join(setup.hinge, file), `${file}\n`);
  }
  mkdirSync(setup.state);
  mkdirSync(setup.tmp);
  return setup;
}

// A simulator an earlier run left, with Expo Go of that version when one is given.
function addSimulator(setup, { type, version, ...fields }) {
  const udid = `00000000-0000-0000-0000-00000000000${readdirSync(setup.state).length}`;
  const sim = {
    udid, name: `izi-shots-${type}`, deviceType: `${TYPE}${type}`, runtime: RUNTIME, state: 'Shutdown', orientation: 1,
    hinge: 'closed', screenshots: 0, ...fields,
  };
  writeFileSync(path.join(setup.state, `sim-${udid}.json`), JSON.stringify(sim));
  if (version) {
    const container = path.join(setup.state, 'containers', udid);
    mkdirSync(path.join(container, 'app'), { recursive: true });
    mkdirSync(path.join(container, 'data'));
    writeFileSync(path.join(container, 'app', 'Info.plist'), JSON.stringify({ CFBundleShortVersionString: version }));
  }
}

const metroPid = (setup) => {
  const file = path.join(setup.state, 'metro.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).pid : null;
};

function killLeftovers(setup) {
  try {
    const pid = metroPid(setup);
    if (pid) process.kill(pid, 'SIGKILL');
  } catch {
    // gone
  }
}

// Starts the shooter with the fakes; returns the child, and `done` with code, stdout, stderr, seconds.
async function launch(setup, { switches = {}, args = [], env = {}, port: wanted } = {}) {
  const port = wanted ?? (await freePort());
  const child = spawn(
    process.execPath,
    [
      script, '--plan', setup.plan, '--expo-go', setup.expoGo, '--expo-go-dir', setup.cache, '--project', setup.project,
      '--out', setup.out, '--hinge-project', setup.hinge, '--hinge-cache', setup.hingeCache,
      '--metro-port', String(port), ...FAST, ...args,
    ],
    {
      env: {
        ...process.env,
        IZI_XCRUN: path.join(fakes, 'xcrun'),
        IZI_XCODEBUILD: path.join(fakes, 'xcodebuild'),
        IZI_PLUTIL: path.join(fakes, 'plutil'),
        IZI_NPX: path.join(fakes, 'npx'),
        // Its own, to look for leftovers in.
        TMPDIR: setup.tmp,
        FAKE_IOS_STATE: setup.state,
        FAKE_IOS: JSON.stringify(switches),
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
    child.once('close', (code) => resolve({ code, stdout, stderr, seconds: (Date.now() - started) / 1000, port }));
  });
  return { child, done };
}

async function shootIn(setup, options = {}) {
  const { done } = await launch(setup, options);
  const run = await done;
  killLeftovers(setup); // only if the shooter is broken: the SIGTERM test checks it leaves none
  return { ...setup, ...run, results: readResults(setup.out) };
}
const shoot = (options = {}) => shootIn(prepare(options), options);

function readResults(out) {
  const file = path.join(out, 'results-ios.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function calls(setup) {
  const file = path.join(setup.state, 'calls.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
}

const simulators = (setup) =>
  readdirSync(setup.state)
    .filter((name) => /^sim-.*\.json$/.test(name))
    .map((name) => JSON.parse(readFileSync(path.join(setup.state, name), 'utf8')));

// The calls about one simulator, by its name.
function callsOf(setup, name) {
  const { udid } = simulators(setup).find((sim) => sim.name === name);
  return calls(setup).filter((line) => line.includes(udid));
}

const isShot = (line) => / io \S+ screenshot /.test(line);
const isOpen = (line) => line.startsWith('simctl openurl ');
const isAppStart = (line) => isOpen(line) && line.endsWith('?__expo_disable_fab=1');
const isTerminate = (line) => line.startsWith('simctl terminate ');
const isPlistWrite = (line) => line.startsWith('plutil -replace ');
const isTestRun = (line) => line.startsWith('xcodebuild test-without-building ');
// What each run of the hinge test set.
const postures = (lines) =>
  lines.filter(isTestRun).map((line) => line.split(' ').filter((word) => word.startsWith('TEST_RUNNER_')).join(' '));
const FOLD = 'TEST_RUNNER_HINGE_ANGLE=0';
const UNFOLD = 'TEST_RUNNER_HINGE_ANGLE=3.14159';
const TURN = 'TEST_RUNNER_ORIENTATION=';
const count = (lines, test) => lines.filter(test).length;
// A preset writes two keys.
const presets = (lines) => count(lines, isPlistWrite) / 2;
// The routes these calls opened (the text after /--).
const opened = (lines) => lines.filter((line) => isOpen(line) && line.includes('/--')).map((line) => line.split('/--')[1]);

const shotsOf = (run, prefix) => run.results.shots.filter((shot) => shot.passId.startsWith(prefix));
const taken = (shots) => shots.filter((shot) => shot.file).length;
const logLines = (run) => run.stderr.split('\n').filter((line) => LOG_LINE.test(line)).map((line) => line.replace(LOG_LINE, ''));
const picture = (run, file) => readFileSync(path.join(run.out, file));

function assertFiles(run, shots) {
  for (const shot of shots) assert.ok(shot.file && existsSync(path.join(run.out, shot.file)), JSON.stringify(shot));
}
function assertMissing(shots, reason) {
  for (const shot of shots) {
    if (reason instanceof RegExp) assert.match(shot.missing, reason);
    else assert.equal(shot.missing, reason, JSON.stringify(shot));
  }
}

async function corner(file) {
  const { data } = await sharp(file).extract({ left: 5, top: 5, width: 1, height: 1 }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  return [...data];
}

// Every kept shot shows its own route: no sheet, no screen of Expo Go's, no black display.
async function assertRightScreens(run, screens = SCREENS) {
  for (const { file, screenIndex } of run.results.shots.filter((shot) => shot.file)) {
    const data = picture(run, file);
    for (const looksLike of [looksLikeIosSheet, looksLikeIosClientScreen, looksBlack]) {
      assert.equal(await looksLike(data), false, `${file}: ${looksLike.name}`);
    }
    assert.deepEqual(await corner(data), routeColour(screens.find((one) => one.index === screenIndex).route), file);
  }
}

let normalRun;
const normal = () => (normalRun ??= shoot());

test('shoots every pass at its size, both ways round', { skip }, async () => {
  const run = await normal();
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout.trim().split('\n').at(-1), 'ios: 35 of 35 screenshots taken');
  assert.equal(run.results.platform, 'ios');
  assert.deepEqual(readdirSync(run.tmp), [], 'temporary files left behind');
  assert.equal(run.results.shots.length, 35);
  for (const shot of run.results.shots) {
    assert.equal(shot.file, `ios/${shot.passId}/${SCREENS[shot.screenIndex].slug}.png`, JSON.stringify(shot));
  }
  assertFiles(run, run.results.shots);
  await assertRightScreens(run);
  const size = (file) => pngSize(picture(run, file));
  assert.deepEqual(size('ios/iphone-17-portrait/01-crawls.png'), { width: 1206, height: 2622 });
  assert.deepEqual(size('ios/iphone-17-landscape/01-crawls.png'), { width: 2622, height: 1206 });
  assert.deepEqual(size('ios/iphone-duo-closed-portrait/01-crawls.png'), { width: 1398, height: 2034 });
  assert.deepEqual(size('ios/iphone-duo-open-portrait/01-crawls.png'), { width: 2007, height: 2853 });
  assert.deepEqual(size('ios/iphone-duo-open-landscape/01-crawls.png'), { width: 2853, height: 2007 });
  for (const line of run.stderr.trim().split('\n')) assert.match(line, LOG_LINE, 'a line without the log format');
});

test('one simulator per device type, never more than --simulators booted', { skip }, async () => {
  const run = await normal();
  const lines = calls(run);
  assert.equal(count(lines, (line) => line.startsWith('simctl create ')), 3);
  const booted = new Set();
  let most = 0;
  for (const line of lines) {
    const [, command, udid] = line.split(' ');
    if (command === 'bootstatus') booted.add(udid);
    if (command === 'shutdown') booted.delete(udid);
    most = Math.max(most, booted.size);
  }
  assert.equal(most, 2);
  assert.deepEqual(simulators(run).map((sim) => sim.state), ['Shutdown', 'Shutdown', 'Shutdown']);
  for (const sim of simulators(run)) assert.equal(sim.orientation, 1, `${sim.name} is left sideways`);
});

test('presets every simulator while it is shut down, before the first app start', { skip }, async () => {
  const run = await normal();
  for (const name of [PHONE, DUO, IPAD]) {
    const lines = callsOf(run, name);
    const shutdown = lines.findIndex((line) => line.startsWith('simctl shutdown '));
    const write = lines.findIndex(isPlistWrite);
    const boot = lines.findIndex((line, i) => i > write && line.startsWith('simctl bootstatus '));
    const open = lines.findIndex(isOpen);
    assert.ok(shutdown > 0 && shutdown < write && write < boot && boot < open, `${name}:\n${lines.join('\n')}`);
    assert.equal(presets(lines), 1, name);
  }
});

test('the first app start goes alone', { skip }, async () => {
  const run = await normal();
  const lines = calls(run);
  const udidOf = (line) => line.split(' ')[2];
  const first = lines.findIndex(isOpen);
  const firstShot = lines.findIndex((line, i) => i > first && isShot(line) && line.includes(udidOf(lines[first])));
  const second = lines.findIndex((line) => isOpen(line) && udidOf(line) !== udidOf(lines[first]));
  assert.ok(first < firstShot && firstShot < second, `${first} ${firstShot} ${second}`);
  // Also in the log: the bundle is ready before the second simulator opens the app.
  const log = logLines(run);
  const ready = log.findIndex((line) => /^Metro: first bundle ready after \d+ s$/.test(line));
  const starts = log.flatMap((line, i) => (/: app opened$/.test(line) ? [i] : []));
  assert.ok(starts[0] < ready && ready < starts[1], log.join('\n'));
});

test('the Duo is unfolded once, between its closed and its open passes', { skip }, async () => {
  const run = await normal();
  const lines = callsOf(run, DUO);
  assert.equal(count(calls(run), (line) => line.startsWith('xcodebuild build-for-testing ')), 1);
  // The hinge is set for both stages, turned for the first pass in the same run; on the open display portrait
  // gives the wide picture and landscape the tall one.
  assert.deepEqual(postures(lines), [`${FOLD} ${TURN}portrait`, `${UNFOLD} ${TURN}landscape`, `${TURN}portrait`]);
  const unfold = lines.findIndex((line) => isTestRun(line) && line.includes(UNFOLD));
  const before = lines.slice(0, unfold).filter(isShot);
  const behind = lines.slice(unfold).filter(isShot);
  assert.ok(before.length > 5 && before.every((line) => line.includes(' --display=1 ')), before.join('\n'));
  assert.ok(behind.length > 10 && behind.every((line) => line.includes(' --display=3 ')), behind.join('\n'));
  // Each time the test runner took the front: the app is opened before any route.
  lines.forEach((line, i) => {
    if (isTestRun(line)) assert.ok(isAppStart(lines.slice(i).find(isOpen)), lines.slice(i).join('\n'));
  });
  assert.ok(!lines.some((line) => /notifyutil -[sp] /.test(line)), 'the notification does nothing on a Duo');
  for (const name of [PHONE, IPAD]) assert.ok(!callsOf(run, name).some((line) => line.includes('--display')), name);
});

test('all four Duo passes are shot, the closed ones on the cover display', { skip }, async () => {
  const run = await shoot({ passes: DUO_PASSES, screens: SCREENS.slice(0, 2) });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 8, JSON.stringify(run.results.shots));
  await assertRightScreens(run);
  assert.deepEqual(pngSize(picture(run, 'ios/iphone-duo-closed-landscape/01-crawls.png')), { width: 2034, height: 1398 });
  assert.deepEqual(postures(callsOf(run, DUO)), [
    `${FOLD} ${TURN}portrait`, `${TURN}landscape`, `${UNFOLD} ${TURN}landscape`, `${TURN}portrait`,
  ]);
});

test('a turn that got lost in the run that moves the hinge is made again, alone', { skip }, async () => {
  const run = await shoot({ passes: PASSES.slice(3, 5), screens: [SCREENS[1]], switches: { bothLosesTurn: true } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 2, JSON.stringify(run.results.shots));
  assert.deepEqual(postures(callsOf(run, DUO)), [`${UNFOLD} ${TURN}landscape`, `${TURN}landscape`, `${TURN}portrait`]);
});

test('a display that does not turn: tried both ways, each alone, then the pass says so', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[2], CLOSED_LANDSCAPE], screens: [SCREENS[1]], switches: { portraitOnly: true } });
  assert.equal(run.code, 0, run.stderr);
  assertFiles(run, shotsOf(run, 'iphone-duo-closed-portrait'));
  assertMissing(shotsOf(run, 'iphone-duo-closed-landscape'), DOES_NOT_TURN);
  assert.deepEqual(postures(callsOf(run, DUO)), [`${FOLD} ${TURN}portrait`, `${TURN}landscape`, `${TURN}portrait`]);
});

test('a sheet in the middle of an open Duo pass: unfolded and turned again after the reboot', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[4]], switches: { sheetAfter: { [DUO]: 6 } } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 5, JSON.stringify(run.results.shots));
  await assertRightScreens(run);
  assert.deepEqual(postures(callsOf(run, DUO)), [`${UNFOLD} ${TURN}portrait`, `${UNFOLD} ${TURN}portrait`]);
});

test('a plan without a folding device never builds the hinge test', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[0]], screens: [SCREENS[1]] });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(!calls(run).some((line) => line.startsWith('xcodebuild ')));
});

for (const [what, switches] of [
  ['fails', { hingeFails: true }],
  ['does not move', { hingeStuck: true }],
  ['does not build', { buildFails: true }],
]) {
  test(`a hinge test that ${what} fails only the open passes`, { skip }, async () => {
    const run = await shoot({ passes: PASSES.slice(0, 5), switches });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.results.shots.length, 25);
    assertMissing(shotsOf(run, 'iphone-duo-open'), /^cannot unfold: /);
    assertFiles(run, shotsOf(run, 'iphone-duo-closed'));
    assertFiles(run, shotsOf(run, 'iphone-17'));
  });
}

test('a display that comes on late is looked at three times before the stage is given up', { skip }, async () => {
  const passes = [PASSES[2]];
  const screens = [SCREENS[1]];
  // The hinge test cannot run, so only the looks tell that the simulator is closed already.
  const late = await shoot({ passes, screens, switches: { buildFails: true, blackFirst: { [DUO]: 2 } } });
  assert.equal(late.code, 0, late.stderr);
  assertFiles(late, late.results.shots);
  const dark = await shoot({ passes, screens, switches: { buildFails: true, blackFirst: { [DUO]: 3 } } });
  assert.equal(dark.code, 1);
  assertMissing(dark.results.shots, /^cannot unfold: the hinge test did not build: /);
});

test('a Duo left open is folded first; one that stays open still gets its open passes', { skip }, async () => {
  const passes = PASSES.slice(2, 4);
  for (const hingeStuck of [false, true]) {
    const setup = prepare({ passes, screens: [SCREENS[1]] });
    addSimulator(setup, { type: 'iPhone-Duo', version: '58.0.9', hinge: 'open' });
    const run = await shootIn(setup, { switches: { hingeStuck } });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(postures(callsOf(run, DUO))[0], `${FOLD} ${TURN}portrait`);
    assertFiles(run, shotsOf(run, 'iphone-duo-open'));
    if (hingeStuck) assertMissing(shotsOf(run, 'iphone-duo-closed'), 'cannot unfold: its display stays black');
    else assertFiles(run, shotsOf(run, 'iphone-duo-closed'));
  }
});

test('a branch without the rotation unlock', { skip }, async () => {
  const run = await shoot({ switches: { portraitOnly: true } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.results.shots.length, 35);
  for (const id of ['iphone-17', 'ipad']) {
    assertMissing(shotsOf(run, `${id}-landscape`), 'this branch does not unlock rotation');
    assertFiles(run, shotsOf(run, `${id}-portrait`));
  }
  // The open Duo stays wide: its landscape is shot, and its portrait does not blame the branch.
  assertMissing(shotsOf(run, 'iphone-duo-open-portrait'), DOES_NOT_TURN);
  assertFiles(run, shotsOf(run, 'iphone-duo-open-landscape'));
  assertFiles(run, shotsOf(run, 'iphone-duo-closed-portrait'));
});

test('a sheet is preset away once, then the pass says so', { skip }, async () => {
  const once = await shoot({ passes: PASSES.slice(0, 5), switches: { sheetOnce: [DUO] } });
  assert.equal(once.code, 0, once.stderr);
  assert.equal(taken(once.results.shots), 25, JSON.stringify(once.results.shots));
  await assertRightScreens(once);
  assert.equal(presets(callsOf(once, DUO)), 2);
  assert.equal(presets(callsOf(once, PHONE)), 1);

  const sticky = await shoot({ switches: { stickySheet: true } });
  assert.equal(sticky.code, 1);
  assert.equal(sticky.stdout.trim(), 'ios: 0 of 35 screenshots taken');
  assert.equal(sticky.results.shots.length, 35);
  assertMissing(sticky.results.shots, SHEET_STAYS);
  for (const name of [PHONE, DUO, IPAD]) assert.equal(presets(callsOf(sticky, name)), 2, name);
});

test('a sheet in the middle of a landscape pass: preset again, turned again, that screen shot again', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[1]], switches: { sheetAfter: { [PHONE]: 5 } } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 5, JSON.stringify(run.results.shots));
  await assertRightScreens(run);
  const lines = callsOf(run, PHONE);
  assert.equal(presets(lines), 2);
  const again = lines.findLastIndex(isPlistWrite);
  assert.ok(lines.slice(0, again).some((line) => line.includes('/--')), 'the sheet did not come in the pass');
  assert.ok(lines.slice(again).some((line) => line.endsWith('rawOrientation 4')), lines.join('\n'));
});

test("Expo Go's own screen at the start: started again, and given up after three starts", { skip }, async () => {
  const once = await shoot({ switches: { errorFirst: { [DUO]: 1 } } });
  assert.equal(once.code, 0, once.stderr);
  assert.equal(taken(once.results.shots), 35, JSON.stringify(once.results.shots));
  await assertRightScreens(once);
  const lines = callsOf(once, DUO);
  assert.equal(count(lines, isTerminate), 1);
  const terminate = lines.findIndex(isTerminate);
  assert.equal(count(lines.slice(0, terminate), isAppStart), 1);
  assert.ok(isAppStart(lines.slice(terminate).find(isOpen)));

  const always = await shoot({ switches: { errorFirst: { [DUO]: 99 } } });
  assert.equal(always.code, 0, always.stderr);
  assertMissing(shotsOf(always, 'iphone-duo'), 'Expo Go could not load the app');
  assertFiles(always, shotsOf(always, 'iphone-17'));
  assertFiles(always, shotsOf(always, 'ipad'));
  assert.equal(count(callsOf(always, DUO), isAppStart), 3);
  assert.match(always.stderr, /^shoot-ios: the end of Metro's log:\nfake Metro on \d+$/m);
  assert.doesNotMatch(once.stderr, /the end of Metro's log/);
});

// How often the simulator was booted.
const boots = (setup, name) => simulators(setup).find((sim) => sim.name === name).boots;
const BOOTING_AGAIN = 'not answering, booting it again';
const AFTER_BOOT = 'not answering after its boot (simctl spawn timed out), booting it again';
// What an app start needs; a guest may hang on these and answer a spawn, or the other way round.
const OPENING = ['openurl', 'terminate', 'io'];

test('a simulator that cannot open the app is booted again before the next start, three starts at most', { skip }, async () => {
  const options = { passes: [PASSES[0], PASSES[5]], screens: [SCREENS[1]] };
  const twice = await shoot({ ...options, switches: { openFails: { [PHONE]: 2 } } });
  assert.equal(twice.code, 0, twice.stderr);
  assert.equal(taken(twice.results.shots), 2, JSON.stringify(twice.results.shots));
  await assertRightScreens(twice);
  const steps = callsOf(twice, PHONE).filter((line) => isAppStart(line) || /^simctl (shutdown|bootstatus|terminate) /.test(line));
  const step = (line) => line.split(' ')[1];
  assert.deepEqual(steps.map(step), [
    'bootstatus', 'shutdown', 'bootstatus', // the preset
    'openurl', 'shutdown', 'bootstatus', 'openurl', 'shutdown', 'bootstatus', 'openurl', 'shutdown',
  ]);
  const reason = 'simctl openurl failed (NSPOSIXErrorDomain 60): Operation timed out';
  const log = logLines(twice);
  assert.ok(log.includes(`${PHONE}: ${reason}; starting the app again (start 2 of 3)`), twice.stderr);
  assert.equal(count(log, (line) => line === `${PHONE}: ${BOOTING_AGAIN}`), 2);
  assert.equal(boots(twice, IPAD), 2, 'the other simulator is left alone');

  const always = await shoot({ ...options, switches: { openFails: { [PHONE]: 99 } } });
  assert.equal(always.code, 0, always.stderr);
  assertMissing(shotsOf(always, 'iphone-17'), `the simulator stopped answering: ${reason}`);
  assertFiles(always, shotsOf(always, 'ipad'));
  assert.equal(count(callsOf(always, PHONE), isOpen), 3);
  assert.doesNotMatch(always.stderr, /the end of Metro's log/);
});

test('a simulator that cannot open the app after the preset is cured by one boot, one that always hangs is given up', { skip }, async () => {
  const options = { passes: [...PASSES.slice(0, 2), PASSES[5]], screens: [SCREENS[1]], args: ['--simctl-timeout-ms', '3000'] };
  const once = await shoot({ ...options, switches: { hungBoots: { [PHONE]: { boots: [2], calls: OPENING } } } });
  assert.equal(once.code, 0, once.stderr);
  assertFiles(once, once.results.shots);
  await assertRightScreens(once);
  assert.equal(boots(once, PHONE), 3);
  assert.equal(count(logLines(once), (line) => line.endsWith(BOOTING_AGAIN)), 1);

  const always = await shoot({ ...options, switches: { hungBoots: { [PHONE]: { boots: [2, 3, 4, 5, 6], calls: OPENING } } } });
  assert.equal(always.code, 0, always.stderr);
  assertMissing(shotsOf(always, 'iphone-17'), 'the simulator stopped answering: simctl openurl timed out');
  assert.equal(count(callsOf(always, PHONE), isAppStart), 3);
  assert.equal(boots(always, PHONE), 4);
  assertFiles(always, shotsOf(always, 'ipad'));
});

test('a Duo that cannot open the app after the preset: booted again, its hinge and orientation set again', { skip }, async () => {
  const options = { passes: DUO_PASSES, screens: [SCREENS[1]], args: ['--simctl-timeout-ms', '3000'] };
  const once = await shoot({ ...options, switches: { hungBoots: { [DUO]: { boots: [2], calls: OPENING } } } });
  assert.equal(once.code, 0, once.stderr);
  assertFiles(once, once.results.shots);
  await assertRightScreens(once);
  assert.equal(boots(once, DUO), 3);

  const always = await shoot({ ...options, switches: { hungBoots: { [DUO]: { boots: [2, 3, 4, 5, 6], calls: OPENING } } } });
  assert.equal(always.code, 1);
  assert.equal(always.results.shots.length, 4);
  assertMissing(always.results.shots, 'the simulator stopped answering: simctl openurl timed out');
  assert.equal(boots(always, DUO), 4);
});

test('a boot counts only when the simulator answers: three boots at most', { skip }, async () => {
  const options = { passes: [...PASSES.slice(0, 2), PASSES[5]], screens: [SCREENS[1]], args: ['--simctl-timeout-ms', '3000'] };
  const hungSpawn = (list) => ({ hungBoots: { [PHONE]: { boots: list, calls: ['spawn'] } } });
  const once = await shoot({ ...options, switches: hungSpawn([2]) });
  assert.equal(once.code, 0, once.stderr);
  assertFiles(once, once.results.shots);
  await assertRightScreens(once);
  assert.equal(boots(once, PHONE), 3);
  const extra = (run) => logLines(run).filter((line) => line.includes('not answering'));
  assert.deepEqual(extra(once), [`${PHONE}: ${AFTER_BOOT} (boot 2 of 3)`]);
  // Every boot is asked, the first one too, before anything else is.
  const lines = callsOf(once, PHONE);
  lines.forEach((line, i) => {
    if (line.startsWith('simctl bootstatus ')) assert.match(lines[i + 1], / notifyutil -g /);
  });

  const first = await shoot({ ...options, switches: hungSpawn([1]) });
  assert.equal(first.code, 0, first.stderr);
  assertFiles(first, first.results.shots);
  assert.equal(extra(first).length, 1);

  const never = await shoot({ ...options, switches: hungSpawn([2, 3, 4, 5, 6]) });
  assert.equal(never.code, 0, never.stderr);
  assertMissing(shotsOf(never, 'iphone-17'), 'the simulator stopped answering: simctl spawn timed out');
  assert.equal(boots(never, PHONE), 4);
  assert.equal(count(callsOf(never, PHONE), isOpen), 0);
  assert.deepEqual(extra(never), [2, 3].map((boot) => `${PHONE}: ${AFTER_BOOT} (boot ${boot} of 3)`));
  assertFiles(never, shotsOf(never, 'ipad'));
  assert.deepEqual(simulators(never).map((sim) => sim.state), ['Shutdown', 'Shutdown']);
});

test('a turn that hangs in a pass: booted again and turned again, given up when that hangs too', { skip }, async () => {
  const args = ['--simctl-timeout-ms', '3000'];
  // The check after the boot is the one spawn that answers: the first turn hangs.
  const hungTurn = (list) => ({ hungBoots: { [PHONE]: { boots: list, calls: ['spawn'], after: 1 } } });
  const options = { passes: [...PASSES.slice(0, 2), PASSES[5]], screens: [SCREENS[1]], args };
  const once = await shoot({ ...options, switches: hungTurn([2]) });
  assert.equal(once.code, 0, once.stderr);
  assertFiles(once, once.results.shots);
  await assertRightScreens(once);
  assert.equal(boots(once, PHONE), 3);
  assert.equal(count(logLines(once), (line) => line === `${PHONE}: ${BOOTING_AGAIN}`), 1);

  const never = await shoot({ ...options, switches: hungTurn([2, 3, 4, 5, 6]) });
  assert.equal(never.code, 0, never.stderr);
  assertMissing(shotsOf(never, 'iphone-17-portrait'), 'simctl spawn timed out');
  assertMissing(shotsOf(never, 'iphone-17-landscape'), 'the simulator stopped answering');
  assert.equal(boots(never, PHONE), 3);
  assertFiles(never, shotsOf(never, 'ipad'));
  assert.deepEqual(simulators(never).map((sim) => sim.state), ['Shutdown', 'Shutdown']);
});

test('a turn that hangs after a restart in the middle of a pass: that screen is shot again', { skip }, async () => {
  // Before /new: the check, and two spawns for each of the two probes.
  const run = await shoot({
    passes: [PASSES[1]],
    switches: { errorOnce: ['/new'], hungBoots: { [PHONE]: { boots: [2], calls: ['spawn'], after: 5 } } },
    args: ['--simctl-timeout-ms', '3000'],
  });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 5, JSON.stringify(run.results.shots));
  await assertRightScreens(run);
  assert.equal(boots(run, PHONE), 3);
});

test('a Duo whose turn fails in a pass: booted again once, then that pass is lost', { skip }, async () => {
  const options = { passes: PASSES.slice(3, 5), screens: [SCREENS[1]] };
  const once = await shoot({ ...options, switches: { turnFails: { [DUO]: 1 } } });
  assert.equal(once.code, 0, once.stderr);
  assertFiles(once, once.results.shots);
  await assertRightScreens(once);
  assert.equal(boots(once, DUO), 3);

  const never = await shoot({ ...options, switches: { turnFails: { [DUO]: 99 } } });
  assert.equal(never.code, 0, never.stderr);
  assertFiles(never, shotsOf(never, 'iphone-duo-open-portrait'));
  assertMissing(shotsOf(never, 'iphone-duo-open-landscape'), /^the simulator did not turn: /);
  assert.equal(boots(never, DUO), 3);
});

test('a terminate that hangs in the middle of a pass: booted again, and the pass goes on', { skip }, async () => {
  const run = await shoot({
    passes: [PASSES[1]], switches: { errorOnce: ['/new'], hungTerminates: { [PHONE]: 1 } }, args: ['--simctl-timeout-ms', '3000'],
  });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 5, JSON.stringify(run.results.shots));
  await assertRightScreens(run);
  assert.equal(boots(run, PHONE), 3);
});

test('a simulator that cannot be shut down or booted again ends its group', { skip }, async () => {
  const options = { passes: [PASSES[0], PASSES[5]], screens: [SCREENS[1]] };
  const stuck = await shoot({ ...options, switches: { openFails: { [PHONE]: 1 }, shutdownFailsAfterOpen: [PHONE] } });
  assertMissing(shotsOf(stuck, 'iphone-17'), 'simctl shutdown failed: the simulator is busy');
  assertFiles(stuck, shotsOf(stuck, 'ipad'));

  const dead = await shoot({
    ...options, switches: { openFails: { [PHONE]: 1 }, noBootAfter: { [PHONE]: 2 } }, args: ['--boot-timeout-ms', '4000'],
  });
  assertMissing(shotsOf(dead, 'iphone-17'), 'the simulator did not boot in 4 s');
  assertFiles(dead, shotsOf(dead, 'ipad'));
});

test('one simulator at a time is preset, booted again and opened', { skip }, async () => {
  const run = await shoot({ screens: [SCREENS[1]], args: ['--simulators', '3'], switches: { openFails: { [PHONE]: 1 } } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 7);
  const lines = calls(run);
  // From a simulator's first shutdown (the preset's) to the first picture after its last app start.
  const stretches = simulators(run).map(({ name, udid }) => {
    const from = lines.findIndex((line) => line === `simctl shutdown ${udid}`);
    const route = lines.findIndex((line) => isOpen(line) && line.includes(udid) && line.includes('/--'));
    const opened = lines.slice(0, route).findLastIndex((line) => isAppStart(line) && line.includes(udid));
    const to = lines.findIndex((line, i) => i > (name === DUO ? from : opened) && isShot(line) && line.includes(udid));
    return { name, from, to };
  });
  stretches.sort((a, b) => a.from - b.from);
  for (let i = 1; i < stretches.length; i += 1) {
    assert.ok(stretches[i - 1].to < stretches[i].from, `${JSON.stringify(stretches)}\n${lines.join('\n')}`);
  }
});

test("a screen that keeps showing Expo Go's own screen is missing, its picture never kept", { skip }, async () => {
  const run = await shoot({ passes: PASSES.slice(0, 2), switches: { errorRoutes: ['/new'] } });
  assert.equal(run.code, 0, run.stderr);
  for (const shot of run.results.shots) {
    if (shot.screenIndex === 2) assert.equal(shot.missing, CLIENT_SCREEN, JSON.stringify(shot));
    else assertFiles(run, [shot]);
  }
  await assertRightScreens(run);
  assert.equal(count(callsOf(run, PHONE), isTerminate), 4); // twice in each pass
  assert.equal(existsSync(path.join(run.out, 'ios/iphone-17-portrait/02-new.png')), false);
});

test('a black screenshot is never kept', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[0]], switches: { blackRoutes: ['/crawls'] } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.results.shots[1].missing, 'the display is black');
  assert.equal(taken(run.results.shots), 4);
});

test('reinstalls Expo Go when the version changed', { skip }, async () => {
  const setup = prepare({ screens: [SCREENS[1]] });
  for (const type of ['iPhone-17', 'iPhone-Duo', 'iPad-A16']) addSimulator(setup, { type, version: '57.0.3' });
  const installs = () => calls(setup).filter((line) => line.startsWith('simctl install '));
  const first = await shootIn(setup);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(taken(first.results.shots), 7);
  assert.equal(installs().length, 3);
  assert.equal(new Set(installs()).size, 3);
  for (const line of installs()) assert.ok(line.endsWith(path.join(setup.cache, EXPO_GO.file)), line);
  assert.ok(!calls(setup).some((line) => line.startsWith('simctl create ')));

  rmSync(path.join(setup.state, 'calls.log'));
  const second = await shootIn({ ...setup, out: path.join(setup.dir, 'out-2') });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(taken(second.results.shots), 7);
  assert.equal(installs().length, 0);
  assert.equal(presets(callsOf(setup, PHONE)), 1, 'the preset is done in every run');
});

test('refuses an Expo Go that is not a client folder', { skip }, async () => {
  for (const file of ['../x.app', 'Expo-Go-58.0.7.apk', 'Exponent-58.0.8.app']) {
    const run = await shoot({ expoGo: { ...EXPO_GO, file } });
    assert.equal(run.code, 1);
    assert.match(run.stderr, /^error: /m);
    assert.deepEqual(readdirSync(run.state), []);
    assert.equal(existsSync(run.out), false);
  }
});

test('refuses a plan without an iOS pass, or with a device type that is none', { skip }, async () => {
  const none = await shoot({ passes: [{ ...PASSES[0], platform: 'android' }] });
  assert.equal(none.code, 1);
  assert.match(none.stderr, /^error: the plan has no iOS pass$/m);
  for (const deviceType of [undefined, '--help', `${TYPE}iPhone 17; reboot`]) {
    const run = await shoot({ passes: [{ ...PASSES[0], deviceType }] });
    assert.equal(run.code, 1);
    assert.match(run.stderr, /^error: the pass iphone-17-portrait has no simulator device type: /m);
    assert.deepEqual(readdirSync(run.state), []);
  }
});

test('retries once a shot that looks like Welcome', { skip }, async () => {
  const run = await shoot({ passes: [PASSES[0], PASSES[5]], switches: { welcomeFirst: ['/crawls'] } });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 10);
  await assertRightScreens(run);
  for (const name of [PHONE, IPAD]) {
    const routes = opened(callsOf(run, name));
    assert.deepEqual(routes.slice(0, 3), ['/?r=1', '/crawls', '/crawls'], `${name}: ${routes}`);
    assert.equal(count(callsOf(run, name), isTerminate), 0);
  }
});

test('a route that really shows Welcome is kept after one restart', { skip }, async () => {
  const screens = [SCREENS[0], SCREENS[1], screen(2, '/?r=1', '02-again')];
  const run = await shoot({ screens, passes: [PASSES[0]] });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(taken(run.results.shots), 3, JSON.stringify(run.results.shots));
  assert.equal(count(callsOf(run, PHONE), isTerminate), 1);
  assert.match(run.stderr, /ios: iphone-17-portrait on izi-shots-iPhone-17: \/\?r=1: still looks like Welcome; kept$/m);
});

test('opens / as /?r=1, parents first, and the sheets last', { skip }, async () => {
  const run = await normal();
  assert.deepEqual(opened(callsOf(run, PHONE)).slice(0, 7), [
    '/?r=1', '/crawls', '/crawl/plan', '/crawl/plan', '/crawl/plan/choose-route', '/crawls', '/new',
  ]);
  const { udid } = simulators(run).find((sim) => sim.name === PHONE);
  const opens = callsOf(run, PHONE).filter(isOpen);
  assert.equal(opens[0], `simctl openurl ${udid} exp://127.0.0.1:${run.port}?__expo_disable_fab=1`);
  assert.equal(opens[1], `simctl openurl ${udid} exp://127.0.0.1:${run.port}/--/?r=1`);
});

test('a route with shell characters is not opened', { skip }, async () => {
  const run = await shoot({ passes: PASSES.slice(0, 2), screens: [...SCREENS, screen(5, "/x';reboot;'", '05-x')] });
  assert.equal(run.code, 0, run.stderr);
  const bad = run.results.shots.filter((shot) => shot.screenIndex === 5);
  assert.equal(bad.length, 2);
  assertMissing(bad, 'the route has characters the shooter does not open');
  assert.equal(taken(run.results.shots), 10);
  assert.ok(!calls(run).some((line) => line.includes('reboot')));
  assert.ok(!run.stderr.includes('reboot'));
});

test('the plan without / still gets its Welcome thumbnail', { skip }, async () => {
  const run = await shoot({ passes: PASSES.slice(0, 2), screens: [SCREENS[1], SCREENS[2]] });
  assert.equal(run.code, 0, run.stderr);
  assert.deepEqual(opened(callsOf(run, PHONE)), ['/?r=1', '/crawls', '/crawls', '/new', '/?r=1', '/crawls', '/crawls', '/new']);
  assert.equal(taken(run.results.shots), 4);
  assert.equal(existsSync(path.join(run.out, 'ios/iphone-17-portrait/00-welcome.png')), false);
});

test('Metro that does not start fails the lane with a reason', { skip }, async () => {
  const run = await shoot({ switches: { metroDown: true } });
  assert.equal(run.code, 1);
  assert.equal(run.results.shots.length, 35);
  assertMissing(run.results.shots, 'Metro did not start');
  assert.deepEqual(calls(run), []);
});

test('a port that is taken fails the lane: another Metro would serve another app', { skip }, async () => {
  const foreign = http.createServer((request, response) => response.end('packager-status:running'));
  await new Promise((resolve) => foreign.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = foreign.address();
    const run = await shoot({ port });
    assert.equal(run.code, 1);
    assert.equal(run.results.shots.length, 35);
    assertMissing(run.results.shots, 'Metro did not start');
    assert.ok(logLines(run).includes(`Metro: did not start: port ${port} is in use`), run.stderr);
    assert.deepEqual(readdirSync(run.state), [], 'something was started');
  } finally {
    foreign.closeAllConnections();
    foreign.close();
  }
});

test('starts Metro for a screenshot run', { skip }, async () => {
  const run = await shoot({
    screens: [SCREENS[1]],
    passes: [PASSES[0]],
    env: { EXPO_PUBLIC_FIXTURES: '0', IZI_SCREENSHOTS: '0', REACT_NATIVE_PACKAGER_HOSTNAME: 'x' },
  });
  assert.equal(run.code, 0, run.stderr);
  const metro = JSON.parse(readFileSync(path.join(run.state, 'metro.json'), 'utf8'));
  assert.deepEqual(metro.argv.slice(-6), ['expo', 'start', '--go', '--port', String(run.port), '--offline']);
  assert.ok(metro.cwd.endsWith(path.join('apps', 'mobile')), metro.cwd);
  // The literals win over the caller's environment.
  assert.deepEqual(metro.env, {
    CI: '1', EXPO_OFFLINE: '1', IZI_SCREENSHOTS: '1', EXPO_PUBLIC_FIXTURES: '1', REACT_NATIVE_PACKAGER_HOSTNAME: '127.0.0.1',
  });
});

test('refuses an out folder that exists', { skip }, async () => {
  const setup = prepare();
  mkdirSync(setup.out);
  const run = await shootIn(setup);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /already exists/);
  assert.deepEqual(readdirSync(setup.state), []);
});

test('a hung simulator fails its group and the others carry on', { skip }, async () => {
  const run = await shoot({ switches: { hangAfter: { [IPAD]: 3 } }, args: ['--simctl-timeout-ms', '3000'] });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(run.seconds < 60, `took ${run.seconds} s`);
  assert.equal(run.results.shots.length, 35);
  const missing = shotsOf(run, 'ipad').filter((shot) => !shot.file).map((shot) => shot.missing);
  assert.equal(count(missing, (reason) => /timed out/.test(reason)), 1, JSON.stringify(missing));
  assert.ok(missing.length >= 8, JSON.stringify(missing));
  for (const reason of missing.filter((one) => !/timed out/.test(one))) assert.equal(reason, 'the simulator stopped answering');
  assertFiles(run, [...shotsOf(run, 'iphone-17'), ...shotsOf(run, 'iphone-duo')]);
});

test('a simulator whose system hangs while simctl still lists it: given up after two timeouts', { skip }, async () => {
  const run = await shoot({
    passes: PASSES.slice(5),
    switches: { guestHangsAfter: { [IPAD]: 3 } },
    args: ['--simctl-timeout-ms', '2000'],
  });
  const timeouts = run.results.shots.filter((shot) => /timed out/.test(shot.missing));
  assert.equal(timeouts.length, 2, JSON.stringify(run.results.shots));
  const rest = run.results.shots.filter((shot) => !shot.file && !timeouts.includes(shot));
  assert.ok(rest.length >= 6, JSON.stringify(run.results.shots));
  assertMissing(rest, 'the simulator stopped answering');
  assert.deepEqual(simulators(run).map((sim) => sim.state), ['Shutdown']);
});

test('two timeouts with a good probe between them do not give the simulator up', { skip }, async () => {
  // Shots: 1 the app start, 2 the probe, 3 / and 4 /crawls; 5 and 6 the probes of the second pass, 7 its /.
  const run = await shoot({
    passes: PASSES.slice(0, 2),
    screens: SCREENS.slice(0, 2),
    switches: { hungShots: { [PHONE]: [4, 7] } },
    args: ['--simctl-timeout-ms', '3000'],
  });
  assert.equal(run.code, 0, run.stderr);
  const [first, second, third, fourth] = run.results.shots;
  assertFiles(run, [first, fourth]);
  assertMissing([second, third], 'simctl io timed out');
});

test('--screen-timeout-ms ends one screen, --pass-timeout-ms the rest of its pass', { skip }, async () => {
  const options = { passes: PASSES.slice(0, 2), screens: SCREENS.slice(0, 2), switches: { hungShots: { [PHONE]: [3] } } };
  const slowScreen = await shoot({ ...options, args: ['--screen-timeout-ms', '5000', '--simctl-timeout-ms', '7000'] });
  assert.equal(slowScreen.code, 0, slowScreen.stderr);
  assertMissing(slowScreen.results.shots.slice(0, 1), 'timed out after 5 s');
  assertFiles(slowScreen, slowScreen.results.shots.slice(1));

  const slowPass = await shoot({ ...options, args: ['--pass-timeout-ms', '8000', '--simctl-timeout-ms', '10000'] });
  assert.equal(slowPass.code, 0, slowPass.stderr);
  assertMissing(shotsOf(slowPass, 'iphone-17-portrait'), 'the pass timed out after 8 s');
  assertFiles(slowPass, shotsOf(slowPass, 'iphone-17-landscape'));
});

test('a shutdown that fails is logged and tried again before the next group', { skip }, async () => {
  const passes = [PASSES[0], PASSES[5]];
  const options = { passes, screens: [SCREENS[1]], args: ['--simulators', '1'] };
  const failed = `${PHONE}: shutdown failed after 0 s: simctl shutdown failed: the simulator is busy`;
  const done = new RegExp(`^${PHONE}: shut down after \\d+ s$`);

  const once = await shoot({ ...options, switches: { shutdownFails: { [PHONE]: 1 } } });
  assert.equal(once.code, 0, once.stderr);
  const log = logLines(once);
  assert.equal(count(log, (line) => line === failed), 1, once.stderr);
  assert.ok(log.findIndex((line) => done.test(line)) < log.findIndex((line) => line.startsWith(`${IPAD}: booted`)));

  // Twice: the lane goes on, and the end of the run tries again.
  const twice = await shoot({ ...options, switches: { shutdownFails: { [PHONE]: 2 } } });
  assert.equal(twice.code, 0, twice.stderr);
  assert.equal(taken(twice.results.shots), 2);
  assert.equal(count(logLines(twice), (line) => line === failed), 2, twice.stderr);
  assert.deepEqual(simulators(twice).map((sim) => sim.state), ['Shutdown', 'Shutdown']);
});

test('results that cannot be written: the lane still stops Metro and every simulator', { skip }, async () => {
  const setup = prepare({ screens: [SCREENS[1]] });
  const { done } = await launch(setup);
  // A folder where the results' temporary file goes: every write fails.
  while (!existsSync(setup.out)) await new Promise((resolve) => setTimeout(resolve, 10));
  mkdirSync(path.join(setup.out, 'results-ios.json.tmp'));
  const run = await done;
  try {
    assert.equal(run.code, 1);
    assert.match(run.stderr, /ios: cannot write the results: EISDIR/);
    assert.match(run.stderr, /^shoot-ios: EISDIR/m);
    assert.deepEqual(simulators(setup).map((sim) => sim.state), ['Shutdown', 'Shutdown', 'Shutdown']);
    assert.ok(gone(metroPid(setup)), 'Metro is left behind');
    assert.deepEqual(readdirSync(setup.tmp), [], 'temporary files left behind');
  } finally {
    killLeftovers(setup);
  }
});

test('a simulator that does not boot or cannot be made is left out', { skip }, async () => {
  const run = await shoot({
    switches: { createFails: [`${TYPE}iPad-A16`], noBoot: [PHONE] },
    args: ['--boot-timeout-ms', '3000'],
  });
  assert.equal(run.code, 0, run.stderr);
  assertMissing(shotsOf(run, 'ipad'), `cannot create the simulator: Invalid device type: ${TYPE}iPad-A16`);
  assertMissing(shotsOf(run, 'iphone-17'), 'the simulator did not boot in 3 s');
  assertFiles(run, shotsOf(run, 'iphone-duo'));
  assert.equal(run.results.shots.length, 35);
});

// Waits until ready() is true, stops the shooter, and checks how it ended.
async function stopWhen(setup, options, ready) {
  const { child, done } = await launch(setup, options);
  try {
    const until = Date.now() + 60000;
    while (!ready()) {
      assert.ok(Date.now() < until, 'not ready to stop in 60 s');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const stopped = Date.now();
    child.kill('SIGTERM');
    const run = await done;
    assert.equal(run.code, 143, run.stderr);
    assert.ok(Date.now() - stopped < 7000, `took ${Date.now() - stopped} ms to stop`);
    assert.match(run.stderr, /stopped by SIGTERM; kept \d+ screenshots/);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.ok(gone(metroPid(setup)), 'Metro is left behind');
    assert.deepEqual(readdirSync(setup.tmp), [], 'temporary files left behind');
    return run;
  } finally {
    child.kill('SIGKILL');
    killLeftovers(setup);
  }
}

test('SIGTERM keeps the results and leaves no process', { skip }, async () => {
  const setup = prepare();
  await stopWhen(setup, { args: ['--route-wait-ms', '300'] }, () => readResults(setup.out));
  assert.ok(taken(readResults(setup.out).shots) >= 5);
  // From the log, not the fake's state: a call that was under way may write that after the shutdown.
  const lines = calls(setup);
  const booted = new Set(lines.filter((line) => line.startsWith('simctl bootstatus ')).map((line) => line.split(' ')[2]));
  assert.ok(booted.size >= 2);
  for (const udid of booted) {
    const last = (command) => lines.findLastIndex((line) => line.startsWith(`simctl ${command} ${udid}`));
    assert.ok(last('shutdown') > last('bootstatus'), `${udid}:\n${lines.join('\n')}`);
    assert.ok(last('shutdown') > last('openurl'), `${udid}:\n${lines.join('\n')}`);
  }
});

test('SIGTERM in the middle of a screenshot leaves no temporary file', { skip }, async () => {
  const setup = prepare({ passes: [PASSES[0]] });
  const shooting = () => simulators(setup).some((sim) => sim.screenshots === 2);
  await stopWhen(setup, { switches: { hungShots: { [PHONE]: [2] } } }, shooting);
});

test('SIGTERM while the hinge test builds ends the build too', { skip }, async () => {
  const setup = prepare();
  const pidFile = path.join(setup.state, 'build.pid');
  const started = () => existsSync(pidFile) && readFileSync(pidFile, 'utf8') !== '';
  await stopWhen(setup, { switches: { buildHangs: true } }, started);
  assert.ok(gone(Number(readFileSync(pidFile, 'utf8'))), 'xcodebuild is left behind');
  assert.ok(!calls(setup).some((line) => line.startsWith('simctl bootstatus ')));
});
