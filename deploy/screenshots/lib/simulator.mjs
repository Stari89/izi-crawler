// One iOS simulator and the simctl calls the iOS lane makes on it. Every call goes through proc.mjs with a
// time limit, so a hung simctl or simulator never stops the lane.
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pngSize } from './png.mjs';
import { run } from './proc.mjs';
import { temporaryFolder } from './shooter.mjs';

export const EXPO_GO = 'host.exp.Exponent';
export const RUNTIME = 'com.apple.CoreSimulator.SimRuntime.iOS-27-3';
export const SIMCTL_TIMEOUT_MS = 20000;
export const NAME_PREFIX = 'izi-shots-';

// backboardd's raw orientations.
export const ROTATION = { portrait: 1, landscape: 4 };

const INSTALL_TIMEOUT_MS = 180000;
const ALIVE_TIMEOUT_MS = 5000;
// A shutdown gets this many times a call's limit: shutting down a guest that no longer answers took about 34 s on
// the Mac (measured with its launchd_sim stopped), and the boot that cures it needs the shutdown first.
const SHUTDOWN_LIMITS = 3;
// A guest that answers does so in well under a second; one that hangs never does. Between them there is room for a
// simulator that is still busy after its boot, since giving up on it costs another boot.
const ANSWER_TIMEOUT_MS = 10000;
const ORIENTATION = 'com.apple.backboardd.rawOrientation';
// The approval that "Open in Expo Go?" would otherwise ask for at the first openurl.
const SCHEME_APPROVAL = [
  'defaults', 'write', 'com.apple.launchservices.schemeapproval',
  'com.apple.CoreSimulator.CoreSimulatorBridge-->exp', '-string', EXPO_GO,
];
// Expo Go's preferences that say its developer-menu sheet has been seen.
const PREFERENCES = 'Library/Preferences';
const PLIST = `${EXPO_GO}.plist`;
const ONBOARDING_KEYS = ['EXDevMenuIsOnboardingFinished', 'ExpoGoOnboardingFinished'];

export const simulatorName = (deviceType) => `${NAME_PREFIX}${deviceType.split('.').pop()}`;

// A simctl error opens with "An error was encountered processing the command (domain=..., code=N):"; what went
// wrong is in the last line.
const ERROR_CODE = /\(domain=([\w.]+), code=(-?\d+)\)/;

// `what` (what failed) with that code and that line. A one-line error is kept as it is.
function failure(what, { stderr, code }) {
  const lines = String(stderr).split('\n').map((line) => line.trim()).filter(Boolean);
  const found = lines.length > 1 ? ERROR_CODE.exec(lines[0]) : null;
  return `${what}${found ? ` (${found[1]} ${found[2]})` : ''}: ${lines.at(-1) ?? `exit code ${code}`}`;
}

// A simctl or plutil call that did not end in its time.
export class CallTimedOut extends Error {}

// A result that must be a success: throws naming the call.
function must(result, name) {
  if (result.timedOut) throw new CallTimedOut(`${name} timed out`);
  if (result.code !== 0) throw new Error(failure(`${name} failed`, result));
  return result;
}

// Where screenshots go on their way: one folder for the process, removed on its every exit, a signal's included.
let shotFolder;
let shotCount = 0;
function newShotFile() {
  shotFolder ??= temporaryFolder('simulator-shot-');
  shotCount += 1;
  return path.join(shotFolder, `${shotCount}.png`);
}

// All devices of `simctl list devices -j`, of every runtime.
async function listDevices(tools, timeoutMs) {
  const result = must(await run(tools.xcrun, ['simctl', 'list', 'devices', '-j'], { timeoutMs }), 'simctl list');
  return Object.values(JSON.parse(result.stdout.toString()).devices).flat();
}

// The lane's simulator of this device type, made when it is not there.
export async function findOrCreate({ deviceType, tools, simctlTimeoutMs = SIMCTL_TIMEOUT_MS }) {
  const name = simulatorName(deviceType);
  const found = (await listDevices(tools, simctlTimeoutMs)).find(
    (device) => device.name === name && device.deviceTypeIdentifier === deviceType && device.isAvailable,
  );
  if (found) return simulator({ udid: found.udid, name, created: false, tools, simctlTimeoutMs });

  const made = await run(tools.xcrun, ['simctl', 'create', name, deviceType, RUNTIME], { timeoutMs: simctlTimeoutMs });
  const udid = made.stdout.toString().trim();
  if (made.timedOut || made.code !== 0 || !/^[0-9A-F-]{36}$/.test(udid)) {
    const what = 'cannot create the simulator';
    throw new Error(made.timedOut ? `${what}: simctl create timed out` : failure(what, made));
  }
  return simulator({ udid, name, created: true, tools, simctlTimeoutMs });
}

