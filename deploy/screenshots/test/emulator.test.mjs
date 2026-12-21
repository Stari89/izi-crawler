import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEmulator, displaySize, tapTarget, uiNodes } from '../lib/emulator.mjs';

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

// adb whose uiautomator dump fails the first $FAILS times the way Android does: the error on stdout, exit
// code 0, no file written. `exec-out` passes no exit code either: cat of a missing file is text on stdout.
function dumpingAdb(fails) {
  return `echo "$*" >> "$LOG"
D=$(dirname "$LOG")
case "$*" in
  *"shell rm -f /sdcard/u.xml") rm -f "$D/u.xml" ;;
  *"shell uiautomator dump /sdcard/u.xml")
    n=$(cat "$D/dumps" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$D/dumps"
    if [ "$n" -le ${fails} ]; then echo "ERROR: could not get idle state."; exit 0; fi
    echo '<hierarchy rotation="0"><node text="Fresh" bounds="[0,0][10,10]" /></hierarchy>' > "$D/u.xml"
    echo "UI hierchary dumped to: /sdcard/u.xml" ;;
  *"exec-out cat /sdcard/u.xml") cat "$D/u.xml" 2>/dev/null || echo "cat: /sdcard/u.xml: No such file or directory" ;;
esac
exit 0`;
}

const dumpCalls = (lines) =>
  lines.flatMap((line) => /(rm|uiautomator|exec-out) (?:-f|dump|cat) \/sdcard\/u\.xml$/.exec(line)?.[1] ?? []);

