// One Android emulator: its AVD, its process, and the adb calls the Android lane makes on it. Every call goes
// through proc.mjs with a time limit, so a hung adb or emulator never stops the lane.
import { sleep, withTimeout } from './lane.mjs';
import { pngSize } from './png.mjs';
import { run, start } from './proc.mjs';

export const SYSTEM_IMAGE = 'system-images;android-35;google_apis;x86_64';
export const EXPO_GO = 'host.exp.exponent';
export const ADB_TIMEOUT_MS = 15000;

const AVD_TIMEOUT_MS = 60000;
const INSTALL_TIMEOUT_MS = 180000;
const SCREENCAP_TIMEOUT_MS = 20000;
const QUICK_TIMEOUT_MS = 5000;
const BOOT_POLL_MS = 2000;
const UI_DUMP_FILE = '/sdcard/u.xml';
const UI_DUMP_TRIES = 3;
const UI_DUMP_RETRY_MS = 1000;

// The pass's numbers are portrait; a landscape pass swaps them.
export function displaySize(pass) {
  return pass.orientation === 'landscape'
    ? { width: pass.height, height: pass.width }
    : { width: pass.width, height: pass.height };
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => XML_ENTITIES[name]);

// The nodes of a uiautomator dump, each as its attributes (text, resource-id, package, bounds, ...).
export function uiNodes(xml) {
  return [...String(xml).matchAll(/<node\b[^>]*>/g)].map(([tag]) => {
    const attributes = {};
    for (const [, name, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) attributes[name] = unescapeXml(value);
    return attributes;
  });
}

// The centre of the first node of a uiautomator dump (its text, or its nodes from uiNodes) whose text or
// resource-id is the given value.
export function tapTarget(dump, { text, resourceId } = {}) {
  for (const attributes of Array.isArray(dump) ? dump : uiNodes(dump)) {
    const matches =
      (text !== undefined && attributes.text === text) ||
      (resourceId !== undefined && attributes['resource-id'] === resourceId);
    if (!matches) continue;
    const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attributes.bounds ?? '');
    if (!bounds) continue;
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
    return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
  }
  return null;
}

const firstLine = (text) => String(text).trim().split('\n')[0].trim();

