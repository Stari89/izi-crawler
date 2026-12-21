import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import sharp from 'sharp';
import { WELCOME_DISTANCE, distance, pngSize, thumbnail } from '../lib/png.mjs';

const solid = (width, height, background) =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();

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
