// Shoots the plan's iOS passes in simulators, on macOS: Metro serves the branch's app to Expo Go in each one.
// Usage: node shoot-ios.mjs --plan <plan.json> --expo-go <expo-go.json> --expo-go-dir <dir> --project <dir>
//          --out <dir> --hinge-project <dir> --hinge-cache <dir> [--simulators 3] [--metro-port 8081]
//          [--route-wait-ms 2500] [--settle-ms 3000] [--cold-wait-ms 20000] [--client-wait-ms 60000]
//          [--boot-timeout-ms 180000] [--simctl-timeout-ms 20000] [--screen-timeout-ms 30000]
//          [--pass-timeout-ms 600000]
// <project> is the root of the branch's copy (with node_modules); Metro runs in <project>/apps/mobile.
// <hinge-project> is deploy/mac/hinge, <hinge-cache> where its build is kept between runs.
// <out> must not exist yet. Writes <out>/ios/<passId>/<slug>.png and <out>/results-ios.json, rewritten after
// every pass. Exits 0 when at least one screenshot was taken, 1 when none was, 143 or 130 on SIGTERM or SIGINT
// (the results written first, Metro killed and the simulators shut down). Progress goes to stderr as
// `[HH:MM:SS +mm:ss] ios: <text>`; the last line on stdout is `ios: <n> of <m> screenshots taken`.
//
// The passes of one device type share one simulator and are shot by one worker, the folding phone's closed
// passes before its open ones. Nothing can tap in a simulator, so Expo Go's developer-menu sheet cannot be
// closed: Expo Go is preset so it does not come, on every simulator in every run, and when it comes anyway the
// simulator is preset once more. A shot of the sheet or of Expo Go's own screens is never kept.
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEVICE_TYPE } from './lib/devices.mjs';
import { buildHinge, setHinge } from './lib/hinge.mjs';
import {
  OutOfTime, bounded, createLog, createResults, minutes, onStop, seconds, shortReason, shotFile, sleep, withTimeout,
} from './lib/lane.mjs';
import { metroReady, startMetro, tail } from './lib/metro.mjs';
import { UsageError, parseOptions, readJson, usage } from './lib/options.mjs';
import {
  WELCOME_DISTANCE, looksBlack, looksLikeIosClientScreen, looksLikeIosSheet, pngSize, sameSize, sizeText, thumbnail,
  welcomeDistance,
} from './lib/png.mjs';
import { killRunning, tools } from './lib/proc.mjs';
import { PARENT, orderScreens, routeToOpen, safeRoute } from './lib/routes.mjs';
import { findOrCreate } from './lib/simulator.mjs';

// The simulators share the Mac's loopback, where Metro listens.
const HOST = '127.0.0.1';
const METRO_LOG_LINES = 40;
const EXPO_GO_FILE = /^Exponent-(\d+\.\d+\.\d+)\.app$/;
const WELCOME_TRIES = 2;
// While the app starts: a screenshot this often.
const START_POLL_MS = 2000;
// Expo Go's own screen: the app is started at most this many times before the group is given up; a pass starts
// it again for that this many times.
const APP_STARTS = 3;
const PASS_RESTARTS = 2;
// A new simulator draws late: it gets this many settle times after its first boot.
const NEW_SIMULATOR_SETTLES = 3;
// After the hinge test: this many looks, a settle time apart, for a display that is no longer black.
const HINGE_LOOKS = 3;

const SHEET_STAYS = "Expo Go's sheet would not go away";
const CLIENT_SCREEN = 'Expo Go shows its own screen';
const STOPPED_ANSWERING = 'the simulator stopped answering';

// Ends the simulator's remaining passes; the message is their reason.
class GroupEnds extends Error {}
// Ends the remaining passes of this hinge state only.
class CannotUnfold extends Error {}

const readOptions = () =>
  parseOptions({
    required: ['plan', 'expo-go', 'expo-go-dir', 'project', 'out', 'hinge-project', 'hinge-cache'],
    numbers: {
      simulators: [3, 1, 16],
      'metro-port': [8081, 1, 65535],
      'route-wait-ms': [2500, 0],
      'settle-ms': [3000, 0],
      'cold-wait-ms': [20000, 0],
      'client-wait-ms': [60000, 0],
      'boot-timeout-ms': [180000, 1],
      'simctl-timeout-ms': [20000, 1],
      'screen-timeout-ms': [30000, 1],
      'pass-timeout-ms': [600000, 1],
    },
  });

