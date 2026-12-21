import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { idSchema, nameSchema, publicKeySchema, registrationMessage, tokenMessage } from './index';

describe('nameSchema', () => {
  it('trims', () => {
    expect(nameSchema.parse('  Ana  ')).toBe('Ana');
  });
  it('accepts 40 characters and refuses 41, empty and blank', () => {
    expect(nameSchema.safeParse('a'.repeat(40)).success).toBe(true);
    expect(nameSchema.safeParse('a'.repeat(41)).success).toBe(false);
    expect(nameSchema.safeParse('').success).toBe(false);
    expect(nameSchema.safeParse('   ').success).toBe(false);
  });
  it('counts code points: accepts 40 emoji and refuses 41', () => {
    const beer = String.fromCodePoint(0x1f37a);
    expect(nameSchema.safeParse(beer.repeat(40)).success).toBe(true);
    expect(nameSchema.safeParse(beer.repeat(41)).success).toBe(false);
  });
  it('refuses a NUL character', () => {
    expect(nameSchema.safeParse(`Ana${String.fromCharCode(0)}`).success).toBe(false);
  });
  it('refuses a lone surrogate, high or low', () => {
    expect(nameSchema.safeParse(`Ana${String.fromCharCode(0xd83d)}`).success).toBe(false);
    expect(nameSchema.safeParse(`${String.fromCharCode(0xdc00)}Ana`).success).toBe(false);
  });
});

describe('messages', () => {
  it('builds the registration message', () => {
    expect(registrationMessage({ deviceId: 'd', personId: 'p', publicKey: 'k' })).toBe(
      'izi-crawler:register:v1:d:p:k',
    );
  });
  it('builds the token message', () => {
    expect(tokenMessage({ challengeId: 'c', nonce: 'n' })).toBe('izi-crawler:token:v1:c:n');
  });
});

describe('publicKeySchema', () => {
  it('accepts 32 bytes and refuses 31 and 33', () => {
    const b64 = (n: number) => randomBytes(n).toString('base64url');
    expect(publicKeySchema.safeParse(b64(32)).success).toBe(true);
    expect(publicKeySchema.safeParse(b64(31)).success).toBe(false);
    expect(publicKeySchema.safeParse(b64(33)).success).toBe(false);
  });
  it('accepts a real Ed25519 public key', () => {
    const { publicKey } = generateKeyPairSync('ed25519');
    const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    expect(publicKeySchema.safeParse(raw.toString('base64url')).success).toBe(true);
  });
});

describe('idSchema', () => {
  it('refuses a version 4 UUID', () => {
    expect(idSchema.safeParse(randomUUID()).success).toBe(false);
  });
});
