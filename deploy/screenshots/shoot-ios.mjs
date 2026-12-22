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
// passes before its open ones. The folding phone is turned by the UI test that moves its hinge, and told by the
// shape of its picture. Nothing can tap in a simulator, so Expo Go's developer-menu sheet cannot be
// closed: Expo Go is preset so it does not come, on every simulator in every run, and when it comes anyway the
// simulator is preset once more. A shot of the sheet or of Expo Go's own screens is never kept.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEVICE_TYPE } from './lib/devices.mjs';
import { buildHinge, setPosture } from './lib/hinge.mjs';
import { OutOfTime, bounded, createLog, createResults, onStop, seconds, shortReason, shotFile, sleep } from './lib/lane.mjs';
import { parseOptions, readJson, usage } from './lib/options.mjs';
import {
  WELCOME_DISTANCE, looksBlack, looksLikeIosClientScreen, looksLikeIosSheet, pngSize, sameSize, sizeText, thumbnail,
  welcomeDistance,
} from './lib/png.mjs';
import { killRunning, tools } from './lib/proc.mjs';
import { PARENT, routeToOpen, safeRoute } from './lib/routes.mjs';
import { createRecorder, printMetroLog, runLane, runMain, temporaryFolder } from './lib/shooter.mjs';
import { CallTimedOut, findOrCreate } from './lib/simulator.mjs';

// The simulators share the Mac's loopback, where Metro listens.
const HOST = '127.0.0.1';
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
// The orientations to try for a picture of the wanted shape on a folding simulator, the likely one first: on
// the open inner display the names are the other way round (measured).
const TURNS = {
  closed: { portrait: ['portrait', 'landscape'], landscape: ['landscape', 'portrait'] },
  open: { portrait: ['landscape', 'portrait'], landscape: ['portrait', 'landscape'] },
};
// A simulator that does not answer after its boot is booted again, this many boots at most.
const BOOTS = 3;
// This many timeouts in a row and the simulator is given up: simctl can still list one whose system hangs.
const TIMEOUTS_IN_A_ROW = 2;

const SHEET_STAYS = "Expo Go's sheet would not go away";
const CLIENT_SCREEN = 'Expo Go shows its own screen';
const DOES_NOT_TURN = 'the simulator does not turn this display';
const STOPPED_ANSWERING = 'the simulator stopped answering';

// Ends the simulator's remaining passes; the message is their reason.
class GroupEnds extends Error {}
// The same, when Expo Go never got the app from Metro: Metro's log may say why.
class AppNotLoading extends GroupEnds {}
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

const shapeOf = ({ width, height }) => (width > height ? 'landscape' : 'portrait');