// The client the fetcher chose: a plain Expo Go folder name, present in the cache folder.
function expoGoClient(options) {
  const { file } = readJson(options.expoGo, 'the Expo Go file') ?? {};
  const version = typeof file === 'string' ? EXPO_GO_FILE.exec(file)?.[1] : undefined;
  if (!version) usage(`${options.expoGo} does not name an iOS Expo Go client: ${JSON.stringify(file)}`);
  const app = path.resolve(options.expoGoDir, file);
  if (!existsSync(app) || !statSync(app).isDirectory()) usage(`${app} does not exist`);
  return { app, version };
}

// The passes by device type, in plan order. A group's stages are its passes by hinge state, open last.
function groupPasses(passes) {
  const byType = new Map();
  for (const pass of passes) {
    if (!byType.has(pass.deviceType)) byType.set(pass.deviceType, []);
    byType.get(pass.deviceType).push(pass);
  }
  return [...byType].map(([deviceType, all]) => ({
    deviceType,
    presetAgain: false,
    stages: [all.filter((pass) => pass.hinge !== 'open'), all.filter((pass) => pass.hinge === 'open')]
      .filter((stage) => stage.length > 0)
      .map((stage) => ({ hinge: stage[0].hinge, display: stage[0].display, passes: stage })),
  }));
}

// What a screenshot shows: 'client' (Expo Go's own screen, loading or failed), 'sheet', 'black' or 'app'.
async function lookOf(data) {
  if (await looksLikeIosClientScreen(data)) return 'client';
  if (await looksLikeIosSheet(data)) return 'sheet';
  return (await looksBlack(data)) ? 'black' : 'app';
}

