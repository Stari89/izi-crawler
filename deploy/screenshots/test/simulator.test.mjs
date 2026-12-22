import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { looksLikeIosSheet, pngSize } from '../lib/png.mjs';
import { run, tools } from '../lib/proc.mjs';
import { EXPO_GO, RUNTIME, ROTATION, findOrCreate, simulatorName } from '../lib/simulator.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

const fake = (name) => fileURLToPath(new URL(`./fixtures/fake-ios/${name}`, import.meta.url));
const FAKE_TOOLS = tools({ IZI_XCRUN: fake('xcrun'), IZI_PLUTIL: fake('plutil'), IZI_XCODEBUILD: fake('xcodebuild') });
const PHONE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17';
const DUO = 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo';
const APP_URL = 'exp://127.0.0.1:8081?__expo_disable_fab=1';
const PLIST = 'Library/Preferences/host.exp.Exponent.plist';

// A fresh fake Mac, with an Expo Go client folder. The fakes inherit the environment.
function fakeMac(switches = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'simulator-'));
  const app = path.join(dir, 'Exponent-58.0.9.app');
  mkdirSync(app);
  writeFileSync(path.join(app, 'Info.plist'), JSON.stringify({ CFBundleShortVersionString: '58.0.9' }));
  process.env.FAKE_IOS_STATE = dir;
  process.env.FAKE_IOS = JSON.stringify(switches);
  const log = path.join(dir, 'calls.log');
  return {
    dir,
    app,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    add(sim) {
      const full = {
        udid: '00000000-0000-0000-0000-000000000001',
        name: simulatorName(sim.deviceType),
        runtime: RUNTIME,
        state: 'Shutdown',
        orientation: 1,
        hinge: 'closed',
        screenshots: 0,
        ...sim,
      };
      writeFileSync(path.join(dir, `sim-${full.udid}.json`), JSON.stringify(full));
      return full;
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function withMac(switches, work) {
  const mac = fakeMac(switches);
  try {
    await work(mac);
  } finally {
    mac.remove();
  }
}

// A booted simulator with Expo Go installed.
async function ready(mac, options = {}) {
  const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS, ...options });
  await simulator.boot(10000);
  await simulator.installExpoGo(mac.app, '58.0.9');
  return simulator;
}

// The fakes, with one simctl command that always fails with 'busy'.
function failingXcrun(mac, command) {
  const xcrun = path.join(mac.dir, 'xcrun');
  writeFileSync(
    xcrun,
    `#!/bin/sh\nif [ "$2" = ${command} ]; then echo 'busy' >&2; exit 1; fi\nexec '${FAKE_TOOLS.xcrun}' "$@"\n`,
    { mode: 0o755 },
  );
  return { ...FAKE_TOOLS, xcrun };
}

test('the simulator is named after its device type', () => {
  assert.equal(simulatorName(DUO), 'izi-shots-iPhone-Duo');
});

test('finds its simulator by name and device type', { skip }, () =>
  withMac({}, async (mac) => {
    const there = mac.add({ deviceType: PHONE });
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    assert.equal(simulator.udid, there.udid);
    assert.equal(simulator.name, 'izi-shots-iPhone-17');
    assert.equal(simulator.created, false);
    assert.deepEqual(mac.calls(), ['simctl list devices -j']);
  }));

test('creates the simulator when it is missing', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    assert.equal(simulator.created, true);
    assert.match(simulator.udid, /^[0-9A-F-]{36}$/);
    assert.equal(mac.calls()[1], `simctl create izi-shots-iPhone-17 ${PHONE} ${RUNTIME}`);
  }));

test('a simulator of the same name and another device type is not used', { skip }, () =>
  withMac({}, async (mac) => {
    const other = mac.add({ deviceType: DUO, name: 'izi-shots-iPhone-17' });
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    assert.equal(simulator.created, true);
    assert.notEqual(simulator.udid, other.udid);
  }));

test('a simulator that cannot be created says why', { skip }, () =>
  withMac({ createFails: [PHONE] }, async () => {
    await assert.rejects(findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS }), {
      message: `cannot create the simulator: Invalid device type: ${PHONE}`,
    });
  }));

test('a simulator that does not boot says so', { skip }, () =>
  withMac({ noBoot: ['izi-shots-iPhone-17'] }, async () => {
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    await assert.rejects(simulator.boot(1000), { message: 'the simulator did not boot in 1 s' });
  }));

