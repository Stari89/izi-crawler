import { resetRandomSource, setRandomSource } from './random';
import { generateKeyPair, sign, verify } from './signing';

// jest-expo replaces the native module, so its digest returns zeros: hash with Node here.
// The RFC signature and Node's own Ed25519 below check that the hash we plug in is a real SHA-512.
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

function hex(value: string): Uint8Array {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const text = (value: string) => new TextEncoder().encode(value);

afterEach(() => resetRandomSource());

describe('signing', () => {
  // RFC 8032 section 7.1, test 1: public values only. A wrong hash or curve fails this.
  it('verifies the RFC 8032 test 1 signature, and only for its message', async () => {
    const publicKey = hex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    const signature = hex(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
    expect(await verify(signature, new Uint8Array(0), publicKey)).toBe(true);
    expect(await verify(signature, new Uint8Array([1]), publicKey)).toBe(false);
  });

  // Node's own Ed25519 is the independent answer: the same private key must give the same public
  // key and the same signature (Ed25519 signatures are deterministic).
  it('gives the public key and the signature Node gives for the same private key', async () => {
    const nodeCrypto = jest.requireActual<typeof import('node:crypto')>('node:crypto');
    const seed = Uint8Array.from({ length: 32 }, (_, i) => i);
    const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
    const nodeKey = nodeCrypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
    const nodePublic = nodeCrypto
      .createPublicKey(nodeKey)
      .export({ format: 'der', type: 'spki' })
      .subarray(-32);

    setRandomSource(() => seed);
    const pair = await generateKeyPair();
    expect(toHex(pair.publicKey)).toBe(nodePublic.toString('hex'));

    const signature = await sign(text('challenge'), pair.privateKey);
    expect(toHex(signature)).toBe(nodeCrypto.sign(null, text('challenge'), nodeKey).toString('hex'));
  });

  it('a signature verifies', async () => {
    const { publicKey, privateKey } = await generateKeyPair();
    const signature = await sign(text('challenge'), privateKey);
    expect(signature).toHaveLength(64);
    expect(await verify(signature, text('challenge'), publicKey)).toBe(true);
  });

  it('a changed message does not verify', async () => {
    const { publicKey, privateKey } = await generateKeyPair();
    const signature = await sign(text('challenge'), privateKey);
    expect(await verify(signature, text('challengE'), publicKey)).toBe(false);
  });

  it("another key's signature does not verify", async () => {
    const mine = await generateKeyPair();
    const other = await generateKeyPair();
    const signature = await sign(text('challenge'), other.privateKey);
    expect(await verify(signature, text('challenge'), mine.publicKey)).toBe(false);
  });

  it('generateKeyPair uses the random source', async () => {
    const seed = new Uint8Array(32).fill(7);
    const lengths: number[] = [];
    setRandomSource((length) => {
      lengths.push(length);
      return seed;
    });
    const a = await generateKeyPair();
    const b = await generateKeyPair();
    expect(lengths).toEqual([32, 32]);
    expect(a.privateKey).toEqual(seed);
    expect(a.publicKey).toHaveLength(32);
    expect(toHex(a.publicKey)).toBe(toHex(b.publicKey));
  });
});
