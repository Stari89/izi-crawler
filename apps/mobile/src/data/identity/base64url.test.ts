import { randomBytes } from 'node:crypto';

import { fromBase64Url, toBase64Url } from './base64url';

const random = (length: number) => new Uint8Array(randomBytes(length));

describe('base64url', () => {
  it.each([0, 1, 2, 3, 32])('gives back %i bytes', (length) => {
    const bytes = random(length);
    expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
  });

  it.each([0, 1, 2, 3, 32, 64])('writes %i bytes as Node does', (length) => {
    const bytes = random(length);
    expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
  });

  it('has no padding and only URL-safe characters', () => {
    // These bytes reach the two characters where base64url differs from base64.
    for (const byte of [0xff, 0xfb]) {
      expect(toBase64Url(new Uint8Array(32).fill(byte))).not.toMatch(/[=+/]/);
    }
  });

  it('gives 43 characters for a key and 86 for a signature', () => {
    expect(toBase64Url(random(32))).toHaveLength(43);
    expect(toBase64Url(random(64))).toHaveLength(86);
  });

  it('refuses a character outside the alphabet', () => {
    expect(() => fromBase64Url('ab+/')).toThrow('Not base64url');
  });
});