test('installs Expo Go, approves its scheme and reads its version', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    await simulator.boot(10000);
    assert.equal(await simulator.expoGoVersion(), null);
    await simulator.installExpoGo(mac.app, '58.0.9');
    assert.equal(await simulator.expoGoVersion(), '58.0.9');
    assert.ok(
      mac.calls().includes(
        `simctl spawn ${simulator.udid} defaults write com.apple.launchservices.schemeapproval ` +
          `com.apple.CoreSimulator.CoreSimulatorBridge-->exp -string ${EXPO_GO}`,
      ),
    );
  }));

test('a simulator that does not answer is not one without Expo Go', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    const busy = await findOrCreate({ deviceType: PHONE, tools: failingXcrun(mac, 'get_app_container') });
    await assert.rejects(busy.expoGoVersion(), { message: 'simctl get_app_container failed: busy' });
    await simulator.shutdown();
    await assert.rejects(simulator.expoGoVersion(), /simctl get_app_container failed: .*Connection interrupted/);
  }));

test('presets Expo Go only with the simulator shut down', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    await simulator.presetExpoGo();
    const calls = mac.calls();
    const shutdown = calls.indexOf(`simctl shutdown ${simulator.udid}`);
    const writes = calls.flatMap((line, at) => (line.startsWith('plutil -') ? [at] : []));
    assert.equal(writes.length, 3);
    assert.ok(shutdown > 0 && writes.every((at) => at > shutdown), calls.join('\n'));
    assert.ok(calls[writes[0]].startsWith('plutil -create binary1 '));
    assert.ok(calls[writes[0]].endsWith(PLIST));
    assert.ok(!calls.slice(shutdown).some((line) => line.startsWith('simctl bootstatus')), 'the caller boots');

    await simulator.boot(10000);
    await simulator.openUrl(APP_URL);
    assert.equal(await looksLikeIosSheet(await simulator.screenshot()), false);

    // Again, on a plist that is there: no second create.
    await simulator.presetExpoGo();
    assert.equal(mac.calls().filter((line) => line.startsWith('plutil -create')).length, 1);
  }));

test('a preset on a booted simulator would not hold', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    const container = (await simulator.call(['get_app_container', simulator.udid, EXPO_GO, 'data'])).stdout.toString();
    const plist = path.join(container.trim(), PLIST);
    mkdirSync(path.dirname(plist), { recursive: true });
    for (const args of [
      ['-create', 'binary1', plist],
      ['-replace', 'EXDevMenuIsOnboardingFinished', '-bool', 'true', plist],
      ['-replace', 'ExpoGoOnboardingFinished', '-bool', 'true', plist],
    ]) {
      assert.equal((await run(FAKE_TOOLS.plutil, args, { timeoutMs: 5000 })).code, 0);
    }
    await simulator.openUrl(APP_URL);
    assert.equal(await looksLikeIosSheet(await simulator.screenshot()), true);
  }));

test('a shutdown of a simulator that is shut down is no error', { skip }, () =>
  withMac({}, async () => {
    const simulator = await findOrCreate({ deviceType: PHONE, tools: FAKE_TOOLS });
    assert.equal(await simulator.shutdown(), null);
    assert.equal(await simulator.shutdown(), null);
  }));

test('terminating an app that does not run is no error', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    await simulator.terminateExpoGo();
    await simulator.openUrl(APP_URL);
    await simulator.terminateExpoGo();
  }));

test('terminating on a simulator that is shut down is no error', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    await simulator.openUrl(APP_URL);
    await simulator.shutdown();
    await simulator.terminateExpoGo();
  }));

test('a terminate that fails on a booted simulator rejects', { skip }, () =>
  withMac({}, async (mac) => {
    await ready(mac);
    const simulator = await findOrCreate({ deviceType: PHONE, tools: failingXcrun(mac, 'terminate') });
    await assert.rejects(simulator.terminateExpoGo(), { message: 'simctl terminate failed: busy' });
  }));

test('rotates with the set and the post', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    assert.deepEqual(ROTATION, { portrait: 1, landscape: 4 });
    await simulator.rotate('landscape');
    assert.deepEqual(mac.calls().slice(-2), [
      `simctl spawn ${simulator.udid} notifyutil -s com.apple.backboardd.rawOrientation 4`,
      `simctl spawn ${simulator.udid} notifyutil -p com.apple.backboardd.rawOrientation`,
    ]);
    assert.deepEqual(pngSize(await simulator.screenshot()), { width: 2622, height: 1206 });
    await simulator.rotate('portrait');
    assert.deepEqual(pngSize(await simulator.screenshot()), { width: 1206, height: 2622 });
    await assert.rejects(simulator.rotate('sideways'), /orientation/);
  }));

