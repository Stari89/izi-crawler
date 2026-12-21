// What the fake xcrun, plutil and xcodebuild share. State lives in $FAKE_IOS_STATE:
//   sim-<udid>.json        one simulator (name, device type, Booted or Shutdown, app, route, orientation, ...)
//   containers/<udid>/     Expo Go's app and data folders, made by `install`
//   calls.log              every call: `simctl ...`, `plutil ...`, `xcodebuild ...`
// The switches come from the JSON in $FAKE_IOS:
//   noBoot: [name]          that simulator's `bootstatus` never returns
//   portraitOnly: true      landscape is shot as portrait (a branch without the rotation unlock)
//   welcomeFirst: [route]   the first screenshot after the first opening of that route shows Welcome
//   hangAfter: { name: n }  after n screenshots every simctl call for that simulator sleeps for ever
//   stickySheet: true       the preset does not stop Expo Go's sheet
//   errorFirst: n           the first n app starts show Expo Go's white error screen
//   createFails: [deviceType]
//   hingeFails: true        the hinge test fails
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
export const containerDir = (udid, kind) => path.join(stateDir, 'containers', udid, kind);

export function logCall(line) {
  appendFileSync(path.join(stateDir, 'calls.log'), `${line}\n`);
}
