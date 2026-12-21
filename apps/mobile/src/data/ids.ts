import { now } from './clock';
import { randomBytes } from './random';

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// UUID version 7 (RFC 9562 section 5.7): 48 bits of Unix milliseconds, then
// version 7, 12 random bits, variant 10, and 62 random bits.
function uuidV7(): string {
  const ms = now().getTime();
  const bytes = new Uint8Array(16);
  // Divide instead of shifting: JavaScript shifts work on 32 bits only.
  bytes[0] = Math.floor(ms / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(ms / 2 ** 32) & 0xff;
  bytes[2] = Math.floor(ms / 2 ** 24) & 0xff;
  bytes[3] = Math.floor(ms / 2 ** 16) & 0xff;
  bytes[4] = Math.floor(ms / 2 ** 8) & 0xff;
  bytes[5] = ms & 0xff;
  bytes.set(randomBytes(10), 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = hex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let source: () => string = uuidV7;

export function newId(): string {
  return source();
}

export function setIdSource(next: () => string): void {
  source = next;
}

export function resetIdSource(): void {
  source = uuidV7;
}
