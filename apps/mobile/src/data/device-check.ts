import * as SecureStore from 'expo-secure-store';

import type { Database } from './db/types';
import { schemaVersion } from './db/migrate';
import { randomBytes } from './random';
import { useQuery } from './use-query';
import { generateKeyPair, sign, verify } from './signing';
import { isWeb } from '@/theme/platform';

export type Check = { name: 'Secure storage' | 'Signing'; ok: boolean; detail: string };

function hex(value: string): Uint8Array {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// RFC 8032 section 7.1, test 1: the public key and the signature of the empty message. Both are
// public values; no private key is kept here.
const RFC_PUBLIC = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const RFC_SIGNATURE =
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b';

// Makes a key pair, signs and verifies; then verifies the RFC's signature, which a device with a
// broken hash fails even when its own sign and verify agree with each other.
export async function checkSigning(): Promise<Check> {
  try {
    const message = randomBytes(16);
    const { publicKey, privateKey } = await generateKeyPair();
    const signature = await sign(message, privateKey);
    if (!(await verify(signature, message, publicKey))) {
      return { name: 'Signing', ok: false, detail: 'A signature did not verify' };
    }
    const empty = new Uint8Array(0);
    if (!(await verify(hex(RFC_SIGNATURE), empty, hex(RFC_PUBLIC)))) {
      return {
        name: 'Signing',
        ok: false,
        detail: 'RFC 8032 test 1: the signature did not verify',
      };
    }
    if (await verify(hex(RFC_SIGNATURE), new Uint8Array([1]), hex(RFC_PUBLIC))) {
      return {
        name: 'Signing',
        ok: false,
        detail: 'RFC 8032 test 1: the signature verified for another message',
      };
    }
    return { name: 'Signing', ok: true, detail: 'Signed, verified, RFC 8032 test 1 verifies' };
  } catch (error) {
    return {
      name: 'Signing',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

// Writes a value, reads it back and deletes it. Not used on the web.
export async function checkSecureStorage(): Promise<Check> {
  if (isWeb) return { name: 'Secure storage', ok: true, detail: 'Not used on the web' };
  const key = 'izi.dev.check';
  const value = toHex(randomBytes(8));
  try {
    await SecureStore.setItemAsync(key, value);
    const back = await SecureStore.getItemAsync(key);
    await SecureStore.deleteItemAsync(key);
    return back === value
      ? { name: 'Secure storage', ok: true, detail: 'Wrote, read back and deleted a value' }
      : { name: 'Secure storage', ok: false, detail: 'The value read back was different' };
  } catch (error) {
    return {
      name: 'Secure storage',
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

const COUNTER_KEY = 'dev.counter';

// The dev counter in meta: undefined until the first answer, 0 when there is no row.
export function useCounter(): number | undefined {
  const { rows } = useQuery<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [COUNTER_KEY],
    ['meta'],
  );
  if (!rows) return undefined;
  return rows[0] ? Number(rows[0].value) : 0;
}

// What the Dev → Database screen shows about an open database.
export async function describeDatabase(
  database: Database,
): Promise<{ sqliteVersion: string; schemaVersion: number }> {
  const row = await database.get<{ v: string }>('SELECT sqlite_version() AS v');
  return {
    sqliteVersion: String(row?.v ?? 'unknown'),
    schemaVersion: await schemaVersion(database),
  };
}

// Adds one to the dev counter in meta (0 when there is no row yet).
export async function addOneToCounter(database: Database): Promise<void> {
  await database.transaction(async (tx) => {
    const row = await tx.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
      COUNTER_KEY,
    ]);
    const next = (row ? Number(row.value) : 0) + 1;
    await tx.run('REPLACE INTO meta (key, value) VALUES (?, ?)', [COUNTER_KEY, String(next)]);
  });
}
