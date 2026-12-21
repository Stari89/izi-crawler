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

test('the committed list has the seven web windows in order', () => {
  assert.deepEqual(
    committed().map((d) => d.id),
    ['web-360x640', 'web-430x800', 'web-800x360', 'web-768x1024', 'web-1366x768', 'web-1920x1080', 'web-2560x1440'],
  );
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
  const [device] = committed();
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
  deviceType: 'iPhone 17',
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

test('accepts an optional scale from 1 to 4 on iOS entries', () => {
  assert.deepEqual(validateDevices([ios()]), []);
  assert.deepEqual(validateDevices([ios({ scale: 3 })]), []);
  assert.deepEqual(validateDevices([ios({ scale: 2.5 })]), []);
  for (const scale of [0, 5, '3', null]) {
    const errors = validateDevices([ios({ scale })]);
    assert.equal(errors.length, 1, `scale ${scale}`);
    assert.match(errors[0], /scale/);
  }
});
