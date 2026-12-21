// CI only, inside the emulator container (run-in-container.sh emulator): boots one real emulator with the
// lane's flags, sets a display size and checks one screenshot of the home screen has exactly that size.
// Prints `smoke: 948x1048` and exits 0, or prints what it got, `adb devices` and the end of the emulator's
// log and exits 1. Always kills the emulator.
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEmulator } from '../lib/emulator.mjs';
import { sleep } from '../lib/lane.mjs';
import { pngSize } from '../lib/png.mjs';
import { run, tools } from '../lib/proc.mjs';

const WIDTH = 948;
const HEIGHT = 1048;
const PORT = 5554;
const BOOT_TIMEOUT_MS = 300000;
// The container's own folder: the mounted work folder belongs to the runner's user, not to shooter.
const logFile = path.join(tmpdir(), `emulator-${PORT}.log`);

const seconds = (since) => `${Math.round((Date.now() - since) / 1000)} s`;
const began = Date.now();
let emulator;
let ok = false;
try {
  emulator = await createEmulator({ port: PORT, logFile, tools: tools() });
  console.log(`smoke: AVD created, emulator started (${seconds(began)})`);
  await emulator.waitForBoot(BOOT_TIMEOUT_MS);
  console.log(`smoke: booted (${seconds(began)})`);
  await emulator.setDisplay({ width: WIDTH, height: HEIGHT, density: 480 });
  await sleep(5000);
  const size = pngSize(await emulator.screencap());
  if (size?.width === WIDTH && size?.height === HEIGHT) {
    console.log(`smoke: ${WIDTH}x${HEIGHT}`);
    ok = true;
  } else {
    console.log(`smoke: the screenshot is ${size.width}x${size.height}, expected ${WIDTH}x${HEIGHT}`);
  }
} catch (error) {
  console.log(`smoke: ${error.message} (after ${seconds(began)})`);
}

if (!ok) {
  const devices = await run(tools().adb, ['devices'], { timeoutMs: 10000 });
  console.log(`adb devices:\n${devices.stdout.toString().trim()}${devices.stderr ? `\n${devices.stderr.trim()}` : ''}`);
  const log = existsSync(logFile) ? readFileSync(logFile, 'utf8').trimEnd().split('\n').slice(-40).join('\n') : '(none)';
  console.log(`the emulator's log, last 40 lines:\n${log}`);
}
await emulator?.kill();
process.exit(ok ? 0 : 1);
