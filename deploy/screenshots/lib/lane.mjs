// What every shooter (web, Android, ...) shares: the results file, timeouts, short reasons and stop signals.
import { renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Rejects with `timed out after <n> s` when the work takes longer than ms.
export function withTimeout(work, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

// Thrown by a check once its time limit has passed or the lane is stopping.
export class OutOfTime extends Error {}

// Runs work(check) under a limit. When the limit passes, check() throws from then on, so the work stops at
// its next step; the work is awaited to its end (every step is a call with its own limit) before the
// timeout is thrown, so nothing it still does overlaps what comes next on the same device.
export async function bounded(ms, work, outerCheck) {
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

const two = (number) => String(number).padStart(2, '0');

// A duration as m:ss.
export function minutes(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

// The time since `since` (a Date.now()) in whole seconds.
export const seconds = (since) => `${Math.round((Date.now() - since) / 1000)} s`;

// The lane's progress log: log(text) prints `[HH:MM:SS +mm:ss] <lane>: <text>` to stderr, the clock in UTC
// and the time since the log was created. The text must hold only the shooter's own words and what it has
// checked (pass ids, serials, numbers, safe routes, slugs, short reasons): nothing else from the branch.
export function createLog(lane, { now = Date.now, write = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const began = now();
  return (text) => {
    const at = now();
    const clock = new Date(at);
    const elapsed = Math.max(0, Math.floor((at - began) / 1000));
    const time = `${two(clock.getUTCHours())}:${two(clock.getUTCMinutes())}:${two(clock.getUTCSeconds())}`;
    write(`[${time} +${two(Math.floor(elapsed / 60))}:${two(elapsed % 60)}] ${lane}: ${text}`);
  };
}

// The first line of the error, at most 120 characters: what the page shows for a missing screenshot.
export function shortReason(error) {
  const line = String(error?.message ?? error).split('\n')[0].trim();
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

// Where a screenshot goes, relative to the lane's out folder.
export function shotFile(platform, passId, slug) {
  return `${platform}/${passId}/${slug}.png`;
}

// results-<platform>.json: { platform, shots: [ { passId, screenIndex, file } | { passId, screenIndex, missing } ] }.
// Finished passes come first, then what the passes in progress have recorded so far, so a run that is stopped
// still keeps what it shot. A pass's entries are kept in screen order, whatever order they were recorded in.
export function createResults(platform, outDir) {
  const finished = [];
  const inProgress = new Set();
  const inScreenOrder = (entries) => [...entries].sort((a, b) => a.screenIndex - b.screenIndex);

  const results = {
    begin(passId) {
      const entries = [];
      inProgress.add(entries);
      return {
        record(entry) {
          entries.push({ passId, ...entry });
        },
        finish() {
          inProgress.delete(entries);
          finished.push(...inScreenOrder(entries));
          results.write();
        },
      };
    },
    soFar() {
      return [...finished, ...[...inProgress].flatMap(inScreenOrder)];
    },
    // Written to a temporary name and renamed, so a reader never sees half a file.
    write() {
      const file = path.join(outDir, `results-${platform}.json`);
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ platform, shots: results.soFar() }, null, 2)}\n`);
      renameSync(temporary, file);
    },
    taken() {
      return results.soFar().filter((entry) => entry.file).length;
    },
  };
  return results;
}

// Keeps what was shot and stops cleanly: the runner signals a step that runs out of time, and
// run-in-container.sh passes that on with docker stop. Only the first signal counts.
export function onStop({ name, results, stop, graceMs = 5000 }) {
  const state = { stopping: false };
  const handle = (signal) => {
    if (state.stopping) return;
    state.stopping = true;
    const code = signal === 'SIGINT' ? 130 : 143;
    try {
      results.write();
      console.error(`${name}: stopped by ${signal}; kept ${results.taken()} screenshots`);
    } catch (error) {
      console.error(`${name}: stopped by ${signal}; could not write the results: ${shortReason(error)}`);
    }
    const stopping = Promise.resolve()
      .then(stop)
      .catch(() => {});
    Promise.race([stopping, sleep(graceMs)]).finally(() => process.exit(code));
  };
  process.on('SIGTERM', () => handle('SIGTERM'));
  process.on('SIGINT', () => handle('SIGINT'));
  return {
    get stopping() {
      return state.stopping;
    },
  };
}
