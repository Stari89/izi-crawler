import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEmulator, displaySize, tapTarget } from '../lib/emulator.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

test('displaySize swaps for landscape', () => {
  assert.deepEqual(displaySize({ width: 1080, height: 2340, orientation: 'landscape' }), { width: 2340, height: 1080 });
  assert.deepEqual(displaySize({ width: 1080, height: 2340, orientation: 'portrait' }), { width: 1080, height: 2340 });
});

test('tapTarget finds the centre of a button', () => {
  const xml =
    '<hierarchy><node text="Other" bounds="[0,0][10,10]" />' +
    '<node text="Continue" resource-id="" bounds="[100,2000][980,2140]" /></hierarchy>';
  assert.deepEqual(tapTarget(xml, { text: 'Continue' }), { x: 540, y: 2070 });
  assert.equal(tapTarget(xml, { resourceId: 'android:id/aerr_wait' }), null);
  assert.equal(tapTarget('', { text: 'Continue' }), null);
});

// Fake Android tools in a temp dir: adb runs `adbBody` (with $LOG the call log), emulator sleeps, avdmanager
// reads its input and succeeds.
function fakeTools(adbBody) {
  const dir = mkdtempSync(path.join(tmpdir(), 'emulator-'));
  const log = path.join(dir, 'adb.log');
  const write = (name, body) => {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const tools = {
    adb: write('adb', `LOG='${log}'\n${adbBody}`),
    emulator: write('emulator', 'exec sleep 60'),
    avdmanager: write('avdmanager', 'cat >/dev/null\nexit 0'),
    npx: 'npx',
  };
  const logLines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  return { dir, tools, logLines, logFile: path.join(dir, 'emulator.log') };
}

const RECORD = 'echo "$*" >> "$LOG"\nexit 0';

test('setDisplay sends size, density and the rotation pin, in order', { skip }, async () => {
  const fake = fakeTools(RECORD);
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    assert.equal(emulator.serial, 'emulator-5554');
    await emulator.setDisplay({ width: 2340, height: 1080, density: 480 });
    assert.deepEqual(fake.logLines().slice(-3), [
      '-s emulator-5554 shell wm size 2340x1080',
      '-s emulator-5554 shell wm density 480',
      '-s emulator-5554 shell wm user-rotation lock 0',
    ]);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test("openUrl quotes the address for the device's shell", { skip }, async () => {
  const fake = fakeTools(RECORD);
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    await emulator.openUrl('exp://10.0.2.2:8081/--/crawls?a=1&b=2');
    const lines = fake.logLines();
    assert.ok(
      lines.at(-1).endsWith("-d 'exp://10.0.2.2:8081/--/crawls?a=1&b=2' host.exp.exponent"),
      lines.at(-1),
    );
    await assert.rejects(emulator.openUrl("exp://x/--/a'b"), /^Error: the address has a quote$/);
    assert.equal(fake.logLines().length, lines.length);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('an adb call that hangs rejects as timed out', { skip }, async () => {
  const fake = fakeTools('exec sleep 60');
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools, adbTimeoutMs: 300 });
  try {
    const began = Date.now();
    await assert.rejects(emulator.shell(['getprop', 'x']), /timed out/);
    assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
    assert.equal(await emulator.alive(), false);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('createEmulator rejects when the AVD cannot be created', { skip }, async () => {
  const fake = fakeTools(RECORD);
  writeFileSync(fake.tools.avdmanager, '#!/bin/sh\necho "Error: no such package" >&2\nexit 1\n');
  try {
    await assert.rejects(
      createEmulator({ port: 5556, logFile: fake.logFile, tools: fake.tools }),
      /^Error: the AVD shots5556 could not be created: Error: no such package$/,
    );
  } finally {
    rmSync(fake.dir, { recursive: true, force: true });
  }
});
