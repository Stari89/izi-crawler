import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { validateDevices, expandPasses } from '../lib/devices.mjs';

const devicesFile = new URL('../devices.json', import.meta.url);
const committed = () => JSON.parse(readFileSync(devicesFile, 'utf8'));

const web = (over = {}) => ({
  id: 'web-1',
  name: 'W',
  platform: 'web',
  kind: 'window',
  width: 400,
  height: 800,
  scale: 1,
  touch: false,
  ...over,
});

const android = (over = {}) => ({
  id: 'a',
  name: 'A',
  platform: 'android',
  kind: 'phone',
  width: 1080,
  height: 2340,
  density: 420,
  orientations: ['portrait', 'landscape'],
  ...over,
});

test('the committed list is valid', () => {
  assert.deepEqual(validateDevices(committed()), []);
});

test('the committed list has the Android devices, the iOS devices, then the web windows, in order', () => {
  assert.deepEqual(
    committed().map((d) => d.id),
    [
      'flip7-cover', 's22', 'flip7-open', 's26-ultra', 'fold8-open', 'tab-a11', 'tab-s11', 'tab-s10-ultra',
      'iphone-13-mini', 'iphone-17', 'iphone-18-pro-max', 'iphone-duo-closed', 'iphone-duo-open', 'ipad-mini', 'ipad', 'ipad-pro-13',
      'web-360x640', 'web-430x800', 'web-800x360', 'web-768x1024', 'web-1366x768', 'web-1920x1080', 'web-2560x1440',
    ],
  );
});

test('the Android list is 16 passes, 12 without phone landscape', () => {
  const ids = (skip) => expandPasses(committed(), { platforms: ['android'], skipPhoneLandscape: skip }).map((p) => p.id);
  assert.equal(ids(false).length, 16);
  assert.deepEqual(ids(true), [
    'flip7-cover-portrait', 's22-portrait', 'flip7-open-portrait', 's26-ultra-portrait',
    'fold8-open-portrait', 'fold8-open-landscape', 'tab-a11-portrait', 'tab-a11-landscape',
    'tab-s11-portrait', 'tab-s11-landscape', 'tab-s10-ultra-portrait', 'tab-s10-ultra-landscape',
  ]);
});

test('an Android pass keeps the portrait numbers', () => {
  const pass = expandPasses(committed(), { platforms: ['android'], skipPhoneLandscape: false }).find((p) => p.id === 'fold8-open-landscape');
  assert.deepEqual(
    { width: pass.width, height: pass.height, density: pass.density, kind: pass.kind, orientation: pass.orientation },
    { width: 1848, height: 2448, density: 420, kind: 'foldable', orientation: 'landscape' },
  );
});

test('the iOS list is 16 passes, 12 without phone landscape', () => {
  const ids = (skip) => expandPasses(committed(), { platforms: ['ios'], skipPhoneLandscape: skip }).map((p) => p.id);
  assert.equal(ids(false).length, 16);
  assert.deepEqual(ids(true), [
    'iphone-13-mini-portrait', 'iphone-17-portrait', 'iphone-18-pro-max-portrait', 'iphone-duo-closed-portrait',
    'iphone-duo-open-portrait', 'iphone-duo-open-landscape', 'ipad-mini-portrait', 'ipad-mini-landscape',
    'ipad-portrait', 'ipad-landscape', 'ipad-pro-13-portrait', 'ipad-pro-13-landscape',
  ]);
});

