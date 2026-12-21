// jest-expo replaces the native module, so its digest returns zeros: hash with Node here.
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA512: 'SHA-512' },
  getRandomBytes: (length: number) =>
    new Uint8Array(
      jest.requireActual<typeof import('node:crypto')>('node:crypto').randomBytes(length),
    ),
  digest: async (_algorithm: string, data: Uint8Array) => {
    const { createHash } = jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const out = createHash('sha512').update(data).digest();
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  },
}));
jest.mock('expo-secure-store', () => ({}));

import { checkSigning } from './device-check';
import * as signing from './signing';

afterEach(() => jest.restoreAllMocks());

describe('checkSigning', () => {
  it('is ok', async () => {
    const check = await checkSigning();
    expect(check).toEqual({ name: 'Signing', ok: true, detail: expect.any(String) });
  });

  it('is not ok, with the message, when signing throws', async () => {
    jest.spyOn(signing, 'sign').mockRejectedValue(new Error('no hash here'));
    const check = await checkSigning();
    expect(check.ok).toBe(false);
    expect(check.name).toBe('Signing');
    expect(check.detail).toContain('no hash here');
  });

  it('says so when a signature does not verify', async () => {
    jest.spyOn(signing, 'verify').mockResolvedValue(false);
    const check = await checkSigning();
    expect(check).toEqual({ name: 'Signing', ok: false, detail: 'A signature did not verify' });
  });

  it('says the RFC check failed when the known signature does not verify', async () => {
    const real = signing.verify;
    let calls = 0;
    jest.spyOn(signing, 'verify').mockImplementation(async (sig, m, k) => {
      calls += 1;
      return calls === 2 ? false : real(sig, m, k);
    });
    const check = await checkSigning();
    expect(check.ok).toBe(false);
    expect(check.detail).toBe('RFC 8032 test 1: the signature did not verify');
  });

  it('says the RFC check failed when verify accepts another message', async () => {
    jest.spyOn(signing, 'verify').mockResolvedValue(true);
    const check = await checkSigning();
    expect(check.ok).toBe(false);
    expect(check.detail).toBe('RFC 8032 test 1: the signature verified for another message');
  });
});