test('uiDump removes the old dump and tries again when the dump fails', { skip }, async () => {
  const fake = fakeTools(dumpingAdb(1));
  writeFileSync(path.join(fake.dir, 'u.xml'), '<hierarchy><node text="Stale" bounds="[0,0][1,1]" /></hierarchy>');
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    const xml = await emulator.uiDump();
    assert.match(xml, /text="Fresh"/);
    assert.deepEqual(dumpCalls(fake.logLines()), ['rm', 'uiautomator', 'rm', 'uiautomator', 'exec-out']);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('uiDump rejects with the reason when every try fails, never returning an old dump', { skip }, async () => {
  const fake = fakeTools(dumpingAdb(99));
  writeFileSync(path.join(fake.dir, 'u.xml'), '<hierarchy><node text="Stale" bounds="[0,0][1,1]" /></hierarchy>');
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    await assert.rejects(emulator.uiDump(), /^Error: uiautomator dump failed: ERROR: could not get idle state\.$/);
    assert.deepEqual(dumpCalls(fake.logLines()), ['rm', 'uiautomator', 'rm', 'uiautomator', 'rm', 'uiautomator']);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('uiNodes reads every node with its attributes', () => {
  const xml =
    '<hierarchy><node text="This is the developer menu" package="host.exp.exponent" bounds="[0,0][1,1]" />' +
    '<node text="A &amp; B" package="x" bounds="[0,0][1,1]" /></hierarchy>';
  assert.deepEqual(
    uiNodes(xml).map((node) => [node.text, node.package]),
    [['This is the developer menu', 'host.exp.exponent'], ['A & B', 'x']],
  );
});

test('kill stops the emulator at once, without waiting for adb to answer', { skip }, async () => {
  // adb's `emu kill` hangs; the emulator writes its pid.
  const fake = fakeTools('echo "$*" >> "$LOG"\ncase "$*" in *"emu kill") exec sleep 60 ;; esac\nexit 0');
  const pidFile = path.join(fake.dir, 'emulator.pid');
  writeFileSync(fake.tools.emulator, `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 60\n`);
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools, adbTimeoutMs: 3000 });
  try {
    for (let i = 0; i < 40 && !existsSync(pidFile); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    const pid = Number(readFileSync(pidFile, 'utf8'));
    const killing = emulator.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    assert.equal(alive, false, 'the emulator still runs while adb has not answered');
    assert.ok(fake.logLines().some((line) => line.endsWith('emu kill')), 'adb was not asked');
    await killing;
  } finally {
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('back sends the Back key, forceStop stops Expo Go', { skip }, async () => {
  const fake = fakeTools(RECORD);
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    await emulator.back();
    assert.equal(fake.logLines().at(-1), '-s emulator-5554 shell input keyevent BACK');
    await emulator.forceStop();
    assert.equal(fake.logLines().at(-1), '-s emulator-5554 shell am force-stop host.exp.exponent');
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

// adb that roots as a google_apis image does ($REFUSE=1: as a production build does, which refuses), with
// $D/rooted as adbd's state. A pushed file is copied to $D/pushed.
function rootingAdb(refuse) {
  return `echo "$*" >> "$LOG"
D=$(dirname "$LOG")
case "$*" in
  *" root")
    if [ ${refuse} = 1 ]; then echo "adbd cannot run as root in production builds"; exit 0; fi
    touch "$D/rooted"; echo "restarting adbd as root" ;;
  *" unroot") rm -f "$D/rooted"; echo "restarting adbd as non root" ;;
  *"shell id -u") if [ -e "$D/rooted" ]; then echo 0; else echo 2000; fi ;;
  *"shell stat -c %u:%g /data/data/host.exp.exponent") echo "10234:10234" ;;
  *" push "*) set -- $*; cp "$4" "$D/pushed"; echo "1 file pushed" ;;
esac
exit 0`;
}

const PREFS = '/data/data/host.exp.exponent/shared_prefs';
const PREFS_FILE = `${PREFS}/host.exp.exponent.SharedPreferences.xml`;

test('presetExpoGo writes the onboarding flag as root, with the app as owner, and unroots', { skip }, async () => {
  const fake = fakeTools(rootingAdb(0));
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    assert.equal(await emulator.presetExpoGo(), true);
    const calls = fake.logLines().map((line) => line.replace('-s emulator-5554 ', ''));
    const at = (call) => {
      const index = calls.indexOf(call);
      assert.ok(index >= 0, `${call} not in ${calls.join(' | ')}`);
      return index;
    };
    const push = calls.findIndex((call) => call.startsWith('push ') && call.endsWith(` ${PREFS_FILE}`));
    const order = [
      at('root'),
      at('shell stat -c %u:%g /data/data/host.exp.exponent'),
      at(`shell mkdir -p ${PREFS}`),
      push,
      at(`shell chown 10234:10234 ${PREFS} ${PREFS_FILE}`),
      at(`shell chmod 771 ${PREFS}`),
      at(`shell chmod 660 ${PREFS_FILE}`),
      at(`shell restorecon -R ${PREFS}`),
      at('unroot'),
    ];
    assert.deepEqual([...order].sort((a, b) => a - b), order, calls.join(' | '));
    assert.equal(calls.at(-1), 'shell id -u'); // it waited for adbd after the unroot
    assert.equal(existsSync(path.join(fake.dir, 'rooted')), false);
    assert.equal(
      readFileSync(path.join(fake.dir, 'pushed'), 'utf8'),
      "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n" +
        '    <boolean name="is_onboarding_finished" value="true" />\n</map>\n',
    );
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('presetExpoGo returns false when root is refused, writes nothing and still unroots', { skip }, async () => {
  const fake = fakeTools(rootingAdb(1));
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools });
  try {
    const reasons = [];
    assert.equal(await emulator.presetExpoGo({ onFailure: (reason) => reasons.push(reason) }), false);
    const calls = fake.logLines().map((line) => line.replace('-s emulator-5554 ', ''));
    assert.ok(!calls.some((call) => /^(push|shell (mkdir|chown|chmod|restorecon))/.test(call)), calls.join(' | '));
    assert.ok(calls.includes('unroot'), calls.join(' | '));
    assert.deepEqual(reasons, ['adb root was refused: adbd cannot run as root in production builds']);
  } finally {
    await emulator.kill();
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('presetExpoGo never throws, also when adb hangs', { skip }, async () => {
  const fake = fakeTools('echo "$*" >> "$LOG"\nexec sleep 60');
  const emulator = await createEmulator({ port: 5554, logFile: fake.logFile, tools: fake.tools, adbTimeoutMs: 200 });
  try {
    const began = Date.now();
    assert.equal(await emulator.presetExpoGo({ waitMs: 600 }), false);
    assert.ok(Date.now() - began < 5000, `took ${Date.now() - began} ms`);
    assert.ok(fake.logLines().some((line) => line.endsWith(' unroot')), 'no unroot');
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
