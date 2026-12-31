import { nowIso } from '../clock';
import type { Database, Queries } from '../db/types';
import { newId } from '../ids';
import { generateKeyPair, publicKeyOf, sign } from '../signing';
import { toBase64Url } from './base64url';
import type { KeyStore } from './key-store';

export type Identity = {
  deviceId: string;
  personId: string;
  publicKey: string;
  registered: boolean;
};

// The private key is gone: a registered device cannot make a new one by itself.
export class IdentityKeyMissingError extends Error {
  constructor() {
    super("The device's private key is missing");
    this.name = 'IdentityKeyMissingError';
  }
}

export async function readIdentity(db: Queries): Promise<Identity | null> {
  const row = await db.get<{
    device_id: string;
    person_id: string;
    public_key: string;
    registered_at: string | null;
  }>('SELECT device_id, person_id, public_key, registered_at FROM identity WHERE id = 1');
  if (!row) return null;
  return {
    deviceId: row.device_id,
    personId: row.person_id,
    publicKey: row.public_key,
    registered: row.registered_at !== null,
  };
}

// The key is saved before the row is written, so a row never names a key that was not stored.
async function saveNewKey(keyStore: KeyStore): Promise<string> {
  const { publicKey, privateKey } = await generateKeyPair();
  await keyStore.save(privateKey);
  return toBase64Url(publicKey);
}

// Null when there is no key, or the stored one cannot be read or is not a key.
async function storedPublicKeyOf(keyStore: KeyStore): Promise<string | null> {
  try {
    const key = await keyStore.load();
    return key && toBase64Url(await publicKeyOf(key));
  } catch {
    return null;
  }
}

async function makeOrRepair(database: Database, keyStore: KeyStore): Promise<Identity> {
  const stored = await readIdentity(database);
  if (stored) {
    const storedPublicKey = await storedPublicKeyOf(keyStore);
    if (storedPublicKey === stored.publicKey) return stored;
    // The key the server knows is gone. Before registration nobody knows it: the stored key wins.
    if (stored.registered) throw new IdentityKeyMissingError();
    const publicKey = storedPublicKey ?? (await saveNewKey(keyStore));
    await database.run('UPDATE identity SET public_key = ? WHERE id = 1', [publicKey]);
    return { ...stored, publicKey };
  }
  const identity: Identity = {
    deviceId: newId(),
    personId: newId(),
    publicKey: await saveNewKey(keyStore),
    registered: false,
  };
  await database.transaction((tx) =>
    tx.run(
      'INSERT INTO identity (id, device_id, person_id, public_key, created_at) VALUES (1, ?, ?, ?, ?)',
      [identity.deviceId, identity.personId, identity.publicKey, nowIso()],
    ),
  );
  return identity;
}

const running = new WeakMap<Database, Promise<Identity>>();

// Makes the identity when there is none. Calls made at the same time share one run: two runs
// would each store a key, and the row could end up with the other one's public key.
export function ensureIdentity(database: Database, keyStore: KeyStore): Promise<Identity> {
  let run = running.get(database);
  if (!run) {
    run = makeOrRepair(database, keyStore).finally(() => running.delete(database));
    running.set(database, run);
  }
  return run;
}

// The base64url signature of the UTF-8 text.
export async function signText(keyStore: KeyStore, message: string): Promise<string> {
  const privateKey = await keyStore.load();
  if (!privateKey) throw new IdentityKeyMissingError();
  return toBase64Url(await sign(new TextEncoder().encode(message), privateKey));
}

export async function markRegistered(db: Queries, registered: boolean): Promise<void> {
  await db.run('UPDATE identity SET registered_at = ? WHERE id = 1', [
    registered ? nowIso() : null,
  ]);
}