function simulator({ udid, name, created, tools, simctlTimeoutMs }) {
  const simctl = (args, { timeoutMs = simctlTimeoutMs } = {}) => run(tools.xcrun, ['simctl', ...args], { timeoutMs });
  const call = async (args, opts) => must(await simctl(args, opts), `simctl ${args[0]}`);
  const output = async (args) => (await call(args)).stdout.toString().trim();

  const plutil = async (args) =>
    must(await run(tools.plutil, args, { timeoutMs: simctlTimeoutMs }), `plutil ${args[0]}`);

  // Shutting down a simulator that is shut down is a success.
  async function stop() {
    const result = await simctl(['shutdown', udid], { timeoutMs: SHUTDOWN_LIMITS * simctlTimeoutMs });
    if (/current state: Shutdown/.test(result.stderr)) return { ...result, code: 0 };
    return result;
  }

  async function isShutDown() {
    const device = (await listDevices(tools, simctlTimeoutMs)).find((one) => one.udid === udid);
    return device?.state === 'Shutdown';
  }

  const api = {
    udid,
    name,
    created,
    simctl,
    call,

    // Returns when the boot has finished; the screen may still show the Apple logo for a moment.
    async boot(timeoutMs) {
      const result = await simctl(['bootstatus', udid, '-b'], { timeoutMs });
      if (result.timedOut) throw new Error(`the simulator did not boot in ${Math.round(timeoutMs / 1000)} s`);
      must(result, 'simctl bootstatus');
    },

    // Rejects when the system inside does not answer: after a boot it can open an address and give a picture and
    // still hang on every spawn. Reads a notification's state, with the tool rotate() uses, and changes nothing.
    async mustAnswer() {
      await call(['spawn', udid, 'notifyutil', '-g', ORIENTATION], { timeoutMs: Math.min(ANSWER_TIMEOUT_MS, simctlTimeoutMs) });
    },

    // null when it is shut down, else why not. Never rejects.
    async shutdown() {
      try {
        must(await stop(), 'simctl shutdown');
        return null;
      } catch (error) {
        return error.message;
      }
    },

    // On a booted simulator. The version is the caller's to compare with expoGoVersion().
    async installExpoGo(appDir) {
      await call(['install', udid, appDir], { timeoutMs: INSTALL_TIMEOUT_MS });
      await call(['spawn', udid, ...SCHEME_APPROVAL]);
    },

    // The installed Expo Go's version, on a booted simulator; null when it is not installed (simctl then ends
    // with ENOENT) or has no readable version. Any other failure is the simulator's, and throws.
    async expoGoVersion() {
      const found = await simctl(['get_app_container', udid, EXPO_GO, 'app']);
      if (found.code === 2 || /No such file or directory/.test(found.stderr)) return null;
      must(found, 'simctl get_app_container');
      const info = path.join(found.stdout.toString().trim(), 'Info.plist');
      const read = await run(tools.plutil, ['-extract', 'CFBundleShortVersionString', 'raw', info], {
        timeoutMs: simctlTimeoutMs,
      });
      if (read.timedOut) throw new CallTimedOut('plutil -extract timed out');
      return read.code === 0 ? read.stdout.toString().trim() : null;
    },

    // Stores "onboarding done" so Expo Go's developer-menu sheet does not come up. Called on a booted
    // simulator (only there is the data folder's path to be had), it leaves it SHUT DOWN: the caller boots.
    // The file is written while it is shut down; a booted one's preferences daemon writes its own copy back.
    async presetExpoGo() {
      const data = await output(['get_app_container', udid, EXPO_GO, 'data']);
      // An empty or relative answer must not become a path to write to.
      if (!path.isAbsolute(data)) throw new Error('simctl get_app_container gave no data folder');
      must(await stop(), 'simctl shutdown');
      const folder = path.join(data, PREFERENCES);
      mkdirSync(folder, { recursive: true });
      const plist = path.join(folder, PLIST);
      if (!existsSync(plist)) await plutil(['-create', 'binary1', plist]);
      for (const key of ONBOARDING_KEYS) await plutil(['-replace', key, '-bool', 'true', plist]);
    },

    // No shell reads the address, so it needs no quoting; a quote is still refused, as on Android.
    async openUrl(url) {
      if (/['"]/.test(String(url))) throw new Error('the address has a quote');
      await call(['openurl', udid, String(url)]);
    },

    async terminateExpoGo() {
      const result = await simctl(['terminate', udid, EXPO_GO]);
      if (result.code === 0 || /found nothing to terminate/.test(result.stderr)) return;
      // Nothing runs on a simulator that is shut down. What simctl says then is not measured: its state is.
      if (!result.timedOut && (await isShutDown())) return;
      must(result, 'simctl terminate');
    },

    async rotate(orientation) {
      if (!Object.hasOwn(ROTATION, orientation)) throw new Error(`unknown orientation ${orientation}`);
      await call(['spawn', udid, 'notifyutil', '-s', ORIENTATION, String(ROTATION[orientation])]);
      await call(['spawn', udid, 'notifyutil', '-p', ORIENTATION]);
    },

    // A PNG of the screen; `display` picks one of a folding device's two. simctl writes only to a file (`-`
    // would be a file of that name).
    async screenshot(display) {
      const file = newShotFile();
      try {
        const which = display === undefined ? [] : [`--display=${display}`];
        await call(['io', udid, 'screenshot', ...which, '--type=png', file]);
        const data = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
        if (!pngSize(data)) throw new Error(`the screenshot is not a PNG (${data.length} bytes)`);
        return data;
      } finally {
        rmSync(file, { force: true });
      }
    },

    // Whether the simulator is still booted and simctl still answers. Never rejects.
    async alive() {
      try {
        const devices = await listDevices(tools, Math.min(ALIVE_TIMEOUT_MS, simctlTimeoutMs));
        return devices.some((device) => device.udid === udid && device.state === 'Booted');
      } catch {
        return false;
      }
    },
  };
  return api;
}
