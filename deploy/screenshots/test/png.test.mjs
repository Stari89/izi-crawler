import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import sharp from 'sharp';
import { WELCOME_DISTANCE, distance, looksLikeClientError, looksLikeSheet, pngSize, thumbnail } from '../lib/png.mjs';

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
