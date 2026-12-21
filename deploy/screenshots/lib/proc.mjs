// The one layer that starts processes for the native lanes (adb, the emulator, simctl, Metro), always with a limit.
// Every child runs in its own process group, so a hung one is killed with everything it started.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, openSync } from 'node:fs';

// Windows has no process groups: there a kill reaches the child alone (the lanes run on Linux and macOS).
const GROUPS = process.platform !== 'win32';

// After a child exits, how long its output may take to close: something it started in the background can
// hold the pipes open (adb's server does when the first call starts it).
const CLOSE_GRACE_MS = 1000;

// IZI_* are for tests only.
export function tools(env = process.env) {
  return {
    adb: env.IZI_ADB || 'adb',
    emulator: env.IZI_EMULATOR || 'emulator',
    avdmanager: env.IZI_AVDMANAGER || 'avdmanager',
    npx: env.IZI_NPX || 'npx',
    xcrun: env.IZI_XCRUN || 'xcrun',
    xcodebuild: env.IZI_XCODEBUILD || 'xcodebuild',
    plutil: env.IZI_PLUTIL || 'plutil',
  };
}

// The children run() is waiting for.
const running = new Set();

// Kills every child run() is waiting for, each with its group; their calls then answer with code null. For a
// lane that stops: a long call (xcodebuild) would outlive it.
export function killRunning() {
  for (const child of running) killGroup(child);
}

function killGroup(child) {
  if (!child.pid) return;
  if (GROUPS) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // The group is gone already.
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // Gone already.
  }
}

// Never rejects for an exit code or a timeout: { code, stdout (Buffer), stderr (text), timedOut }. On the
// timeout the whole group gets SIGKILL (code null). A file that cannot be started gives code null and the
// reason in stderr.
export function run(file, args, { timeoutMs, input, env, cwd } = {}) {
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) {
    return Promise.reject(new TypeError('run needs timeoutMs'));
  }
  return new Promise((resolve) => {
    const stdout = [];
    let stderr = '';
    let code = null;
    let timedOut = false;
    let settled = false;
    let timer;
    let grace;
    const finish = () => {
      if (settled) return;
      settled = true;
      running.delete(child);
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({ code: timedOut ? null : code, stdout: Buffer.concat(stdout), stderr, timedOut });
    };

    let child;
    try {
      child = spawn(file, args, {
        cwd,
        env,
        detached: GROUPS,
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      stderr = `cannot start ${file}: ${error.message}`;
      finish();
      return;
    }
    running.add(child);

    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    if (input !== undefined) {
      child.stdin.on('error', () => {}); // a child that exits without reading its input
      child.stdin.end(input);
    }
    child.on('error', (error) => {
      stderr += `${stderr ? '\n' : ''}cannot start ${file}: ${error.message}`;
      code = null;
      finish();
    });
    child.on('exit', (exitCode) => {
      code = exitCode;
      // It ended in time: the limit no longer applies while its output closes.
      clearTimeout(timer);
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish();
      }, CLOSE_GRACE_MS);
    });
    child.on('close', finish);
    timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, timeoutMs);
  });
}

// A long-running child (the emulator, Metro): stdout and stderr are appended to logFile. `exited` resolves
// with the exit code (null when killed or never started); stop() kills the whole group and may be called
// any number of times.
export function start(file, args, { env, cwd, logFile }) {
  const fd = openSync(logFile, 'a');
  let child;
  try {
    child = spawn(file, args, { cwd, env, detached: GROUPS, stdio: ['ignore', fd, fd], windowsHide: true });
  } finally {
    closeSync(fd);
  }
  const exited = new Promise((resolve) => {
    child.once('exit', (exitCode) => resolve(exitCode));
    child.once('error', (error) => {
      try {
        appendFileSync(logFile, `cannot start ${file}: ${error.message}\n`);
      } catch {
        // The log is only for reading later.
      }
      resolve(null);
    });
  });
  let stopped = false;
  return {
    pid: child.pid,
    exited,
    stop() {
      if (stopped) return;
      stopped = true;
      killGroup(child);
    },
  };
}
