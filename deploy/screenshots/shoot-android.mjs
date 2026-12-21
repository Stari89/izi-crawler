// Shoots the plan's Android passes in emulators: Metro serves the branch's app to Expo Go in each emulator.
// Usage: node shoot-android.mjs --plan <plan.json> --expo-go <expo-go.json> --expo-go-dir <dir> --project <dir>
//          --out <dir> [--emulators 3] [--metro-port 8081] [--route-wait-ms 3000] [--settle-ms 3000]
//          [--cold-wait-ms 30000] [--launch-gap-ms 4000] [--boot-timeout-ms 240000] [--adb-timeout-ms 15000]
//          [--screen-timeout-ms 30000] [--pass-timeout-ms 600000]
// <project> is the root of the branch's copy (with node_modules); Metro runs in <project>/apps/mobile.
// <out> must not exist yet. Writes <out>/android/<passId>/<slug>.png and <out>/results-android.json, rewritten
// after every pass. Exits 0 when at least one screenshot was taken, 1 when none was, 143 or 130 on SIGTERM or
// SIGINT (the results written first, Metro and the emulators killed).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { EXPO_GO, createEmulator, displaySize, tapTarget, uiNodes } from './lib/emulator.mjs';
import { createResults, onStop, shortReason, shotFile, sleep, withTimeout } from './lib/lane.mjs';
import { WELCOME_DISTANCE, distance, pngSize, thumbnail } from './lib/png.mjs';
import { start, tools } from './lib/proc.mjs';
import { PARENT, orderScreens, routeToOpen, safeRoute } from './lib/routes.mjs';

// Fixed literals, never taken from the branch or the caller's environment: rotation unlocked, example data,
// and a manifest whose bundle address the emulator reaches (its 10.0.2.2 is the container's loopback).
const METRO_ENV = {
  CI: '1',
  EXPO_OFFLINE: '1',
  IZI_SCREENSHOTS: '1',
  EXPO_PUBLIC_FIXTURES: '1',
  REACT_NATIVE_PACKAGER_HOSTNAME: '10.0.2.2',
};
const HOST = '10.0.2.2';
const FIRST_PORT = 5554;
const METRO_READY_MS = 120000;
const METRO_POLL_MS = 1000;
const METRO_LOG_LINES = 40;
const EMULATOR_LOG_LINES = 20;
const DIALOG_TAPS = 3;
const DIALOG_WAIT_MS = 800;
const EXPO_GO_FILE = /^Expo-Go-\d+\.\d+\.\d+\.apk$/;
// Expo Go's developer-menu sheet: its own text ("This is the developer menu...") and the Continue button after
// it. The app has Continue buttons of its own, so only a Continue that follows that text is tapped.
const CONTINUE = { text: 'Continue' };
const DEV_MENU_TEXT = /developer menu/i;
function sheetButton(xml) {
  const nodes = uiNodes(xml);
  const at = nodes.findIndex((node) => node.package === EXPO_GO && DEV_MENU_TEXT.test(node.text ?? ''));
  return at === -1 ? null : tapTarget(nodes.slice(at + 1), CONTINUE);
}
const NOT_RESPONDING = { resourceId: 'android:id/aerr_wait' }; // "... isn't responding": Wait

class UsageError extends Error {}
const usage = (message) => {
  throw new UsageError(message);
};

// Thrown by a check once its time limit has passed or the lane is stopping.
class OutOfTime extends Error {}

