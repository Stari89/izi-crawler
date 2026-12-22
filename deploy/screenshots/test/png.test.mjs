import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import {
  WELCOME_DISTANCE,
  distance,
  looksBlack,
  looksLikeClientError,
  looksLikeIosClientScreen,
  looksLikeIosSheet,
  looksLikeSheet,
  pngSize,
  thumbnail,
} from '../lib/png.mjs';

const solid = (width, height, background) =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();

// A screen of one colour with rectangles of others on it: [left, top, width, height, colour], in fractions.
async function screen(width, height, background, boxes = []) {
  const parts = await Promise.all(
    boxes.map(async ([left, top, w, h, colour]) => ({
      input: await solid(Math.round(w * width), Math.round(h * height), colour),
      left: Math.round(left * width),
      top: Math.round(top * height),
    })),
  );
  return sharp(await solid(width, height, background)).composite(parts).png().toBuffer();
}

test('looksLikeSheet: a white sheet over the bottom of a dimmed app', async () => {
  // The full menu: most of the bottom white.
  assert.equal(await looksLikeSheet(await screen(1080, 2340, '#1a1020', [[0, 0.55, 1, 0.45, '#ffffff']])), true);
  // The onboarding form, as on the Flip cover: about 60 % of the bottom rows white, the rest text and a button.
  const form = await screen(948, 1048, '#1a1020', [
    [0, 0.7, 1, 0.3, '#ffffff'],
    [0.05, 0.84, 0.35, 0.12, '#202020'],
    [0.6, 0.84, 0.35, 0.12, '#3060d0'],
  ]);
  assert.equal(await looksLikeSheet(form), true);
});

test("looksLikeClientError: Expo Go's blue error screen, with its text and icons", async () => {
  assert.equal(await looksLikeClientError(await solid(1080, 2340, '#1b73b4')), true);
  const withText = await screen(948, 1048, '#1b73b4', [
    [0.1, 0.3, 0.8, 0.08, '#ffffff'],
    [0.2, 0.75, 0.1, 0.06, '#ffffff'],
    [0.7, 0.75, 0.1, 0.06, '#ffffff'],
  ]);
  assert.equal(await looksLikeClientError(withText), true);
  assert.equal(await looksLikeClientError(await solid(1080, 2340, '#2a83c4')), true); // within 25 per channel
});

test("looksLikeClientError: the app's screens are not Expo Go's error screen", async () => {
  assert.equal(await looksLikeClientError(await solid(1080, 2340, '#120a18')), false);
  assert.equal(await looksLikeClientError(await solid(1080, 2340, '#3c73b4')), false); // red 33 off
  // Blue over 70 % of the screen only.
  assert.equal(await looksLikeClientError(await screen(1080, 2340, '#1b73b4', [[0, 0.7, 1, 0.3, '#120a18']])), false);
});

test("looksLikeSheet: the app's own screens are not a sheet", async () => {
  assert.equal(await looksLikeSheet(await solid(1080, 2340, '#120a18')), false);
  // A light screen, white from top to bottom: not a sheet over the app.
  assert.equal(await looksLikeSheet(await solid(1080, 2340, '#ffffff')), false);
  // A white button at the bottom, a third of the width: under 40 % of the bottom.
  assert.equal(await looksLikeSheet(await screen(1080, 2340, '#120a18', [[0.33, 0.85, 0.33, 0.15, '#ffffff']])), false);
  // Light grey (under 240) is not white.
  assert.equal(await looksLikeSheet(await screen(1080, 2340, '#120a18', [[0, 0.6, 1, 0.4, '#e8e8e8']])), false);
});

test('pngSize reads the IHDR chunk and refuses anything else', async () => {
  assert.deepEqual(pngSize(await solid(948, 1048, '#202020')), { width: 948, height: 1048 });
  assert.equal(pngSize(Buffer.from('nope')), null);
  assert.equal(pngSize(Buffer.alloc(0)), null);
});