// The passes by device type, in plan order. A group's stages are its passes by hinge state, open last. With a
// hinge, `turned` is the orientation the UI test last set (null: not known), `turnedAlone` whether that run set
// nothing else, and `inFront` whether the app has started since that test, whose runner takes the front.
function groupPasses(passes) {
  const byType = new Map();
  for (const pass of passes) {
    if (!byType.has(pass.deviceType)) byType.set(pass.deviceType, []);
    byType.get(pass.deviceType).push(pass);
  }
  return [...byType].map(([deviceType, all]) => ({
    deviceType,
    presetAgain: false,
    timeouts: 0, // in a row, screens and probes
    stages: [all.filter((pass) => pass.hinge !== 'open'), all.filter((pass) => pass.hinge === 'open')]
      .filter((stage) => stage.length > 0)
      .map((stage) => ({
        hinge: stage[0].hinge, display: stage[0].display, passes: stage, turned: null, turnedAlone: false, inFront: false,
      })),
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
  const metroLog = path.join(temporaryFolder('shoot-ios-'), 'metro.log');
  const toolFiles = tools();
  // The simulators that may be booted: out of the list only once their shutdown is confirmed.
  const lane = { metro: null, simulators: new Set() };
  const shutDown = async (simulator) => {
    const began = Date.now();
    const why = await simulator.shutdown();
    if (why) {
      log(`${simulator.name}: shutdown failed after ${seconds(began)}: ${shortReason(why)}`);
      return false;
    }
    log(`${simulator.name}: shut down after ${seconds(began)}`);
    lane.simulators.delete(simulator);
    return true;
  };
  const stopAll = () => {
    lane.metro?.stop();
    killRunning(); // a hinge test or a boot in progress would outlive the lane
    return Promise.all([...lane.simulators].map(shutDown));
  };
  stopper = onStop({ name: 'shoot-ios', results, stop: stopAll, graceMs: 5000 });
  const stopCheck = () => {
    if (stopper.stopping) throw new OutOfTime('stopped');
  };

  const groups = groupPasses(passes);
  const workerCount = Math.min(options.simulators, groups.length);
  log(
    `plan: ${passes.length} passes of ${screens.length} screens (${passes.length * screens.length} shots) ` +
      `on ${groups.length} simulators, ${workerCount} at a time, Expo Go ${expoGo.version}`,
  );

  const recorder = createRecorder({ results, screens, passes, log });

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
      mustAnswer: checked(() => simulator.mustAnswer()),
      shutdown: checked(async () => {
        const why = await simulator.shutdown();
        if (why) throw new Error(why);
      }),
      expoGoVersion: checked(() => simulator.expoGoVersion()),
      installExpoGo: checked(() => simulator.installExpoGo(expoGo.app)),
      presetExpoGo: checked(() => simulator.presetExpoGo()),
      openUrl: checked((url) => simulator.openUrl(url)),
      terminateExpoGo: checked(() => simulator.terminateExpoGo()),
      rotate: checked((orientation) => simulator.rotate(orientation)),
      screenshot: checked((display) => simulator.screenshot(display)),
      setPosture: checked((posture) =>
        setPosture({ build: hinge.build, udid: simulator.udid, tools: toolFiles, ...posture }),
      ),
      wait: async (ms) => {
        check();
        await sleep(ms);
        check();
      },
    };
  };

  // Every boot of the lane: done only when the simulator answers, with up to BOOTS boots. What fails here ends the
  // group.
  async function bootUp(device) {
    try {
      for (let boots = 1; ; boots += 1) {
        await device.boot();
        try {
          await device.mustAnswer();
          return;
        } catch (error) {
          if (error instanceof OutOfTime) throw error;
          const why = shortReason(error);
          if (boots === BOOTS) throw new Error(`${STOPPED_ANSWERING}: ${why}`, { cause: error });
          log(`${device.name}: not answering after its boot (${why}), booting it again (boot ${boots + 1} of ${BOOTS})`);
        }
        await device.shutdown();
      }
    } catch (error) {
      if (error instanceof OutOfTime) throw error;
      throw new GroupEnds(shortReason(error));
    }
  }

  // Runs the UI test on a folding simulator: posture is { hinge, orientation }, each optional.
  async function pose(device, stage, posture) {
    if (hinge.error) throw hinge.error;
    log(`${device.name}: setting ${Object.entries(posture).map(([what, value]) => `${what} ${value}`).join(', ')}`);
    stage.turned = null;
    stage.inFront = false;
    await device.setPosture(posture);
    stage.turned = posture.orientation;
    stage.turnedAlone = posture.hinge === undefined;
  }

  // Puts a folding simulator into the stage's hinge state, always: it keeps the state an earlier run left. In
  // the same run it is turned as it was, or for the stage's first pass. Told by its display: the one not in use
  // is black. A display that is on although the test failed was in that state already. When the simulator does
  // not even give a picture nothing is decided: the app start that comes next finds out and deals with it.
  async function moveHinge(device, stage) {
    const orientation = stage.turned ?? TURNS[stage.hinge][stage.passes[0].orientation][0];
    try {
      let failed = null;
      try {
        await pose(device, stage, { hinge: stage.hinge, orientation });
      } catch (error) {
        if (error instanceof OutOfTime) throw error;
        failed = error;
      }
      for (let looks = 0; looks < HINGE_LOOKS; looks += 1) {
        await device.wait(options.settleMs);
        let picture;
        try {
          picture = await device.screenshot(stage.display);
        } catch (error) {
          if (error instanceof OutOfTime) throw error;
          log(`${device.name}: ${failed ? `${shortReason(failed)}; ` : ''}${shortReason(error)}`);
          return;
        }
        if (await looksBlack(picture)) continue;
        if (failed) log(`${device.name}: ${shortReason(failed)}; its display is on, going on`);
        return;
      }
      throw failed ?? new Error('its display stays black');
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
    await bootUp(device);
    if (stage.hinge) await moveHinge(device, stage);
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

  // Ends the app before it is started again. A simulator that does not even do that is booted again.
  async function endApp(stage, device) {
    stage.inFront = false;
    try {
      await device.terminateExpoGo();
    } catch (error) {
      if (error instanceof OutOfTime) throw error;
      log(`${device.name}: ${shortReason(error)}`);
      await bootAgain(stage, device);
    }
  }

  // For a simulator whose calls fail or hang, seen after the preset's boot: only a new boot cures it.
  async function bootAgain(stage, device) {
    log(`${device.name}: not answering, booting it again`);
    try {
      await device.shutdown();
    } catch (error) {
      if (error instanceof OutOfTime) throw error;
      throw new GroupEnds(shortReason(error));
    }
    await bootUp(device);
    if (stage.hinge) await moveHinge(device, stage);
  }

  // Opens the app and waits for it, up to APP_STARTS starts; then the group ends. Before the next start the app is
  // ended when Expo Go's own screen stayed, and the simulator is booted again when one of its calls failed.
  async function startApp(group, stage, device) {
    stage.inFront = false;
    let starts = 1;
    for (;;) {
      let look = null;
      let callFailed = null;
      try {
        const startedAt = Date.now();
        await device.openUrl(appUrl);
        log(`${device.name}: app opened`);
        look = await waitForApp(device, stage.display, startedAt);
      } catch (error) {
        if (error instanceof OutOfTime) throw error;
        callFailed = shortReason(error);
      }
      if (look === 'app') {
        stage.inFront = true;
        return;
      }
      if (look === 'sheet') {
        await presetAgain(group, stage, device);
        continue;
      }
      if (starts === APP_STARTS) {
        if (callFailed) throw new GroupEnds(`${STOPPED_ANSWERING}: ${callFailed}`);
        throw new AppNotLoading('Expo Go could not load the app');
      }
      starts += 1;
      const why = callFailed ?? (look === 'black' ? 'the display is black' : CLIENT_SCREEN);
      log(`${device.name}: ${why}; starting the app again (start ${starts} of ${APP_STARTS})`);
      if (callFailed) await bootAgain(stage, device);
      else await endApp(stage, device);
      await device.wait(options.settleMs);
    }
  }

  // One simulator at a time goes through the preset, its boot and the first app start; the others wait here.
  // Simulators booted again in the same second hung, and two first starts in the same second gave Expo Go's
  // error screen once. Resolves to the function that lets the next one go.
  let lastTurn = Promise.resolve();
  async function firstStartTurn() {
    const before = lastTurn;
    let release;
    lastTurn = new Promise((resolve) => {
      release = resolve;
    });
    await before;
    return release;
  }
  let bundled = false;

  // After a failure: is the simulator gone? `timedOut`: it failed by a screen's or a call's time limit.
  async function stoppedAnswering(group, simulator, timedOut) {
    group.timeouts = timedOut ? group.timeouts + 1 : 0;
    return group.timeouts >= TIMEOUTS_IN_A_ROW || !(await simulator.alive());
  }

  // One pass. Returns null, or the error that ends more than this pass (GroupEnds or CannotUnfold).
  async function shootPass(simulator, group, stage, pass) {
    const where = `${pass.id} on ${simulator.name}`;
    const { ordered, record, recordRest, finish } = recorder.begin(pass, where);

    async function body(passCheck) {
      const device = on(simulator, passCheck);
      let want; // the pass's picture size, from the probes
      let restarts = 0; // for Expo Go's own screen, at most PASS_RESTARTS in a pass
      let welcomeRestarted = false;

      // After a turn that failed: the simulator is booted again and the app opened, for one more try. A timeout
      // counts as one in a row, so when that try times out too the group ends (TIMEOUTS_IN_A_ROW).
      const bootAfterTurn = async (error) => {
        if (error instanceof OutOfTime) throw error;
        passCheck();
        if (error instanceof CallTimedOut) group.timeouts += 1;
        log(`${where}: ${shortReason(error)}`);
        await bootAgain(stage, device);
        await device.wait(options.settleMs);
        await startApp(group, stage, device);
      };

      const turn = async (orientation) => {
        try {
          await device.rotate(orientation);
        } catch (error) {
          await bootAfterTurn(error);
          await device.rotate(orientation);
        }
        await device.wait(options.settleMs);
      };

      // Expo Go's sheet or its own screen in a picture: starts the app again. False when the pass has done that
      // often enough; a sheet that comes back ends the group.
      const restart = async (seen, what) => {
        if (seen === 'sheet') {
          await presetAgain(group, stage, device);
        } else {
          if (restarts >= PASS_RESTARTS) return false;
          restarts += 1;
          log(`${where}: ${what}: ${CLIENT_SCREEN}; starting the app again (${restarts} of ${PASS_RESTARTS})`);
          await endApp(stage, device);
        }
        await startApp(group, stage, device);
        return true;
      };

      // The size of the app's picture as the simulator stands; null when the app was started again instead.
      const appSize = async (what) => {
        const data = await device.screenshot(pass.display);
        const seen = await lookOf(data);
        if (seen === 'app') {
          group.timeouts = 0;
          return pngSize(data);
        }
        if (seen === 'black') throw new Error(`${pass.hinge ? 'cannot unfold: ' : ''}the display is black`);
        if (!(await restart(seen, what))) throw new Error(CLIENT_SCREEN);
        return null;
      };

      // The size of the picture with the simulator turned this way.
      const probe = async (orientation) => {
        for (;;) {
          await turn(orientation);
          const size = await appSize(`the ${orientation} probe`);
          if (size) return size;
        }
      };

      // A folding simulator: turned by the UI test until its picture has the pass's shape. The app is in front at
      // every look, since the picture turns with the app. An orientation counts as tried only when a run of its own
      // set it: one that also moves the hinge may lose the turn. The size, or null when neither gives the shape.
      const probeShape = async () => {
        if (!stage.inFront) await startApp(group, stage, device);
        const tried = new Set();
        let bootedAgain = false;
        for (;;) {
          const size = await appSize('the probe');
          if (!size) continue;
          if (shapeOf(size) === pass.orientation) return size;
          if (stage.turnedAlone) tried.add(stage.turned);
          const next = TURNS[pass.hinge][pass.orientation].find((name) => !tried.has(name));
          if (!next) return null;
          try {
            await pose(device, stage, { orientation: next });
          } catch (error) {
            // A test that was never built is not the simulator's fault.
            if (bootedAgain || hinge.error) throw error;
            bootedAgain = true;
            await bootAfterTurn(error);
            continue;
          }
          await device.wait(options.settleMs);
          await startApp(group, stage, device);
        }
      };

      // After the app was started again in the middle of the pass: turned for the pass as before.
      const turnBack = async () => {
        if (!pass.hinge) await turn(pass.orientation);
        else if (!(await probeShape())) throw new Error(DOES_NOT_TURN);
      };
      const recover = async (seen, what) => {
        if (!(await restart(seen, what))) return false;
        await turnBack();
        return true;
      };

      want = pass.hinge ? await probeShape() : await probe('portrait');
      if (!want) {
        recordRest(DOES_NOT_TURN);
        return;
      }
      if (pass.orientation === 'landscape' && !pass.hinge) {
        const portrait = want;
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
        group.timeouts = 0;
        return shot;
      };

      // After a screen that failed: when the simulator is gone, the rest of the group goes with it.
      const mustAnswer = async (error) => {
        passCheck();
        const timedOut = error instanceof OutOfTime || error instanceof CallTimedOut;
        if (await stoppedAnswering(group, simulator, timedOut)) throw new GroupEnds(STOPPED_ANSWERING);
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
          await mustAnswer(error);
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
            await mustAnswer(error);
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
            await endApp(stage, device);
            await startApp(group, stage, device);
            await turnBack();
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
      else if (await stoppedAnswering(group, simulator, error instanceof CallTimedOut)) ends = new GroupEnds(STOPPED_ANSWERING);
    }
    if (stopper.stopping) return null;
    // Not left sideways for the next pass, or the next run. The next pass turns it upright too, so a failure
    // here shows there. A folding simulator is turned at the start of every stage and pass.
    if (pass.orientation === 'landscape' && !pass.hinge && !ends) await simulator.rotate('portrait').catch(() => {});
    if (stopper.stopping) return null;
    finish();
    return ends;
  }

  // Boots the group's simulator with Expo Go installed.
  async function prepare(simulator, device) {
    const began = Date.now();
    await bootUp(device);
    log(`${device.name}: booted after ${seconds(began)}${simulator.created ? ' (new)' : ''}`);
    if (simulator.created) await device.wait(NEW_SIMULATOR_SETTLES * options.settleMs);
    if ((await device.expoGoVersion()) !== expoGo.version) {
      await device.installExpoGo();
      log(`${device.name}: Expo Go installed`);
    }
  }

  // The preset is done in every run: it costs one more boot, and what an earlier run left does not matter.
  async function preset(device) {
    await device.presetExpoGo();
    await bootUp(device);
    log(`${device.name}: Expo Go preset, booted again`);
  }

  // All passes of one device type, on its simulator, which is shut down at the end whatever happened.
  async function shootGroup(group) {
    const left = new Set(group.stages.flatMap((stage) => stage.passes));
    const giveUp = (gone, reason) => {
      for (const pass of gone.filter((one) => left.delete(one))) recorder.recordAll(pass, reason);
    };
    let simulator;
    let nextTurn = null; // while this group has the first-start turn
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
      nextTurn = await firstStartTurn();
      await preset(device);
      for (const stage of group.stages) {
        try {
          if (stage.hinge) await moveHinge(device, stage);
          // After the hinge test the app is not in front, so it is opened again.
          const began = Date.now();
          await startApp(group, stage, device);
          if (!bundled) log(`Metro: first bundle ready after ${seconds(began)}`);
          bundled = true;
          nextTurn();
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
      if (stopper.stopping) return;
      if (error instanceof AppNotLoading) printMetroLog('shoot-ios', metroLog);
      giveUp([...left], shortReason(error));
    } finally {
      nextTurn?.();
      // Once more when it fails: the next group's simulator would come on top of this one.
      if (simulator && !stopper.stopping && !(await shutDown(simulator)) && !stopper.stopping) await shutDown(simulator);
    }
  }

  const shootGroups = async () => {
    if (passes.some((pass) => pass.hinge)) {
      const began = Date.now();
      try {
        hinge.build = await buildHinge({
          projectDir: options.hingeProject,
          cacheDir: options.hingeCache,
          tools: toolFiles,
        });
        log(`the hinge test: ready after ${seconds(began)}`);
      } catch (error) {
        hinge = { error };
        if (!stopper.stopping) log(shortReason(error));
      }
    }
    const queue = [...groups];
    const work = async () => {
      while (queue.length > 0 && !stopper.stopping) await shootGroup(queue.shift());
    };
    // All of them to their end, also when one breaks: each shuts its simulator down.
    const ended = await Promise.allSettled(Array.from({ length: workerCount }, work));
    const broken = ended.find((one) => one.status === 'rejected');
    if (broken) throw broken.reason;
  };

  const metro = {
    npx: toolFiles.npx,
    port: options.metroPort,
    project: options.project,
    hostname: HOST,
    logFile: metroLog,
  };
  return runLane(
    { platform: 'ios', metro, lane, passes, recorder, results, stop: stopAll, stopper, log },
    shootGroups,
  );
}

// Set once the out folder exists; until then a signal ends the process the default way.
let stopper = { stopping: false };

runMain('shoot-ios', main, () => stopper.stopping);
