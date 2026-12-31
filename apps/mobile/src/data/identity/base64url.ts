// base64url without padding, as the API expects it. Plain arithmetic: Hermes has no Buffer.
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ALPHABET = `${UPPER}${UPPER.toLowerCase()}0123456789-_`;

export function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += ALPHABET[(buffer >> bits) & 0x3f];
    }
  }
  if (bits > 0) text += ALPHABET[(buffer << (6 - bits)) & 0x3f];
  return text;
}

export function fromBase64Url(text: string): Uint8Array {
  const bytes = new Uint8Array(Math.floor((text.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let next = 0;
  for (const character of text) {
    const value = ALPHABET.indexOf(character);
    if (value < 0) throw new Error('Not base64url');
    buffer = ((buffer << 6) | value) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[next++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}
