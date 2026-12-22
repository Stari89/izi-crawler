// What the fake xcrun, plutil and xcodebuild share. State lives in $FAKE_IOS_STATE:
//   sim-<udid>.json        one simulator (name, device type, Booted or Shutdown, app, route, orientation, ...)
//   containers/<udid>/     Expo Go's app and data folders, made by `install`
//   calls.log              every call: `simctl ...`, `plutil ...`, `xcodebuild ...`
// The switches come from the JSON in $FAKE_IOS:
//   noBoot: [name]          that simulator's `bootstatus` never returns
//   portraitOnly: true      the picture never turns (a branch without the rotation unlock)
//   welcomeFirst: [route]   the first screenshot after the first opening of that route shows Welcome
//   hangAfter: { name: n }  after n screenshots every simctl call for that simulator sleeps for ever
//   guestHangsAfter: { name: n }  the same, but only for the calls that reach into the simulator (spawn, openurl,
//                           terminate, io): list, boot and shutdown answer
//   hungBoots: { name: { boots: [n], calls: [command], after: n } }  after those boots of that simulator, counted from
//                           1, those of the calls that reach into it hang until it is shut down and booted again; with
//                           'openurl' among them the hinge test fails too; `after` (0): so many spawns still answer
//   turnFails: { name: n }  that simulator's first n hinge tests that set only the orientation fail
//   shutdownFails: { name: n }  that simulator's first n shutdowns after its first screenshot fail
//   slowShutdownMs: { name: ms }  that simulator's shutdowns take that long, as a guest that hangs does
//   openFails: { name: n }  that simulator's first n openurl calls fail, as one did on the Mac after a reboot
//   stickySheet: true       the preset does not stop Expo Go's sheet
//   sheetOnce: [name]       that simulator's first app start shows the sheet, preset or not
//   sheetAfter: { name: n } the sheet comes up on that simulator after n screenshots, once
//   errorFirst: n           the first n app starts show Expo Go's white error screen; { name: n } counts that
//                           simulator's starts only
//   errorOnce: [route]      that route's first picture shows the error screen
//   hungTerminates: { name: n }  that simulator's first n terminates never return
//   shutdownFailsAfterOpen: [name]  that simulator's shutdowns fail once an openurl was sent
//   noBootAfter: { name: n } that simulator never boots again after n boots
//   errorRoutes: [route]    that route always shows the error screen
//   blackFirst: { name: n } that simulator's first n screenshots are all black
//   hungShots: { name: [n] } those screenshots of that simulator, counted from 1, never return
//   blackRoutes: [route]    that route is shot all black
//   metroDown: true         Metro exits at once
//   createFails: [deviceType]
//   hingeFails: true        the hinge test fails
//   hingeStuck: true        the hinge test succeeds and the hinge stays where it was (an orientation is still set)
//   xcodeVersion: text     what `xcodebuild -version` says
//   bothLosesTurn: true     a hinge test that sets both moves the hinge and ignores the orientation
//   buildFails: true        the hinge test does not build
//   buildHangs: true        the hinge test builds for ever
// As measured on the Mac: the sheet comes up at every app start unless both preset keys are in the plist and
// they were written while the simulator was shut down (a booted one's preferences daemon writes its own copy
// back).
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const stateDir = process.env.FAKE_IOS_STATE;
export const switches = JSON.parse(process.env.FAKE_IOS || '{}');

export function readJson(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}

// Replaced in one rename, so a reader never sees half a file.
export function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(value));
  renameSync(`${file}.${process.pid}.tmp`, file);
}

export const simFile = (udid) => path.join(stateDir, `sim-${udid}.json`);
export const readSim = (udid) => readJson(simFile(udid), null);
export const writeSim = (sim) => writeJson(simFile(sim.udid), sim);
export const allSims = () =>
  readdirSync(stateDir)
    .filter((name) => /^sim-.*\.json$/.test(name))
    .map((name) => readJson(path.join(stateDir, name)));
export function hungSinceBoot(sim, command) {
  const { boots = [], calls = [], after = 0 } = switches.hungBoots?.[sim.name] ?? {};
  return boots.includes(sim.boots) && calls.includes(command) && (command !== 'spawn' || sim.spawns >= after);
}
export const containerDir = (udid, kind) => path.join(stateDir, 'containers', udid, kind);

// The screens that look like Welcome: the app as it opens, and / itself.
export const WELCOME_ROUTES = ['app', '/', '/?r=1'];

// A route's flat colour, dark enough never to look like a sheet or Expo Go's own screen.
export function routeColour(route) {
  const key = WELCOME_ROUTES.includes(route) ? 'welcome' : route;
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return [hash & 255, (hash >>> 8) & 255, (hash >>> 16) & 255].map((value) => Math.round(value * 0.75));
}

export function logCall(line) {
  appendFileSync(path.join(stateDir, 'calls.log'), `${line}\n`);
}
