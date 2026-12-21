import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import * as ed from '@noble/ed25519';
import { verifySignature } from './signature.js';

const message = 'izi-crawler:register:v1:a:b:c';

function nodeKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x!;
  return { privateKey, publicKey: x };
}

function nodeSign(privateKey: ReturnType<typeof nodeKeyPair>['privateKey'], text: string) {
  return sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url');
}

describe('verifySignature', () => {
  it('accepts a signature made by node:crypto', () => {
    const key = nodeKeyPair();
    expect(verifySignature(message, nodeSign(key.privateKey, message), key.publicKey)).toBe(true);
  });

  it('accepts a signature made by @noble/ed25519, the device library', () => {
    ed.hashes.sha512 = (m) => new Uint8Array(createHash('sha512').update(m).digest());
    const secret = randomBytes(32);
    const publicKey = Buffer.from(ed.getPublicKey(secret)).toString('base64url');
    const signature = Buffer.from(ed.sign(Buffer.from(message, 'utf8'), secret)).toString(
      'base64url',
    );
    expect(verifySignature(message, signature, publicKey)).toBe(true);
  });

  it('rejects a changed message', () => {
    const key = nodeKeyPair();
    expect(verifySignature(`${message}x`, nodeSign(key.privateKey, message), key.publicKey)).toBe(
      false,
    );
  });

  it("rejects another key's signature", () => {
    const key = nodeKeyPair();
    const other = nodeKeyPair();
    expect(verifySignature(message, nodeSign(other.privateKey, message), key.publicKey)).toBe(
      false,
    );
  });

  it('rejects garbage of the right length', () => {
    const key = nodeKeyPair();
    const garbage = randomBytes(64).toString('base64url');
    expect(garbage).toHaveLength(86);
    expect(verifySignature(message, garbage, key.publicKey)).toBe(false);
  });

  it('returns false and does not throw for malformed input', () => {
    expect(verifySignature(message, '!!', '??')).toBe(false);
    expect(verifySignature(message, '', '')).toBe(false);
  });
});