// Runs work(check) under a limit. When the limit passes, check() throws from then on, so the work stops at
// its next step; the work is awaited to its end (every step is an adb call with its own limit) before the
// timeout is thrown, so nothing it still does overlaps what comes next on the same emulator.
async function bounded(ms, work, outerCheck) {
  let over = false;
  const check = () => {
    outerCheck();
    if (over) throw new OutOfTime('stopped');
  };
  const running = work(check);
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => {
      over = true;
      reject(new OutOfTime(`timed out after ${Math.round(ms / 1000)} s`));
    }, ms);
  });
  try {
    return await Promise.race([running, limit]);
  } catch (error) {
    if (over) await running.catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function readOptions() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        plan: { type: 'string' },
        'expo-go': { type: 'string' },
        'expo-go-dir': { type: 'string' },
        project: { type: 'string' },
        out: { type: 'string' },
        emulators: { type: 'string', default: '3' },
        'metro-port': { type: 'string', default: '8081' },
        'route-wait-ms': { type: 'string', default: '3000' },
        'settle-ms': { type: 'string', default: '3000' },
        'cold-wait-ms': { type: 'string', default: '30000' },
        'launch-gap-ms': { type: 'string', default: '4000' },
        'boot-timeout-ms': { type: 'string', default: '240000' },
        'adb-timeout-ms': { type: 'string', default: '15000' },
        'screen-timeout-ms': { type: 'string', default: '30000' },
        'pass-timeout-ms': { type: 'string', default: '600000' },
      },
    }));
  } catch (error) {
    usage(error.message);
  }
  for (const name of ['plan', 'expo-go', 'expo-go-dir', 'project', 'out']) {
    if (!values[name]) usage(`missing --${name}`);
  }
  const number = (name, min, max = Number.MAX_SAFE_INTEGER) => {
    const value = Number(values[name]);
    if (!Number.isInteger(value) || value < min || value > max) {
      usage(`--${name} must be a whole number from ${min}${max < Number.MAX_SAFE_INTEGER ? ` to ${max}` : ''}`);
    }
    return value;
  };
  return {
    plan: values.plan,
    expoGo: values['expo-go'],
    expoGoDir: values['expo-go-dir'],
    project: values.project,
    out: values.out,
    emulators: number('emulators', 1, 16),
    metroPort: number('metro-port', 1, 65535),
    routeWaitMs: number('route-wait-ms', 0),
    settleMs: number('settle-ms', 0),
    coldWaitMs: number('cold-wait-ms', 0),
    launchGapMs: number('launch-gap-ms', 0),
    bootTimeoutMs: number('boot-timeout-ms', 1),
    adbTimeoutMs: number('adb-timeout-ms', 1),
    screenTimeoutMs: number('screen-timeout-ms', 1),
    passTimeoutMs: number('pass-timeout-ms', 1),
  };
}

function readJson(file, what) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return usage(`cannot read ${what} ${file}: ${shortReason(error)}`);
  }
}

// The APK the fetcher chose: a plain Expo Go file name, present in the cache folder.
function expoGoApk(options) {
  const { file } = readJson(options.expoGo, 'the Expo Go file') ?? {};
  if (typeof file !== 'string' || !EXPO_GO_FILE.test(file)) {
    usage(`${options.expoGo} does not name an Expo Go APK: ${JSON.stringify(file)}`);
  }
  const apk = path.resolve(options.expoGoDir, file);
  if (!existsSync(apk) || !statSync(apk).isFile()) usage(`${apk} does not exist`);
  return apk;
}

function tail(file, lines) {
  try {
    return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n');
  } catch {
    return '(no log)';
  }
}

async function metroReady(port, metro) {
  let exited = false;
  metro.exited.then(() => {
    exited = true;
  });
  const deadline = Date.now() + METRO_READY_MS;
  while (!exited && Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(METRO_POLL_MS) });
      if ((await response.text()).includes('running')) return true;
    } catch {
      // not listening yet
    }
    if (!exited) await sleep(METRO_POLL_MS);
  }
  return false;
}

const sameSize = (a, b) => a.width === b.width && a.height === b.height;
const sizeText = ({ width, height }) => `${width}x${height}`;