// Creates the AVD shots<port> (one AVD per emulator: instances of one AVD die when started together) and
// starts the emulator on <port>, its output appended to logFile. Rejects when the AVD cannot be created.
export async function createEmulator({ port, logFile, tools, adbTimeoutMs = ADB_TIMEOUT_MS }) {
  const avd = `shots${port}`;
  const created = await run(tools.avdmanager, ['create', 'avd', '-n', avd, '-k', SYSTEM_IMAGE, '-d', 'pixel_6'], {
    timeoutMs: AVD_TIMEOUT_MS,
    input: 'no\n', // "Do you wish to create a custom hardware profile?"
  });
  if (created.timedOut) throw new Error(`the AVD ${avd} could not be created: avdmanager timed out`);
  if (created.code !== 0) {
    const reason = firstLine(created.stderr) || firstLine(created.stdout) || `exit code ${created.code}`;
    throw new Error(`the AVD ${avd} could not be created: ${reason}`);
  }

  const child = start(
    tools.emulator,
    [
      '-avd', avd, '-port', String(port), '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot',
      '-gpu', 'swiftshader_indirect', '-memory', '3072', '-cores', '4',
    ],
    { logFile },
  );
  let exited = false;
  child.exited.then(() => {
    exited = true;
  });

  const serial = `emulator-${port}`;
  const quickMs = Math.min(QUICK_TIMEOUT_MS, adbTimeoutMs);

  const adb = (args, { timeoutMs = adbTimeoutMs } = {}) => run(tools.adb, ['-s', serial, ...args], { timeoutMs });

  // An adb call that must succeed: rejects naming its first two words.
  async function checked(args, words, opts) {
    const result = await adb(args, opts);
    const name = `adb ${words.slice(0, 2).join(' ')}`;
    if (result.timedOut) throw new Error(`${name} timed out`);
    if (result.code !== 0) {
      throw new Error(`${name} failed: ${firstLine(result.stderr) || `exit code ${result.code}`}`);
    }
    return result.stdout;
  }

  const emulator = {
    serial,
    port,
    adb,

    async shell(command, opts) {
      return (await checked(['shell', ...command], command, opts)).toString().trim();
    },

    async waitForBoot(timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (exited) throw new Error('the emulator exited');
        const left = deadline - Date.now();
        if (left <= 0) break;
        const booted = await emulator
          .shell(['getprop', 'sys.boot_completed'], { timeoutMs: Math.min(adbTimeoutMs, left) })
          .catch(() => ''); // "device offline" or "not found" until adb sees it
        if (booted === '1') return;
        if (exited) throw new Error('the emulator exited');
        await sleep(Math.min(BOOT_POLL_MS, Math.max(0, deadline - Date.now())));
      }
      throw new Error(`the emulator did not boot in ${Math.round(timeoutMs / 1000)} s`);
    },

    async alive() {
      if (exited) return false;
      const booted = await emulator.shell(['getprop', 'sys.boot_completed'], { timeoutMs: quickMs }).catch(() => '');
      return booted === '1' && !exited;
    },

    async install(apkFile) {
      const result = await adb(['install', '-r', apkFile], { timeoutMs: INSTALL_TIMEOUT_MS });
      if (result.timedOut) throw new Error('adb install timed out');
      const stdout = result.stdout.toString();
      if (!stdout.includes('Success')) {
        throw new Error(`adb install failed: ${firstLine(result.stderr) || firstLine(stdout) || `exit code ${result.code}`}`);
      }
    },

    // The rotation pin every time: without it the display keeps a rotation an earlier pass caused and every
    // shot comes out swapped.
    async setDisplay({ width, height, density }) {
      await emulator.shell(['wm', 'size', `${width}x${height}`]);
      await emulator.shell(['wm', 'density', String(density)]);
      await emulator.shell(['wm', 'user-rotation', 'lock', '0']);
    },

    // The device's shell parses the line again: the address goes in single quotes, as one argument.
    async openUrl(url) {
      if (String(url).includes("'")) throw new Error('the address has a quote');
      await emulator.shell(['am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, EXPO_GO]);
    },

    // pidof exits 1 when nothing runs, so its exit code is no failure here.
    async appRunning() {
      const result = await adb(['shell', 'pidof', EXPO_GO]);
      if (result.timedOut) throw new Error('adb pidof timed out');
      return result.stdout.toString().trim() !== '';
    },

    // uiautomator can answer "ERROR: could not get idle state.", exit 0 and write no file, and `exec-out`
    // passes no exit code: so the old dump goes first, the dump must say it dumped, and what comes back must
    // be a hierarchy. A few tries, then the reason.
    async uiDump() {
      let said = '';
      for (let attempt = 1; attempt <= UI_DUMP_TRIES; attempt += 1) {
        if (attempt > 1) await sleep(UI_DUMP_RETRY_MS);
        await emulator.shell(['rm', '-f', UI_DUMP_FILE]);
        const dump = await adb(['shell', 'uiautomator', 'dump', UI_DUMP_FILE]);
        if (dump.timedOut) throw new Error('adb uiautomator dump timed out');
        said = firstLine(dump.stdout) || firstLine(dump.stderr) || `exit code ${dump.code}`;
        if (dump.code !== 0 || !dump.stdout.toString().includes('dumped to')) continue;
        const xml = (await checked(['exec-out', 'cat', UI_DUMP_FILE], ['exec-out', 'cat'])).toString();
        if (xml.includes('<hierarchy')) return xml;
        said = firstLine(xml) || 'the dump is empty';
      }
      throw new Error(`uiautomator dump failed: ${said}`);
    },

    async tap(x, y) {
      await emulator.shell(['input', 'tap', String(Math.round(x)), String(Math.round(y))]);
    },

    async screencap() {
      const data = await checked(['exec-out', 'screencap', '-p'], ['screencap', '-p'], {
        timeoutMs: SCREENCAP_TIMEOUT_MS,
      });
      if (!pngSize(data)) throw new Error(`the screenshot is not a PNG (${data.length} bytes)`);
      return data;
    },

    // Asks the emulator to quit and kills its process group at the same moment: a hung adb does not delay
    // the kill. Waits for both (each has its limit). Never rejects.
    async kill() {
      const asked = adb(['emu', 'kill'], { timeoutMs: quickMs }).catch(() => {});
      child.stop();
      await Promise.all([asked, withTimeout(child.exited, QUICK_TIMEOUT_MS).catch(() => {})]);
    },
  };
  return emulator;
}
