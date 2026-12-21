// PNG size, the Welcome thumbnail the native lanes compare shots with, and the sheet and error-screen tests.
import { Buffer } from 'node:buffer';
import sharp from 'sharp';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// From the signature and the IHDR chunk (always the first); null for anything that is not a PNG.
export function pngSize(data) {
  if (!Buffer.isBuffer(data) || data.length < 24) return null;
  if (!data.subarray(0, 8).equals(SIGNATURE) || data.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

// 24 x 48 grey bytes (1152): small enough that a screen still loading looks like Welcome.
export async function thumbnail(data) {
  const raw = await sharp(data).resize(24, 48, { fit: 'fill' }).removeAlpha().greyscale().raw().toBuffer();
  return new Uint8Array(raw);
}

// Mean absolute difference of two thumbnails, 0 to 255.
export function distance(a, b) {
  if (a.length !== b.length || a.length === 0) throw new Error('thumbnails of different sizes');
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// How far a shot is from the pass's Welcome thumbnail: the distance over the lower half only. Welcome's glow
// moves in the upper half, and Montage has the same glow, so the whole picture cannot tell them apart.
// Measured on an emulator: two Welcome shots a minute apart are 1.3 apart there; Welcome and Montage 13.7
// (tablet, portrait) and 16.9 (landscape); Welcome and any other screen 16 or more.
export function welcomeDistance(a, b) {
  if (a.length !== b.length || a.length === 0) throw new Error('thumbnails of different sizes');
  const half = Math.floor(a.length / 2);
  let sum = 0;
  for (let i = half; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length - half);
}

// A shot at most this far (welcomeDistance) from the pass's Welcome thumbnail looks like Welcome.
export const WELCOME_DISTANCE = 6;

// A sheet the native client draws over the app (Expo Go's developer menu): white over the bottom of the
// screen, the app dimmed above it. Measured on an Android emulator, shots scaled to 64 x 64, white meaning R, G
// and B all at least 240: the bottom 20 % of rows was 81 % white for the full menu (1080 x 2340), 60 % for the
// onboarding form (1080 x 2340 and 948 x 1048), 0 % for every screen of the app; the top 20 % was 0 % in
// every case.
const SHEET_SIDE = 64;
const SHEET_BAND = 0.2;
const SHEET_WHITE = 240;
export const SHEET_BOTTOM_MIN = 0.4;
export const SHEET_TOP_MAX = 0.05;

export async function looksLikeSheet(data) {
  const raw = await sharp(data).resize(SHEET_SIDE, SHEET_SIDE, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const rows = Math.round(SHEET_SIDE * SHEET_BAND);
  const white = (firstRow) => {
    let count = 0;
    for (let at = firstRow * SHEET_SIDE * 3; at < (firstRow + rows) * SHEET_SIDE * 3; at += 3) {
      if (raw[at] >= SHEET_WHITE && raw[at + 1] >= SHEET_WHITE && raw[at + 2] >= SHEET_WHITE) count += 1;
    }
    return count / (rows * SHEET_SIDE);
  };
  return white(SHEET_SIDE - rows) >= SHEET_BOTTOM_MIN && white(0) <= SHEET_TOP_MAX;
}

// Expo Go's error screen on Android ("Something went wrong. Sorry about that. You can go back to Expo home or try
// to reload the project.", a home and a reload icon): one flat blue. Measured on a real shot scaled to 64 x 64:
// 93 % of the pixels within 25 per channel of RGB (27, 115, 180), 80 % exactly that. iOS's Expo Go may draw its
// error screen differently: measure it before the iOS lane uses this.
const CLIENT_ERROR_COLOUR = [27, 115, 180];
const CLIENT_ERROR_TOLERANCE = 25;
export const CLIENT_ERROR_SHARE = 0.8;

export async function looksLikeClientError(data) {
  const raw = await sharp(data).resize(SHEET_SIDE, SHEET_SIDE, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  let count = 0;
  for (let at = 0; at < raw.length; at += 3) {
    if (CLIENT_ERROR_COLOUR.every((value, channel) => Math.abs(raw[at + channel] - value) <= CLIENT_ERROR_TOLERANCE)) {
      count += 1;
    }
  }
  return count / (raw.length / 3) >= CLIENT_ERROR_SHARE;
}
