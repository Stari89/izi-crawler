// PNG size and the Welcome thumbnail the native lanes compare shots with.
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

// A shot at most this far from the pass's Welcome thumbnail looks like Welcome.
export const WELCOME_DISTANCE = 2;