test('thumbnail is 24 x 48 grey bytes', async () => {
  assert.equal((await thumbnail(await solid(1080, 2340, '#336699'))).length, 1152);
});

test('distance', async () => {
  const picture = await thumbnail(await solid(100, 200, '#336699'));
  assert.equal(distance(picture, picture), 0);
  const black = await thumbnail(await solid(100, 200, '#000000'));
  const white = await thumbnail(await solid(100, 200, '#ffffff'));
  assert.equal(distance(black, white), 255);
});

test('a 200-pixel band is further than WELCOME_DISTANCE', async () => {
  const plain = await solid(1080, 2340, '#404040');
  const band = await sharp({ create: { width: 1080, height: 200, channels: 4, background: '#e0e0e0' } })
    .png()
    .toBuffer();
  const banded = await sharp(plain).composite([{ input: band, top: 1800, left: 0 }]).png().toBuffer();
  assert.ok(distance(await thumbnail(plain), await thumbnail(banded)) > WELCOME_DISTANCE);
});

// Real shots from a simulator, 160 pixels wide: Expo Go's sheet (up and still rising), its error and loading
// screens, and the app.
const iosShot = (name) => readFile(new URL(`fixtures/ios-shots/${name}.png`, import.meta.url));
const IOS_SHEETS = ['sheet-iphone', 'sheet-ipad', 'sheet-rising'];
const IOS_APP = ['app-iphone', 'app-ipad-landscape', 'welcome-ipad-landscape'];
const IOS_CLIENT_SCREENS = ['error', 'loading'];

async function assertShots(looksLike, names, expected) {
  for (const name of names) assert.equal(await looksLike(await iosShot(name)), expected, name);
}

test('an iOS sheet is seen, raised or rising', async () => {
  await assertShots(looksLikeIosSheet, IOS_SHEETS, true);
});

test('the app is not a sheet', async () => {
  // Expo Go's own screens are white at the top too.
  await assertShots(looksLikeIosSheet, [...IOS_APP, ...IOS_CLIENT_SCREENS], false);
});

test("Expo Go's own screens are seen", async () => {
  await assertShots(looksLikeIosClientScreen, IOS_CLIENT_SCREENS, true);
  await assertShots(looksLikeIosClientScreen, [...IOS_APP, ...IOS_SHEETS], false);
});

test('just over and just under the iOS limits', async () => {
  // Light over 35 % and 25 % of the bottom (the limit is 30 %), then a grey just under 220.
  const sheet = async (share, colour) => looksLikeIosSheet(await screen(1206, 2622, '#120a18', [[0, 0.5, share, 0.5, colour]]));
  assert.equal(await sheet(0.35, '#dddddd'), true);
  assert.equal(await sheet(0.25, '#dddddd'), false);
  assert.equal(await sheet(1, '#d8d8d8'), false);
  // White over 55 % and 45 % of the screen (the limit is 50 %), then a grey just under 240.
  const client = async (share, colour) => looksLikeIosClientScreen(await screen(1206, 2622, '#120a18', [[0, 0, share, 1, colour]]));
  assert.equal(await client(0.55, '#f1f1f1'), true);
  assert.equal(await client(0.45, '#f1f1f1'), false);
  assert.equal(await client(1, '#eeeeee'), false);
});

test("Android's tests do not see them", async () => {
  // Why iOS has its own: its sheet is light grey, not white.
  await assertShots(looksLikeSheet, ['sheet-iphone'], false);
});

test('a display that is off is black, the app is not', async () => {
  assert.equal(await looksBlack(await solid(2007, 2853, '#000000')), true);
  assert.equal(await looksBlack(await solid(1398, 2034, '#0c0714')), false); // the app's background
  await assertShots(looksBlack, [...IOS_APP, ...IOS_SHEETS, ...IOS_CLIENT_SCREENS], false);
});