test('whether the guest answers is asked with a call that changes nothing', { skip }, () =>
  withMac({ hungBoots: { 'izi-shots-iPhone-17': { boots: [2], calls: ['spawn'] } } }, async (mac) => {
    const simulator = await ready(mac, { simctlTimeoutMs: 2000 });
    await simulator.mustAnswer();
    assert.equal(mac.calls().at(-1), `simctl spawn ${simulator.udid} notifyutil -g com.apple.backboardd.rawOrientation`);
    await simulator.shutdown();
    await assert.rejects(simulator.mustAnswer(), /simctl spawn failed: .*Connection interrupted/);
    await simulator.boot(10000);
    await assert.rejects(simulator.mustAnswer(), { message: 'simctl spawn timed out' });
  }));

test('the screenshot of a display names it, and leaves no file', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await findOrCreate({ deviceType: DUO, tools: FAKE_TOOLS });
    await simulator.boot(10000);
    const picture = await simulator.screenshot(3);
    assert.deepEqual(pngSize(picture), { width: 2007, height: 2853 });
    assert.equal((await sharp(picture).stats()).channels[0].max, 0); // closed: the inner display is black
    assert.match(mac.calls().at(-1), new RegExp(`^simctl io ${simulator.udid} screenshot --display=3 --type=png /`));
    await simulator.screenshot();
    assert.doesNotMatch(mac.calls().at(-1), /--display/);
    // One folder for the whole process (the shooter's SIGTERM tests check that it goes), and nothing in it.
    const folder = path.dirname(mac.calls().at(-1).split(' ').at(-1));
    assert.match(path.basename(folder), /^simulator-shot-/);
    assert.deepEqual(readdirSync(folder), []);
  }));

test('a simctl call that hangs rejects as timed out', { skip }, () =>
  withMac({ hangAfter: { 'izi-shots-iPhone-17': 1 } }, async (mac) => {
    const simulator = await ready(mac, { simctlTimeoutMs: 1000 });
    assert.equal(await simulator.alive(), true);
    await simulator.screenshot();
    const began = Date.now();
    await assert.rejects(simulator.screenshot(), { message: 'simctl io timed out' });
    assert.equal(await simulator.alive(), false);
    assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
    assert.equal(await simulator.shutdown(), 'simctl shutdown timed out'); // hangs too, and still does not reject
  }));

test('a shutdown gets longer than one call: a guest that hangs is slow to go', { skip }, () =>
  withMac({ slowShutdownMs: { 'izi-shots-iPhone-17': 1500 } }, async (mac) => {
    const simulator = await ready(mac, { simctlTimeoutMs: 1000 });
    const began = Date.now();
    assert.ok(!(await simulator.shutdown()), 'the shutdown was given up');
    assert.ok(Date.now() - began >= 1500, `took ${Date.now() - began} ms`);
    assert.equal(await simulator.alive(), false);
  }));

test('a preset whose shutdown fails writes nothing', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac, { simctlTimeoutMs: 2000 });
    const stuck = await findOrCreate({ deviceType: PHONE, tools: failingXcrun(mac, 'shutdown') });
    assert.equal(stuck.udid, simulator.udid);
    await assert.rejects(stuck.presetExpoGo(), { message: 'simctl shutdown failed: busy' });
    assert.ok(!mac.calls().some((line) => line.startsWith('plutil -')));
  }));

test('a failed call names the code and the last line simctl says', { skip }, () =>
  withMac({ openFails: { 'izi-shots-iPhone-17': 1 } }, async (mac) => {
    const simulator = await ready(mac);
    await assert.rejects(simulator.openUrl(APP_URL), {
      message: 'simctl openurl failed (NSPOSIXErrorDomain 60): Operation timed out',
    });
    await simulator.openUrl(APP_URL);
  }));

test('openUrl refuses a quote', { skip }, () =>
  withMac({}, async (mac) => {
    const simulator = await ready(mac);
    const before = mac.calls().length;
    await assert.rejects(simulator.openUrl("exp://x/--/a'b"), { message: 'the address has a quote' });
    await assert.rejects(simulator.openUrl('exp://x/--/a"b'), { message: 'the address has a quote' });
    assert.equal(mac.calls().length, before);
  }));
