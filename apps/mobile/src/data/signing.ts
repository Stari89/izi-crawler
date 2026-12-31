import * as ed from '@noble/ed25519';
import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

import { randomBytes } from './random';

export type KeyPair = { publicKey: Uint8Array; privateKey: Uint8Array };

// The library hashes with crypto.subtle by default, which Hermes lacks.
// expo-crypto's digest runs natively on the phones and uses the browser's or Node's crypto elsewhere.
ed.hashes.sha512Async = async (message) =>
  new Uint8Array(await digest(CryptoDigestAlgorithm.SHA512, new Uint8Array(message)));

export async function publicKeyOf(privateKey: Uint8Array): Promise<Uint8Array> {
  return ed.getPublicKeyAsync(privateKey);
}

export async function generateKeyPair(): Promise<KeyPair> {
  const privateKey = randomBytes(32);
  return { publicKey: await publicKeyOf(privateKey), privateKey };
}

export async function sign(message: Uint8Array, privateKey: Uint8Array): Promise<Uint8Array> {
  return ed.signAsync(message, privateKey);
}

export async function verify(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
): Promise<boolean> {
  return ed.verifyAsync(signature, message, publicKey);
}