test('an iOS pass carries what the shooter and the page need', () => {
  const pass = expandPasses(committed(), { platforms: ['ios'], skipPhoneLandscape: false }).find((p) => p.id === 'iphone-duo-open-landscape');
  assert.deepEqual(
    { deviceType: pass.deviceType, scale: pass.scale, display: pass.display, hinge: pass.hinge, kind: pass.kind, orientation: pass.orientation },
    { deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo', scale: 3, display: 3, hinge: 'open', kind: 'foldable', orientation: 'landscape' },
  );
});

test('an iOS entry needs a device type id and a scale', () => {
  const entry = (over) => ({ id: 'x', name: 'X', platform: 'ios', kind: 'phone', deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17', scale: 3, orientations: ['portrait'], ...over });
  assert.deepEqual(validateDevices([entry({})]), []);
  for (const deviceType of [
    'iPhone 17', 'com.apple.CoreSimulator.SimDeviceType.iPhone 17', 'com.apple.CoreSimulator.SimDeviceType.x;id',
    '--help com.apple.CoreSimulator.SimDeviceType.iPhone-17',
  ]) {
    assert.match(validateDevices([entry({ deviceType })]).join('\n'), /deviceType must be a CoreSimulator device type id/);
  }
  assert.match(validateDevices([entry({ scale: undefined })]).join('\n'), /scale must be from 1 to 4/);
});

test('rejects a duplicate id', () => {
  const errors = validateDevices([web(), web()]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /web-1/);
});

test('rejects a web entry with orientations', () => {
  const errors = validateDevices([web({ orientations: ['portrait'] })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /web-1/);
});

test('rejects an android entry without density', () => {
  const entry = android();
  delete entry.density;
  const errors = validateDevices([entry]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\ba\b/);
});

test('rejects an unknown key', () => {
  const errors = validateDevices([web({ colour: 'red' })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /web-1/);
});

test('rejects kind window on android', () => {
  const errors = validateDevices([android({ kind: 'window' })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\ba\b/);
});

test('a web device is one pass', () => {
  const device = committed().find((d) => d.id === 'web-360x640');
  const passes = expandPasses([device], { platforms: ['web'], skipPhoneLandscape: false });
  assert.equal(passes.length, 1);
  assert.equal(passes[0].id, 'web-360x640');
  assert.equal(passes[0].orientation, null);
  assert.equal(passes[0].deviceId, 'web-360x640');
  assert.equal('note' in passes[0], false);
  assert.equal('orientations' in passes[0], false);
});

test('skipPhoneLandscape drops landscape for phones only', () => {
  const devices = [android(), android({ id: 't', kind: 'tablet' })];
  const ids = (skip) =>
    expandPasses(devices, { platforms: ['android'], skipPhoneLandscape: skip }).map((p) => p.id);
  assert.deepEqual(ids(true), ['a-portrait', 't-portrait', 't-landscape']);
  assert.deepEqual(ids(false), ['a-portrait', 'a-landscape', 't-portrait', 't-landscape']);
});

test('platforms filters', () => {
  const passes = expandPasses([android(), web()], { platforms: ['web'], skipPhoneLandscape: false });
  assert.deepEqual(
    passes.map((p) => p.id),
    ['web-1'],
  );
});

const ios = (over = {}) => ({
  id: 'i',
  name: 'I',
  platform: 'ios',
  kind: 'phone',
  deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-17',
  scale: 3,
  orientations: ['portrait'],
  ...over,
});

test('rejects two devices whose passes would get the same id', () => {
  const errors = validateDevices([android(), web({ id: 'a-portrait' })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /a-portrait/);
  assert.equal(validateDevices([ios(), web({ id: 'i-landscape' })]).length, 1);
  // Device ids that only look alike are fine: their passes are a-portrait and a-portrait-portrait.
  assert.deepEqual(validateDevices([android(), android({ id: 'a-portrait' })]), []);
  // A landscape pass that is not listed still reserves its id: the list must not depend on orientations.
  assert.equal(validateDevices([android({ orientations: ['portrait'] }), web({ id: 'a-landscape' })]).length, 1);
  assert.deepEqual(validateDevices([android(), web({ id: 'a-tablet' }), ios()]), []);
});

test('accepts a scale from 1 to 4 on iOS entries', () => {
  assert.deepEqual(validateDevices([ios()]), []);
  assert.deepEqual(validateDevices([ios({ scale: 1 })]), []);
  assert.deepEqual(validateDevices([ios({ scale: 2.5 })]), []);
  for (const scale of [0, 5, '3', null]) {
    const errors = validateDevices([ios({ scale })]);
    assert.equal(errors.length, 1, `scale ${scale}`);
    assert.match(errors[0], /scale/);
  }
});