async function main() {
  const log = createLog('ios');
  const options = readOptions();
  const plan = readJson(options.plan, 'the plan');
  const screens = plan.screens ?? [];
  const passes = (plan.passes ?? []).filter((pass) => pass.platform === 'ios');
  if (passes.length === 0) usage('the plan has no iOS pass');
  for (const pass of passes) {
    if (typeof pass.deviceType !== 'string' || !DEVICE_TYPE.test(pass.deviceType)) {
      usage(`the pass ${pass.id} has no simulator device type: ${JSON.stringify(pass.deviceType)}`);
    }
  }
  const expoGo = expoGoClient(options);
  const outDir = path.resolve(options.out);
  try {
    mkdirSync(outDir);
  } catch (error) {
    usage(error.code === 'EEXIST' ? `${options.out} already exists` : `cannot create ${options.out}: ${error.message}`);
  }

  const results = createResults('ios', outDir);
  const logDir = mkdtempSync(path.join(tmpdir(), 'shoot-ios-'));
  const toolFiles = tools();
  // Every simulator the lane has had, also the ones already shut down: a shutdown that failed gets another go
  // at the end, and one that is shut down does not mind.
  const lane = { metro: null, simulators: new Set() };
  const shutDownAll = () => Promise.all([...lane.simulators].map((simulator) => simulator.shutdown()));
  const stopAll = () => {
    lane.metro?.stop();
    killRunning(); // a hinge test or a boot in progress would outlive the lane
    return shutDownAll();
  };
  stopper = onStop({ name: 'shoot-ios', results, stop: stopAll, graceMs: 5000 });
  const stopCheck = () => {
    if (stopper.stopping) throw new OutOfTime('stopped');
  };

  const groups = groupPasses(passes);
  const workerCount = Math.min(options.simulators, groups.length);
  const totalShots = passes.length * screens.length;
  let passesDone = 0;
  log(
    `plan: ${passes.length} passes of ${screens.length} screens (${totalShots} shots) on ${groups.length} ` +
      `simulators, ${workerCount} at a time, Expo Go ${expoGo.version}`,
  );

  // How a screen is named in the log: its route when the route is safe, else its slug (main's own).
  const screenName = (screen) => (safeRoute(screen.route) ? screen.route : screen.slug);

  const recordAll = (pass, reason) => {
    log(`${pass.id}: not shot: ${reason}`);
    const passResults = results.begin(pass.id);
    for (const screen of screens) passResults.record({ screenIndex: screen.index, missing: reason });
    passResults.finish();
    passesDone += 1;
  };

  const appUrl = `exp://${HOST}:${options.metroPort}?__expo_disable_fab=1`;
  const routeUrl = (route) => `exp://${HOST}:${options.metroPort}/--${routeToOpen(route)}`;

  // The hinge test, built once before the workers start: { build } or { error }.
  let hinge = {};

  // The simulator's calls, each made only while check() passes: once the pass or the screen is out of time,
  // or the lane is stopping, nothing more is sent to the simulator.
  const on = (simulator, check) => {
    const checked = (work) => async (...args) => {
      check();
      return work(...args);
    };
    return {
      name: simulator.name,
      boot: checked(() => simulator.boot(options.bootTimeoutMs)),
      expoGoVersion: checked(() => simulator.expoGoVersion()),
      installExpoGo: checked(() => simulator.installExpoGo(expoGo.app)),
      presetExpoGo: checked(() => simulator.presetExpoGo()),
      openUrl: checked((url) => simulator.openUrl(url)),
      terminateExpoGo: checked(() => simulator.terminateExpoGo()),
      rotate: checked((orientation) => simulator.rotate(orientation)),
      screenshot: checked((display) => simulator.screenshot(display)),
      setHinge: checked((state) => setHinge({ build: hinge.build, udid: simulator.udid, state, tools: toolFiles })),
      wait: async (ms) => {
        check();
        await sleep(ms);
        check();
      },
    };
  };

  // Puts a folding simulator into the stage's hinge state, told by its display: the one not in use is black.
  // With onlyIfBlack a display that already shows something is left as it is.
  async function moveHinge(device, stage, { onlyIfBlack }) {
    const isBlack = async () => looksBlack(await device.screenshot(stage.display));
    try {
      if (onlyIfBlack && !(await isBlack())) return;
      if (hinge.error) throw hinge.error;
      log(`${device.name}: moving the hinge: ${stage.hinge}`);
      await device.setHinge(stage.hinge);
      for (let looks = 0; looks < HINGE_LOOKS; looks += 1) {
        await device.wait(options.settleMs);
        if (!(await isBlack())) return;
      }
      throw new Error('its display stays black');
    } catch (error) {
      if (error instanceof OutOfTime) throw error;
      throw new CannotUnfold(shortReason(`cannot unfold: ${shortReason(error)}`));
    }
  }

  // The sheet came though Expo Go was preset: preset it again, once per group. Leaves the app not running.
  async function presetAgain(group, stage, device) {
    if (group.presetAgain) throw new GroupEnds(SHEET_STAYS);
    group.presetAgain = true;
    log(`${device.name}: Expo Go shows its sheet; presetting it again`);
    await device.presetExpoGo();
    await device.boot();
    if (stage.hinge) await moveHinge(device, stage, { onlyIfBlack: true });
  }

  // Looks at the screen until the app is drawn and coldWaitMs have passed since the start. Returns 'app',
  // 'sheet' at once, or what is still there after clientWaitMs ('client' or 'black').
  async function waitForApp(device, display, startedAt) {
    for (;;) {
      const look = await lookOf(await device.screenshot(display));
      const elapsed = Date.now() - startedAt;
      if (look === 'sheet') return look;
      if (look === 'app') {
        if (elapsed >= options.coldWaitMs) return look;
        await device.wait(options.coldWaitMs - elapsed); // and look again: the sheet may come late
      } else {
        if (elapsed >= options.clientWaitMs) return look;
        await device.wait(Math.min(START_POLL_MS, options.clientWaitMs));
      }
    }
  }

  // Opens the app and waits for it. When Expo Go's own screen stays, Expo Go is stopped and the app opened
  // again, up to APP_STARTS starts; then the group ends.
  async function startApp(group, stage, device) {
    let starts = 1;
    for (;;) {
      const startedAt = Date.now();
      await device.openUrl(appUrl);
      log(`${device.name}: app opened`);
      const look = await waitForApp(device, stage.display, startedAt);
      if (look === 'app') return;
      if (look === 'sheet') {
        await presetAgain(group, stage, device);
        continue;
      }
      if (starts === APP_STARTS) throw new GroupEnds('Expo Go could not load the app');
      starts += 1;
      const why = look === 'black' ? 'the display is black' : CLIENT_SCREEN;
      log(`${device.name}: ${why}; starting the app again (start ${starts} of ${APP_STARTS})`);
      await device.terminateExpoGo();
    }
  }

  // The first app start on any simulator goes alone: the others wait until it ended. Two first starts in the
  // same second gave Expo Go's error screen once.
  let firstStart = null;
  async function firstAppStart(group, stage, device) {
    if (firstStart) {
      await firstStart;
      await startApp(group, stage, device);
      return;
    }
    let release;
    firstStart = new Promise((resolve) => {
      release = resolve;
    });
    const began = Date.now();
    try {
      await startApp(group, stage, device);
      log(`Metro: first bundle ready after ${seconds(began)}`);
    } finally {
      release();
    }
  }

  // One pass. Returns null, or the error that ends more than this pass (GroupEnds or CannotUnfold).
  async function shootPass(simulator, group, stage, pass) {
    const where = `${pass.id} on ${simulator.name}`;
    const began = Date.now();
    log(`${where}: started`);
    const passResults = results.begin(pass.id);
    const ordered = orderScreens(screens);
    const left = new Set(ordered.map((screen) => screen.index));
    let taken = 0;
    const record = (entry) => {
      left.delete(entry.screenIndex);
      passResults.record(entry);
      if (entry.file) {
        taken += 1;
      } else {
        const screen = screens.find((one) => one.index === entry.screenIndex);
        log(`${where}: ${screenName(screen)} missing: ${entry.missing}`);
      }
    };
    const recordRest = (reason) => {
      for (const screen of ordered) if (left.has(screen.index)) record({ screenIndex: screen.index, missing: reason });
    };

    async function body(passCheck) {
      const device = on(simulator, passCheck);
      let want; // the pass's picture size, from the probes
      let restarts = 0; // for Expo Go's own screen, at most PASS_RESTARTS in a pass
      let welcomeRestarted = false;

      const turn = async (orientation) => {
        await device.rotate(orientation);
        await device.wait(options.settleMs);
      };

      // Expo Go's sheet or its own screen in a shot: starts the app again. False when the pass has done that
      // often enough; a sheet that comes back ends the group.
      const recover = async (look, what) => {
        if (look === 'sheet') {
          await presetAgain(group, stage, device);
        } else {
          if (restarts >= PASS_RESTARTS) return false;
          restarts += 1;
          log(`${where}: ${what}: ${CLIENT_SCREEN}; starting the app again (${restarts} of ${PASS_RESTARTS})`);
          await device.terminateExpoGo();
        }
        await startApp(group, stage, device);
        await turn(pass.orientation);
        return true;
      };

      // The size of the picture with the simulator turned this way.
      const probe = async (orientation) => {
        for (;;) {
          await turn(orientation);
          const data = await device.screenshot(pass.display);
          const look = await lookOf(data);
          if (look === 'app') return pngSize(data);
          if (look === 'black') throw new Error(`${pass.hinge ? 'cannot unfold: ' : ''}the display is black`);
          if (!(await recover(look, `the ${orientation} probe`))) throw new Error(CLIENT_SCREEN);
        }
      };

      const portrait = await probe('portrait');
      want = portrait;
      if (pass.orientation === 'landscape') {
        want = { width: portrait.height, height: portrait.width };
        const turned = await probe('landscape');
        if (!sameSize(turned, want)) {
          recordRest(
            sameSize(turned, portrait)
              ? 'this branch does not unlock rotation'
              : `the display is ${sizeText(turned)}, wanted ${sizeText(want)}`,
          );
          return;
        }
      }
      mkdirSync(path.join(outDir, 'ios', pass.id), { recursive: true });

      // Opens the route (its parent first) and shoots it; a shot that looks like Welcome (the link did not take)
      // is opened and taken again, up to WELCOME_TRIES times. Returns { look, data, stillWelcome }, where a
      // look other than 'app' (Expo Go's sheet or its own screen) has no data.
      const shootRoute = async (route, welcome, check) => {
        const timed = on(simulator, check);
        const open = async (address) => {
          await timed.openUrl(routeUrl(address));
          await timed.wait(options.routeWaitMs);
        };
        const parent = PARENT[route.split('?')[0]];
        if (parent) await open(parent);
        for (let tries = 0; ; tries += 1) {
          await open(route);
          const data = await timed.screenshot(pass.display);
          const look = await lookOf(data);
          if (look === 'black') throw new Error('the display is black');
          if (look !== 'app') return { look };
          const size = pngSize(data);
          if (!sameSize(size, want)) throw new Error(`the screenshot is ${sizeText(size)}, wanted ${sizeText(want)}`);
          const stillWelcome =
            route !== '/' && welcome !== null && welcomeDistance(await thumbnail(data), welcome) <= WELCOME_DISTANCE;
          if (!stillWelcome || tries === WELCOME_TRIES) return { look, data, stillWelcome };
          log(`${where}: ${route}: looks like Welcome; opening it again`);
        }
      };
      const shoot = async (route, welcome) => {
        const shot = await bounded(options.screenTimeoutMs, (check) => shootRoute(route, welcome, check), passCheck);
        passCheck();
        return shot;
      };

      // After a failure: is the simulator still there? When not, the rest of the group goes with it.
      const mustAnswer = async () => {
        passCheck();
        if (!(await simulator.alive())) throw new GroupEnds(STOPPED_ANSWERING);
      };

      // The Welcome thumbnail from a shot of /. Without one (null) the shots are kept as they come.
      let welcome = null;
      const takeBaseline = async () => {
        welcome = null;
        try {
          let shot = await shoot('/', null);
          while (shot.look !== 'app' && (await recover(shot.look, '/'))) shot = await shoot('/', null);
          if (shot.look === 'app') welcome = await thumbnail(shot.data);
          else log(`${where}: /: ${CLIENT_SCREEN}; no Welcome baseline`);
        } catch (error) {
          if (error instanceof GroupEnds || error instanceof CannotUnfold) throw error;
          await mustAnswer();
          log(`${where}: /: ${shortReason(error)}; no Welcome baseline`);
        }
      };
      if (!ordered.some((screen) => screen.route === '/')) await takeBaseline();

      for (const screen of ordered) {
        passCheck();
        if (!safeRoute(screen.route)) {
          record({ screenIndex: screen.index, missing: 'the route has characters the shooter does not open' });
          continue;
        }
        for (;;) {
          let shot;
          try {
            shot = await shoot(screen.route, welcome);
          } catch (error) {
            passCheck();
            record({ screenIndex: screen.index, missing: shortReason(error) });
            await mustAnswer();
            break;
          }
          if (shot.look !== 'app') {
            if (!(await recover(shot.look, screen.route))) {
              record({ screenIndex: screen.index, missing: CLIENT_SCREEN });
              break;
            }
          } else if (shot.stillWelcome && !welcomeRestarted) {
            welcomeRestarted = true;
            log(`${where}: ${screen.route}: still looks like Welcome; starting the app again`);
            await device.terminateExpoGo();
            await startApp(group, stage, device);
            await turn(pass.orientation);
          } else {
            if (shot.stillWelcome) log(`${where}: ${screen.route}: still looks like Welcome; kept`);
            if (screen.route === '/') welcome = await thumbnail(shot.data);
            const file = shotFile('ios', pass.id, screen.slug);
            writeFileSync(path.join(outDir, file), shot.data);
            record({ screenIndex: screen.index, file });
            break;
          }
          // The app was started again: a new baseline when the pass has one, and the screen again.
          if (welcome) await takeBaseline();
        }
      }
    }

    let ends = null;
    try {
      await bounded(options.passTimeoutMs, body, stopCheck);
    } catch (error) {
      if (stopper.stopping) return null;
      recordRest(
        error instanceof OutOfTime
          ? `the pass timed out after ${Math.round(options.passTimeoutMs / 1000)} s`
          : shortReason(error),
      );
      if (error instanceof GroupEnds || error instanceof CannotUnfold) ends = error;
      else if (!(await simulator.alive())) ends = new GroupEnds(STOPPED_ANSWERING);
    }
    if (stopper.stopping) return null;
    // Not left sideways for the next pass, or the next run. The next pass turns it upright too, so a failure
    // here shows there.
    if (pass.orientation === 'landscape' && !ends) await simulator.rotate('portrait').catch(() => {});
    if (stopper.stopping) return null;
    passResults.finish();
    passesDone += 1;
    log(
      `${where}: done, ${taken} of ${screens.length} in ${minutes(Date.now() - began)} ` +
        `(${passesDone} of ${passes.length} passes, ${results.taken()} of ${totalShots} shots)`,
    );
    return ends;
  }

  // Boots the group's simulator with Expo Go installed and preset. The preset is done in every run: it costs
  // one more boot, and what an earlier run left does not matter.
  async function prepare(simulator, device) {
    const began = Date.now();
    await device.boot();
    log(`${device.name}: booted after ${seconds(began)}${simulator.created ? ' (new)' : ''}`);
    if (simulator.created) await device.wait(NEW_SIMULATOR_SETTLES * options.settleMs);
    if ((await device.expoGoVersion()) !== expoGo.version) {
      await device.installExpoGo();
      log(`${device.name}: Expo Go installed`);
    }
    await device.presetExpoGo();
    await device.boot();
    log(`${device.name}: Expo Go preset, booted again`);
  }

  // All passes of one device type, on its simulator, which is shut down at the end whatever happened.
  async function shootGroup(group) {
    const left = new Set(group.stages.flatMap((stage) => stage.passes));
    const giveUp = (gone, reason) => {
      for (const pass of gone.filter((one) => left.delete(one))) recordAll(pass, reason);
    };
    let simulator;
    try {
      stopCheck();
      simulator = await findOrCreate({
        deviceType: group.deviceType,
        tools: toolFiles,
        simctlTimeoutMs: options.simctlTimeoutMs,
      });
      lane.simulators.add(simulator);
      const device = on(simulator, stopCheck);
      await prepare(simulator, device);
      let started = false;
      for (const stage of group.stages) {
        try {
          // A new folding simulator is closed, but this one may have been left open: its display tells.
          if (stage.hinge) await moveHinge(device, stage, { onlyIfBlack: stage.hinge === 'closed' });
          // After the hinge test the app is not in front, so it is opened again.
          await (started ? startApp : firstAppStart)(group, stage, device);
          started = true;
          for (const pass of stage.passes) {
            left.delete(pass);
            const ends = await shootPass(simulator, group, stage, pass);
            stopCheck();
            if (ends) throw ends;
          }
        } catch (error) {
          if (!(error instanceof CannotUnfold)) throw error;
          giveUp(stage.passes, error.message);
        }
      }
    } catch (error) {
      if (!stopper.stopping) giveUp([...left], shortReason(error));
    } finally {
      if (!stopper.stopping) await simulator?.shutdown();
    }
  }

  try {
    const metroLog = path.join(logDir, 'metro.log');
    log('Metro: starting');
    const metroBegan = Date.now();
    lane.metro = startMetro({
      npx: toolFiles.npx,
      port: options.metroPort,
      project: options.project,
      hostname: HOST,
      logFile: metroLog,
    });
    const metroDown = await metroReady(options.metroPort, lane.metro);
    if (stopper.stopping) return null;
    if (metroDown) {
      log(`Metro: did not start: ${metroDown}`);
      console.error(`shoot-ios: the end of Metro's log:\n${tail(metroLog, METRO_LOG_LINES)}`);
      for (const pass of passes) recordAll(pass, 'Metro did not start');
    } else {
      log(`Metro: ready after ${seconds(metroBegan)}`);
      if (passes.some((pass) => pass.hinge)) {
        const hingeBegan = Date.now();
        try {
          hinge.build = await buildHinge({
            projectDir: options.hingeProject,
            cacheDir: options.hingeCache,
            tools: toolFiles,
          });
          log(`the hinge test: ready after ${seconds(hingeBegan)}`);
        } catch (error) {
          hinge = { error };
          if (!stopper.stopping) log(shortReason(error));
        }
      }
      const queue = [...groups];
      const work = async () => {
        while (queue.length > 0 && !stopper.stopping) await shootGroup(queue.shift());
      };
      await Promise.all(Array.from({ length: workerCount }, work));
    }
  } finally {
    if (!stopper.stopping) {
      results.write(); // also when something above broke
      lane.metro?.stop();
      await shutDownAll();
      await withTimeout(lane.metro?.exited ?? Promise.resolve(), 5000).catch(() => {});
    }
  }
  if (stopper.stopping) return null; // onStop exits

  results.write();
  rmSync(logDir, { recursive: true, force: true });
  const taken = results.taken();
  console.log(`ios: ${taken} of ${results.soFar().length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

// Set once the out folder exists; until then a signal ends the process the default way.
let stopper = { stopping: false };

// Once a signal came, onStop decides the exit: what breaks while the simulators are shut down does not.
main().then(
  (code) => stopper.stopping || process.exit(code),
  (error) => {
    if (stopper.stopping) return;
    console.error(error instanceof UsageError ? `error: ${error.message}` : `shoot-ios: ${shortReason(error)}`);
    process.exit(1);
  },
);
