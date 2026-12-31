import { idSchema, publicKeySchema, signatureSchema } from '@izi-crawler/shared';

import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { generateKeyPair, verify } from '../signing';
import { fromBase64Url } from './base64url';
import {
  ensureIdentity,
  IdentityKeyMissingError,
  markRegistered,
  readIdentity,
  signText,
} from './identity';
import { createMemoryKeyStore, type KeyStore } from './key-store';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let db: Database;
let keyStore: KeyStore;

beforeEach(async () => {
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
});

afterEach(() => db.close());

const verifies = (signature: string, message: string, publicKey: string) =>
  verify(fromBase64Url(signature), new TextEncoder().encode(message), fromBase64Url(publicKey));

describe('ensureIdentity', () => {
  it('makes an identity on an empty database', async () => {
    expect(await readIdentity(db)).toBeNull();
    const identity = await ensureIdentity(db, keyStore);

    expect(idSchema.safeParse(identity.deviceId).success).toBe(true);
    expect(idSchema.safeParse(identity.personId).success).toBe(true);
    expect(identity.deviceId).not.toBe(identity.personId);
    expect(publicKeySchema.safeParse(identity.publicKey).success).toBe(true);
    expect(identity.registered).toBe(false);
    expect(await keyStore.load()).toHaveLength(32);
    expect(await readIdentity(db)).toEqual(identity);
  });

  it('gives the same identity the second time and makes no new key', async () => {
    const first = await ensureIdentity(db, keyStore);
    const key = await keyStore.load();
    const save = jest.spyOn(keyStore, 'save');

    expect(await ensureIdentity(db, keyStore)).toEqual(first);
    expect(save).not.toHaveBeenCalled();
    expect(await keyStore.load()).toEqual(key);
  });

  it('makes one identity, matching its key, when called twice at once', async () => {
    const [a, b] = await Promise.all([ensureIdentity(db, keyStore), ensureIdentity(db, keyStore)]);
    expect(a).toEqual(b);
    expect(await verifies(await signText(keyStore, 'hello'), 'hello', a.publicKey)).toBe(true);
  });

  it('writes no row when the key cannot be saved, and works the next time', async () => {
    jest.spyOn(keyStore, 'save').mockRejectedValueOnce(new Error('store is full'));
    await expect(ensureIdentity(db, keyStore)).rejects.toThrow('store is full');
    expect(await readIdentity(db)).toBeNull();
    await expect(ensureIdentity(db, keyStore)).resolves.toMatchObject({ registered: false });
  });

  it('makes a new key pair for a lost key that never registered', async () => {
    const first = await ensureIdentity(db, keyStore);
    await keyStore.clear();

    const second = await ensureIdentity(db, keyStore);
    expect(second.deviceId).toBe(first.deviceId);
    expect(second.personId).toBe(first.personId);
    expect(second.publicKey).not.toBe(first.publicKey);
    expect(await keyStore.load()).toHaveLength(32);
    expect(await readIdentity(db)).toEqual(second);
  });

  it('rejects for a lost key that registered', async () => {
    await ensureIdentity(db, keyStore);
    await markRegistered(db, true);
    await keyStore.clear();

    await expect(ensureIdentity(db, keyStore)).rejects.toThrow(IdentityKeyMissingError);
    expect(await keyStore.load()).toBeNull();
  });
});

describe('ensureIdentity with a stored key that does not match the row', () => {
  it('gives the row of a device that never registered the public key of the stored key', async () => {
    const first = await ensureIdentity(db, keyStore);
    await keyStore.save((await generateKeyPair()).privateKey);

    const repaired = await ensureIdentity(db, keyStore);
    expect(repaired).toEqual({ ...first, publicKey: repaired.publicKey });
    expect(repaired.publicKey).not.toBe(first.publicKey);
    expect(await readIdentity(db)).toEqual(repaired);
    const signature = await signText(keyStore, 'hello');
    expect(await verifies(signature, 'hello', repaired.publicKey)).toBe(true);
  });

  it('rejects for a registered device and leaves the row', async () => {
    await ensureIdentity(db, keyStore);
    await markRegistered(db, true);
    const registered = await readIdentity(db);
    await keyStore.save((await generateKeyPair()).privateKey);

    await expect(ensureIdentity(db, keyStore)).rejects.toThrow(IdentityKeyMissingError);
    expect(await readIdentity(db)).toEqual(registered);
  });

  it.each([false, true])('writes nothing when they match (registered: %s)', async (registered) => {
    await ensureIdentity(db, keyStore);
    await markRegistered(db, registered);
    const listener = jest.fn();
    db.onChange(listener);

    await ensureIdentity(db, keyStore);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('ensureIdentity with a stored key that cannot be read', () => {
  const failures: [string, () => Promise<void> | void][] = [
    [
      'the store rejects',
      () => {
        jest.spyOn(keyStore, 'load').mockRejectedValueOnce(new Error('cannot decode'));
      },
    ],
    ['the key has the wrong length', () => keyStore.save(new Uint8Array(3))],
  ];

  it.each(failures)('makes a new key when it never registered and %s', async (_name, breakKey) => {
    const first = await ensureIdentity(db, keyStore);
    await breakKey();

    const repaired = await ensureIdentity(db, keyStore);
    expect(repaired).toEqual({ ...first, publicKey: repaired.publicKey });
    expect(repaired.publicKey).not.toBe(first.publicKey);
    expect(await readIdentity(db)).toEqual(repaired);
    const signature = await signText(keyStore, 'hello');
    expect(await verifies(signature, 'hello', repaired.publicKey)).toBe(true);
  });

  it.each(failures)('rejects for a registered device when %s', async (_name, breakKey) => {
    await ensureIdentity(db, keyStore);
    await markRegistered(db, true);
    const registered = await readIdentity(db);
    await breakKey();
    const save = jest.spyOn(keyStore, 'save');

    await expect(ensureIdentity(db, keyStore)).rejects.toThrow(IdentityKeyMissingError);
    expect(save).not.toHaveBeenCalled();
    expect(await readIdentity(db)).toEqual(registered);
  });
});

describe('signText', () => {
  it('signs the UTF-8 text with the stored key', async () => {
    const identity = await ensureIdentity(db, keyStore);
    const signature = await signText(keyStore, 'žeja');

    expect(signatureSchema.safeParse(signature).success).toBe(true);
    expect(await verifies(signature, 'žeja', identity.publicKey)).toBe(true);
  });

  it('rejects when the key store has no key', async () => {
    await expect(signText(keyStore, 'hello')).rejects.toThrow(IdentityKeyMissingError);
  });
});

describe('markRegistered', () => {
  it('sets and clears the registration', async () => {
    await ensureIdentity(db, keyStore);
    await markRegistered(db, true);
    expect((await readIdentity(db))?.registered).toBe(true);
    await markRegistered(db, false);
    expect((await readIdentity(db))?.registered).toBe(false);
  });
});
