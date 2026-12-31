// jest-expo replaces the native module, so its digest returns zeros: this stand-in hashes with Node.
// Use it with jest.mock('expo-crypto', () => jest.requireActual('<path>/testing/expo-crypto-node')).
import { createHash, randomBytes } from 'node:crypto';

export const CryptoDigestAlgorithm = { SHA512: 'SHA-512' };

export const getRandomBytes = (length: number): Uint8Array => new Uint8Array(randomBytes(length));

export async function digest(_algorithm: string, data: Uint8Array): Promise<ArrayBuffer> {
  const out = createHash('sha512').update(data).digest();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
