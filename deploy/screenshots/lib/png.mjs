// PNG size, the Welcome thumbnail the native lanes compare shots with, and the sheet and Expo Go screen tests.
import { Buffer } from 'node:buffer';
import sharp from 'sharp';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// From the signature and the IHDR chunk (always the first); null for anything that is not a PNG.
export function pngSize(data) {
  if (!Buffer.isBuffer(data) || data.length < 24) return null;
  if (!data.subarray(0, 8).equals(SIGNATURE) || data.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

export const sameSize = (a, b) => a.width === b.width && a.height === b.height;
export const sizeText = ({ width, height }) => `${width}x${height}`;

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

// How far a shot is from the pass's thumbnail of the screen the app starts on (/, which opens Crawls; the
// code still calls it Welcome, the start screen it had first). The whole picture is compared. The lower half
// alone, which told the old Welcome screen apart, cannot do it for Crawls: measured on the iOS simulators,
// 7 to 13 of 45 screens were within 6 of Crawls there (Routes 1.2 to 3.3). Each cost two more tries and a
// restart, the passes ran out of time, and a shot taken right after such a restart was often Crawls itself.
// Over the whole picture the nearest screen to Crawls is 10.2 or more apart on the simulators and 9.1 or more
// on the Android phones; on the largest Android tablet it is 4.8 ("Who are you?", joining). Two shots of
// Crawls itself are 0 to 1.3 apart.
export function welcomeDistance(a, b) {
  return distance(a, b);
}

// A shot at most this far (welcomeDistance) from the pass's start-screen thumbnail looks like the start
// screen. The Crawls screen's own shot (/crawls) does: it costs its pass two more tries and the one restart,
// and is kept.
export const WELCOME_DISTANCE = 3;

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

// The shot scaled to 64 x 64, three bytes a pixel.
const square = (data) => sharp(data).resize(SHEET_SIDE, SHEET_SIDE, { fit: 'fill' }).removeAlpha().raw().toBuffer();

// The share of the pixels in these rows of a square that have R, G and B all at least `min`.
function lightShare(raw, firstRow, rows, min) {
  let count = 0;
  for (let at = firstRow * SHEET_SIDE * 3; at < (firstRow + rows) * SHEET_SIDE * 3; at += 3) {
    if (raw[at] >= min && raw[at + 1] >= min && raw[at + 2] >= min) count += 1;
  }
  return count / (rows * SHEET_SIDE);
}

export async function looksLikeSheet(data) {
  const raw = await square(data);
  const rows = Math.round(SHEET_SIDE * SHEET_BAND);
  return (
    lightShare(raw, SHEET_SIDE - rows, rows, SHEET_WHITE) >= SHEET_BOTTOM_MIN &&
    lightShare(raw, 0, rows, SHEET_WHITE) <= SHEET_TOP_MAX
  );
}

// Expo Go's error screen on Android ("Something went wrong. Sorry about that. You can go back to Expo home or try
// to reload the project.", a home and a reload icon): one flat blue. Measured on a real shot scaled to 64 x 64:
// 93 % of the pixels within 25 per channel of RGB (27, 115, 180), 80 % exactly that.
const CLIENT_ERROR_COLOUR = [27, 115, 180];
const CLIENT_ERROR_TOLERANCE = 25;
export const CLIENT_ERROR_SHARE = 0.8;

export async function looksLikeClientError(data) {
  const raw = await square(data);
  let count = 0;
  for (let at = 0; at < raw.length; at += 3) {
    if (CLIENT_ERROR_COLOUR.every((value, channel) => Math.abs(raw[at + channel] - value) <= CLIENT_ERROR_TOLERANCE)) {
      count += 1;
    }
  }
  return count / (raw.length / 3) >= CLIENT_ERROR_SHARE;
}

// Expo Go's developer-menu sheet on iOS: light grey, not white, so looksLikeSheet does not see it. Measured on
// a simulator, shots scaled to 64 x 64, light meaning R, G and B all at least 220: the bottom 20 % of rows was
// 48 % light (iPhone 13 mini, sheet up), 89 % (iPad, sheet up), 39 % (iPad, sheet still rising) and 0 % for
// every screen of the app, portrait and landscape; the top 20 % was 0 % in every case. A sheet in landscape
// was not measured.
export const IOS_SHEET_LIGHT = 220;
export const IOS_SHEET_BOTTOM_MIN = 0.3;

export async function looksLikeIosSheet(data) {
  const raw = await square(data);
  const rows = Math.round(SHEET_SIDE * SHEET_BAND);
  return (
    lightShare(raw, SHEET_SIDE - rows, rows, IOS_SHEET_LIGHT) >= IOS_SHEET_BOTTOM_MIN &&
    lightShare(raw, 0, rows, IOS_SHEET_LIGHT) <= SHEET_TOP_MAX
  );
}

// Expo Go's own screens on iOS (loading a project, and its error screen): white with dark text, and the app is
// dark. Measured on a simulator, shots scaled to 64 x 64, share of pixels with R, G and B all at least 240 over
// the whole picture: 81 % for the error screen, 95 % for the loading screen, 0 to 11 % for the app, with or
// without a sheet.
const IOS_CLIENT_WHITE = 240;
export const IOS_CLIENT_SHARE = 0.5;

export async function looksLikeIosClientScreen(data) {
  return lightShare(await square(data), 0, SHEET_SIDE, IOS_CLIENT_WHITE) >= IOS_CLIENT_SHARE;
}

// The display of a folding simulator that is not in use gives an all-black picture. The app's own background
// (12, 7, 20) is lighter than this.
const BLACK_MAX = 3;

export async function looksBlack(data) {
  return (await square(data)).every((value) => value <= BLACK_MAX);
}
