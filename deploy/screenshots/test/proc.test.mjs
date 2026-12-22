import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sleep } from '../lib/lane.mjs';
import { killRunning, run, start, tools } from '../lib/proc.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

// Gone: no such process, or a zombie (dead, waiting for a parent that does not reap it: the test runner is
// PID 1 in a container started without --init, and orphans land there).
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

// A node script that starts `sleep 60` in its own group, writes "<its pid> <sleep's pid>" to pidFile and
// stays.
const parentOfSleep = (pidFile, say = '') => `
  const { spawn } = require('node:child_process');
  const { writeFileSync } = require('node:fs');
  ${say ? `process.stdout.write(${JSON.stringify(say)});` : ''}
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + child.pid);
  setInterval(() => {}, 1000);
`;

async function readPids(pidFile) {
  for (let i = 0; i < 100 && !existsSync(pidFile); i += 1) await sleep(50);
  return readFileSync(pidFile, 'utf8').trim().split(' ').map(Number);
}

test('run returns stdout and the exit code', { skip }, async () => {
  const result = await run(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)'], {
    timeoutMs: 5000,
  });
  assert.equal(result.code, 3);
  assert.equal(result.stdout.toString(), 'hi');
  assert.equal(result.timedOut, false);
});

test('run passes its input', { skip }, async () => {
  const result = await run(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
    timeoutMs: 5000,
    input: 'no\n',
  });
  assert.equal(result.stdout.toString(), 'no\n');
  assert.equal(result.code, 0);
});

test('run returns after its timeout and leaves no process', { skip }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proc-'));
  try {
    const pidFile = path.join(dir, 'pids');
    const began = Date.now();
    const result = await run(process.execPath, ['-e', parentOfSleep(pidFile)], { timeoutMs: 500 });
    assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
    assert.equal(result.timedOut, true);
    assert.equal(result.code, null);
    const pids = await readPids(pidFile);
    await sleep(1000);
    for (const pid of pids) assert.ok(gone(pid), `process ${pid} is still there`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// As adb does when its first call starts the adb server: the child exits, something it started keeps the
// output open.
test('run returns when the child exits and a background process holds its output', { skip }, async () => {
  const began = Date.now();
  const result = await run('sh', ['-c', 'sleep 3 & echo hi; exit 4'], { timeoutMs: 10000 });
  assert.ok(Date.now() - began < 2500, `took ${Date.now() - began} ms`);
  assert.equal(result.code, 4);
  assert.equal(result.stdout.toString(), 'hi\n');
  assert.equal(result.timedOut, false);
});

// The child exits in time; its time limit passes only while the output is still held open. That is no timeout.
test('a child that exited before its limit is not reported as timed out', { skip }, async () => {
  const result = await run('sh', ['-c', 'sleep 3 & echo hi; exit 4'], { timeoutMs: 400 });
  assert.equal(result.timedOut, false);
  assert.equal(result.code, 4);
  assert.equal(result.stdout.toString(), 'hi\n');
});

test('run reports a file that cannot be started', { skip }, async () => {
  const result = await run('/no/such/file', [], { timeoutMs: 1000 });
  assert.equal(result.code, null);
  assert.equal(result.timedOut, false);
  assert.ok(result.stderr.length > 0);
});

test('run needs a timeout', { skip }, async () => {
  await assert.rejects(run(process.execPath, ['-e', ''], {}), /timeoutMs/);
});

test('start logs and stop kills the group', { skip }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proc-'));
  try {
    const pidFile = path.join(dir, 'pids');
    const logFile = path.join(dir, 'log');
    const started = start(process.execPath, ['-e', parentOfSleep(pidFile, 'up\n')], { logFile });
    assert.ok(started.pid > 0);
    const pids = await readPids(pidFile);
    started.stop();
    started.stop();
    assert.equal(await started.exited, null);
    assert.match(readFileSync(logFile, 'utf8'), /up/);
    await sleep(500);
    for (const pid of pids) assert.ok(gone(pid), `process ${pid} is still there`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tools reads the test overrides', () => {
  assert.deepEqual(tools({ IZI_ADB: '/x/adb' }), {
    adb: '/x/adb',
    emulator: 'emulator',
    avdmanager: 'avdmanager',
    npx: 'npx',
    xcrun: 'xcrun',
    xcodebuild: 'xcodebuild',
    plutil: 'plutil',
  });
  assert.deepEqual(
    [tools({ IZI_XCRUN: '/x/a' }).xcrun, tools({ IZI_XCODEBUILD: '/x/b' }).xcodebuild, tools({ IZI_PLUTIL: '/x/c' }).plutil],
    ['/x/a', '/x/b', '/x/c'],
  );
});

test('killRunning ends the calls in progress and leaves no process', { skip }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'proc-'));
  try {
    const pidFile = path.join(dir, 'pids');
    const call = run(process.execPath, ['-e', parentOfSleep(pidFile)], { timeoutMs: 60000 });
    const pids = await readPids(pidFile);
    killRunning();
    const result = await call;
    assert.equal(result.code, null);
    assert.equal(result.timedOut, false);
    await sleep(200);
    assert.deepEqual(pids.filter((pid) => !gone(pid)), []);
    killRunning(); // nothing left to kill
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