async function main() {
  const options = readOptions();
  const plan = readJson(options.plan, 'the plan');
  const screens = plan.screens ?? [];
  const passes = (plan.passes ?? []).filter((pass) => pass.platform === 'android');
  if (passes.length === 0) usage('the plan has no Android pass');
  const apk = expoGoApk(options);
  const outDir = path.resolve(options.out);
  try {
    mkdirSync(outDir);
  } catch (error) {
    usage(error.code === 'EEXIST' ? `${options.out} already exists` : `cannot create ${options.out}: ${error.message}`);
  }

  const results = createResults('android', outDir);
  const logDir = mkdtempSync(path.join(tmpdir(), 'shoot-android-'));
  const toolFiles = tools();
  const lane = { metro: null, emulators: new Set() };
  // Metro first and at once: it is one kill. Each emulator asks adb to quit and loses its group at once.
  const killAll = async () => {
    lane.metro?.stop();
    await Promise.all([...lane.emulators].map((emulator) => emulator.kill()));
  };
  stopper = onStop({ name: 'shoot-android', results, stop: killAll, graceMs: 3000 });
  const stopCheck = () => {
    if (stopper.stopping) throw new OutOfTime('stopped');
  };

  const recordAll = (pass, reason) => {
    const passResults = results.begin(pass.id);
    for (const screen of screens) passResults.record({ screenIndex: screen.index, missing: reason });
    passResults.finish();
  };

  const appUrl = `exp://${HOST}:${options.metroPort}?__expo_disable_fab=1`;
  const routeUrl = (route) => `exp://${HOST}:${options.metroPort}/--${routeToOpen(route)}`;

  // Out of the list only once it is killed: a stop that comes meanwhile still kills it too.
  async function retire(emulator) {
    await emulator.kill();
    lane.emulators.delete(emulator);
  }

  // One pass on one emulator. Returns false when the emulator stopped answering.
  async function shootPass(emulator, pass) {
    const passResults = results.begin(pass.id);
    const want = displaySize(pass);
    const ordered = orderScreens(screens);
    const left = new Set(ordered.map((screen) => screen.index));
    const record = (entry) => {
      left.delete(entry.screenIndex);
      passResults.record(entry);
    };
    const recordRest = (reason) => {
      for (const screen of ordered) if (left.has(screen.index)) record({ screenIndex: screen.index, missing: reason });
    };
    let alive = true;

    // Every device call and wait goes through check: once the pass or the screen is out of time, or the
    // lane is stopping, nothing more is sent to the emulator.
    const on = (check) => {
      const call = (name) => async (...args) => {
        check();
        return emulator[name](...args);
      };
      return {
        setDisplay: call('setDisplay'),
        appRunning: call('appRunning'),
        openUrl: call('openUrl'),
        uiDump: call('uiDump'),
        tap: call('tap'),
        screencap: call('screencap'),
        wait: async (ms) => {
          check();
          await sleep(ms);
          check();
        },
      };
    };

    // A dump that cannot be read throws (uiDump tries a few times): the pass fails with that reason rather
    // than being shot under a sheet nobody saw.
    async function closeDialogs(device) {
      let saidSo = false;
      for (let taps = 0; ; taps += 1) {
        const dump = await device.uiDump();
        const sheet = sheetButton(dump);
        if (!sheet && tapTarget(dump, CONTINUE) && !saidSo) {
          console.error(`shoot-android: ${pass.id}: a Continue button without Expo Go's developer menu; not tapped`);
          saidSo = true;
        }
        const target = sheet ?? tapTarget(dump, NOT_RESPONDING);
        if (!target) return true;
        if (taps === DIALOG_TAPS) return false;
        await device.tap(target.x, target.y);
        await device.wait(DIALOG_WAIT_MS);
      }
    }

    async function capture(device) {
      const data = await device.screencap();
      const size = pngSize(data);
      if (!sameSize(size, want)) throw new Error(`the screenshot is ${sizeText(size)}, wanted ${sizeText(want)}`);
      return data;
    }

    // Opens the route (its parent first) and shoots it; a shot that looks like Welcome is taken once more.
    async function shootRoute(route, welcome, check) {
      const device = on(check);
      const parent = PARENT[route.split('?')[0]];
      if (parent) {
        await device.openUrl(routeUrl(parent));
        await device.wait(options.routeWaitMs);
      }
      await device.openUrl(routeUrl(route));
      await device.wait(options.routeWaitMs);
      let data = await capture(device);
      if (route !== '/' && welcome && distance(await thumbnail(data), welcome) <= WELCOME_DISTANCE) {
        await device.openUrl(routeUrl(route));
        await device.wait(options.routeWaitMs);
        data = await capture(device);
      }
      return data;
    }

    async function body(passCheck) {
      const device = on(passCheck);
      await device.setDisplay({ ...want, density: pass.density });
      await device.wait(options.settleMs);
      if (!(await device.appRunning())) {
        await device.openUrl(appUrl);
        await device.wait(options.coldWaitMs);
      }
      if (!(await closeDialogs(device))) {
        recordRest('a dialog would not close');
        return;
      }
      const probe = pngSize(await device.screencap());
      if (!sameSize(probe, want)) {
        const swapped = probe.width === want.height && probe.height === want.width;
        recordRest(
          pass.orientation === 'landscape' && swapped
            ? 'this branch does not unlock rotation'
            : `the display is ${sizeText(probe)}, wanted ${sizeText(want)}`,
        );
        return;
      }
      mkdirSync(path.join(outDir, 'android', pass.id), { recursive: true });

      // After a failure: is the emulator still there? When not, the rest of the pass goes with it.
      const stillAnswering = async () => {
        passCheck();
        if (await emulator.alive()) return true;
        alive = false;
        recordRest('the emulator stopped answering');
        return false;
      };

      let welcome = null;
      if (!ordered.some((screen) => screen.route === '/')) {
        try {
          welcome = await thumbnail(
            await bounded(options.screenTimeoutMs, (check) => shootRoute('/', null, check), passCheck),
          );
        } catch {
          // No baseline: the shots are kept as they come. A pass out of time stops here.
          if (!(await stillAnswering())) return;
        }
      }

      for (const screen of ordered) {
        passCheck();
        if (!safeRoute(screen.route)) {
          record({ screenIndex: screen.index, missing: 'the route has characters the shooter does not open' });
          continue;
        }
        try {
          const data = await bounded(
            options.screenTimeoutMs,
            (check) => shootRoute(screen.route, welcome, check),
            passCheck,
          );
          passCheck();
          if (screen.route === '/') welcome = await thumbnail(data);
          const file = shotFile('android', pass.id, screen.slug);
          writeFileSync(path.join(outDir, file), data);
          record({ screenIndex: screen.index, file });
        } catch (error) {
          passCheck();
          record({ screenIndex: screen.index, missing: shortReason(error) });
          if (!(await stillAnswering())) return;
        }
      }
    }

    try {
      await bounded(options.passTimeoutMs, body, stopCheck);
    } catch (error) {
      if (stopper.stopping) return false;
      recordRest(
        error instanceof OutOfTime
          ? `the pass timed out after ${Math.round(options.passTimeoutMs / 1000)} s`
          : shortReason(error),
      );
      if (alive) alive = await emulator.alive();
    }
    if (stopper.stopping) return false;
    passResults.finish();
    return alive;
  }

  try {
    // Metro.
    const metroLog = path.join(logDir, 'metro.log');
    lane.metro = start(
      toolFiles.npx,
      ['expo', 'start', '--go', '--port', String(options.metroPort), '--offline'],
      { env: { ...process.env, ...METRO_ENV }, cwd: path.join(options.project, 'apps', 'mobile'), logFile: metroLog },
    );
    const metroUp = await metroReady(options.metroPort, lane.metro);
    if (stopper.stopping) return null;
    if (!metroUp) {
      console.error(`shoot-android: Metro did not start; the end of its log:\n${tail(metroLog, METRO_LOG_LINES)}`);
      for (const pass of passes) recordAll(pass, 'Metro did not start');
    } else {
      // The emulators: created one after the other, then each boots and takes passes on its own.
      const queue = [...passes];
      let ready = 0;
      const leaveOut = async (serial, emulator, error, logFile) => {
        console.error(`shoot-android: ${serial} left out: ${shortReason(error)}`);
        console.error(`shoot-android: the end of its log:\n${tail(logFile, EMULATOR_LOG_LINES)}`);
        if (emulator) await retire(emulator);
      };
      const work = async (emulator, logFile) => {
        try {
          await emulator.waitForBoot(options.bootTimeoutMs);
          stopCheck();
          await emulator.install(apk);
          stopCheck();
          await emulator.openUrl(appUrl);
          await sleep(options.coldWaitMs);
          stopCheck();
        } catch (error) {
          if (!stopper.stopping) await leaveOut(emulator.serial, emulator, error, logFile);
          return;
        }
        ready += 1;
        while (queue.length > 0 && !stopper.stopping) {
          if (!(await shootPass(emulator, queue.shift()))) {
            if (!stopper.stopping) await retire(emulator);
            return;
          }
        }
      };

      const workers = [];
      const count = Math.min(options.emulators, passes.length);
      for (let i = 0; i < count && !stopper.stopping; i += 1) {
        const port = FIRST_PORT + 2 * i;
        const logFile = path.join(logDir, `emulator-${port}.log`);
        try {
          const emulator = await createEmulator({ port, logFile, tools: toolFiles, adbTimeoutMs: options.adbTimeoutMs });
          lane.emulators.add(emulator);
          if (stopper.stopping) await emulator.kill(); // the stop handler did not see this one
          else workers.push(work(emulator, logFile));
        } catch (error) {
          await leaveOut(`emulator-${port}`, null, error, logFile);
        }
        if (i < count - 1) await sleep(options.launchGapMs);
      }
      await Promise.all(workers);
      if (stopper.stopping) return null;
      for (const pass of queue) recordAll(pass, ready === 0 ? 'no emulator started' : 'no emulator left');
    }
  } finally {
    if (!stopper.stopping) {
      results.write(); // also when something above broke
      await killAll();
      await withTimeout(lane.metro?.exited ?? Promise.resolve(), 5000).catch(() => {});
    }
  }
  if (stopper.stopping) return null; // onStop exits

  results.write();
  rmSync(logDir, { recursive: true, force: true });
  const taken = results.taken();
  console.log(`android: ${taken} of ${results.soFar().length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

// Set once the out folder exists; until then a signal ends the process the default way.
let stopper = { stopping: false };

// Once a signal came, onStop decides the exit: what breaks while the emulators are killed does not.
main().then(
  (code) => stopper.stopping || process.exit(code),
  (error) => {
    if (stopper.stopping) return;
    console.error(error instanceof UsageError ? `error: ${error.message}` : `shoot-android: ${shortReason(error)}`);
    process.exit(1);
  },
);
