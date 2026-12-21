// What the native shooters (Android, iOS) share around their own device work: recording a pass, Metro's life,
// and the end of a run.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { minutes, seconds, shortReason, withTimeout } from './lane.mjs';
import { metroReady, portInUse, startMetro, tail } from './metro.mjs';
import { UsageError } from './options.mjs';
import { orderScreens, safeRoute } from './routes.mjs';

const METRO_LOG_LINES = 40;

// A temporary folder that is removed on every exit of the process, a signal's included (onStop exits).
export function temporaryFolder(prefix) {
  const folder = mkdtempSync(path.join(tmpdir(), prefix));
  process.on('exit', () => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Only a temporary folder: the exit code stays what it is.
    }
  });
  return folder;
}

// Records the passes in the results and the log.
export function createRecorder({ results, screens, passes, log }) {
  const totalShots = passes.length * screens.length;
  let passesDone = 0;

  // How a screen is named in the log: its route when the route is safe, else its slug (main's own).
  const screenName = (screen) => (safeRoute(screen.route) ? screen.route : screen.slug);

  // A results file that cannot be written now does not end the run: what is recorded stays in memory, and the
  // write at the end of the run reports it.
  const finish = (passResults) => {
    passesDone += 1;
    try {
      passResults.finish();
    } catch (error) {
      log(`cannot write the results: ${shortReason(error)}`);
    }
  };

  return {
    // A pass that is not shot at all.
    recordAll(pass, reason) {
      log(`${pass.id}: not shot: ${reason}`);
      const passResults = results.begin(pass.id);
      for (const screen of screens) passResults.record({ screenIndex: screen.index, missing: reason });
      finish(passResults);
    },

    // A pass that starts now; `where` names it in the log. `ordered` are the screens in the order to shoot them.
    begin(pass, where) {
      const began = Date.now();
      const passResults = results.begin(pass.id);
      const ordered = orderScreens(screens);
      const left = new Set(ordered.map((screen) => screen.index));
      let taken = 0;
      log(`${where}: started`);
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
      return {
        ordered,
        record,
        // Every screen of the pass that has no entry yet.
        recordRest(reason) {
          for (const screen of ordered) if (left.has(screen.index)) record({ screenIndex: screen.index, missing: reason });
        },
        finish() {
          finish(passResults);
          log(
            `${where}: done, ${taken} of ${screens.length} in ${minutes(Date.now() - began)} ` +
              `(${passesDone} of ${passes.length} passes, ${results.taken()} of ${totalShots} shots)`,
          );
        },
      };
    },
  };
}

// The end of Metro's log, for the run's own log.
export function printMetroLog(name, metroLog) {
  console.error(`${name}: the end of Metro's log:\n${tail(metroLog, METRO_LOG_LINES)}`);
}

// Starts Metro (`metro`: startMetro's options; the process goes into lane.metro), runs shoot() when it is
// ready, and ends the run: `stop` ends Metro and the devices, whatever broke before. Returns the exit code, or
// null when a signal came (onStop exits).
export async function runLane({ platform, metro, lane, passes, recorder, results, stop, stopper, log }, shoot) {
  try {
    log('Metro: starting');
    const began = Date.now();
    let down;
    // Another server there would serve the devices another app.
    if (await portInUse(metro.port)) {
      down = `port ${metro.port} is in use`;
    } else {
      if (stopper.stopping) return null;
      lane.metro = startMetro(metro);
      down = await metroReady(metro.port, lane.metro);
    }
    if (stopper.stopping) return null;
    if (down) {
      log(`Metro: did not start: ${down}`);
      if (lane.metro) printMetroLog(`shoot-${platform}`, metro.logFile);
      for (const pass of passes) recorder.recordAll(pass, 'Metro did not start');
    } else {
      log(`Metro: ready after ${seconds(began)}`);
      await shoot();
    }
  } finally {
    if (!stopper.stopping) {
      try {
        results.write(); // also when something above broke
      } catch (error) {
        log(`cannot write the results: ${shortReason(error)}`);
      }
      await stop();
      await withTimeout(lane.metro?.exited ?? Promise.resolve(), 5000).catch(() => {});
    }
  }
  if (stopper.stopping) return null;

  results.write();
  const taken = results.taken();
  console.log(`${platform}: ${taken} of ${results.soFar().length} screenshots taken`);
  return taken > 0 ? 0 : 1;
}

// Runs main() and exits with its code. Once a signal came, onStop decides the exit: what breaks while the
// devices are stopped does not.
export function runMain(name, main, stopping) {
  main().then(
    (code) => stopping() || process.exit(code),
    (error) => {
      if (stopping()) return;
      console.error(error instanceof UsageError ? `error: ${error.message}` : `${name}: ${shortReason(error)}`);
      process.exit(1);
    },
  );
}
