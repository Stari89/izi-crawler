import { createPublicKey, verify } from 'node:crypto';

/**
 * Checks an Ed25519 signature over the UTF-8 bytes of `message`.
 * `signature` and `publicKey` are base64url. Anything malformed gives false; it never throws.
 */
export function verifySignature(message: string, signature: string, publicKey: string): boolean {
  try {
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: publicKey },
      format: 'jwk',
    });
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}
