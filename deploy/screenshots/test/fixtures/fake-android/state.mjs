// What the fake adb, emulator, avdmanager and npx share (tests of shoot-android.mjs only).
// State lives as JSON files in $FAKE_ANDROID_STATE; the switches come from the JSON in $FAKE_ANDROID:
//   noBoot: [port]          that emulator never reports a finished boot
//   metroDown: true         npx exits 1 at once
//   portraitOnly: true      a size wider than tall is shot swapped (a branch without the rotation unlock)
//   welcomeFirst: [route]   the first screencap after the first opening of that route in a pass shows Welcome
//   hangAfter: { serial: n } after n screencaps every adb call for that serial sleeps for ever
//   sheetDelayMs: n         Expo Go's sheet comes up n ms after the app starts (default at once)
//   noSheet: true           Expo Go never shows its sheet
//   sheetAfter: n           the sheet comes up once more at the screencap after the first n of that serial
//   stickySheet: true       Back never lowers the sheet
//   rootRefused: true       `adb root` is refused, as on a production build, so Expo Go cannot be preset
//   errorStarts: { serial: n }   the first n app starts of that serial end on Expo Go's error screen
//   errorStays: [serial]    every app start of that serial ends on the error screen
//   silentStarts: { serial: n }  the first n app starts of that serial load nothing: no sheet, no error
//   errorAfter: { serial: n }    the error screen comes once, at the screencap after the first n of that serial
//   errorRoutes: [route]    opening that route ends on the error screen
//   linksIgnoredFirstStart: [serial]  after the first app start of that serial, links do not take (Welcome
//                           stays) until the app is started again
// As the real Expo Go does: its sheet comes up at every app start until the onboarding flag is in its
// preferences, and once more at the first start that loads the app when it is (preset); Back lowers it, and Back with no sheet
// up leaves the app (counted in strayBacks). The error screen stays until `am force-stop`. uiautomator cannot dump while the app is in front and no sheet
// is up ("could not get idle state").
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const stateDir = process.env.FAKE_ANDROID_STATE;
export const switches = JSON.parse(process.env.FAKE_ANDROID || '{}');

export function readJson(name, fallback) {
  const file = path.join(stateDir, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}

// Replaced in one rename, so a reader never sees half a file.
export function writeJson(name, value) {
  const file = path.join(stateDir, name);
  writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(value));
  renameSync(`${file}.${process.pid}.tmp`, file);
}

export const deviceFile = (serial) => `${serial}.json`;

export function logCall(line) {
  appendFileSync(path.join(stateDir, 'calls.log'), `${line}\n`);
}

// The routes that show Welcome: the app's bare address, / and the way the shooter opens /.
export const WELCOME_ROUTES = ['app', '/', '/?r=1'];

// One flat colour per route (the hash of shoot-web.test.mjs's fixture). Welcome hashes the word itself,
// whose grey is far from the grey of every route the tests open.
export function routeColour(route) {
  const key = WELCOME_ROUTES.includes(route) ? 'welcome' : route;
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return [hash & 255, (hash >>> 8) & 255, (hash >>> 16) & 255];
}

// The sheet as a picture: white over the bottom third of the screen, as Expo Go's is.
export const SHEET_COLOUR = [255, 255, 255];

// Expo Go's error screen ("Something went wrong"): one flat blue, as measured on the real one.
export const CLIENT_ERROR_COLOUR = [27, 115, 180];
