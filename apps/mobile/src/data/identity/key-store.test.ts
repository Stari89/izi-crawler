import { randomBytes } from 'node:crypto';
import * as SecureStore from 'expo-secure-store';

import { createDeviceKeyStore, createMemoryKeyStore, type KeyStore } from './key-store';

jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    setItemAsync: jest.fn(async (key: string, value: string) => void values.set(key, value)),
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    deleteItemAsync: jest.fn(async (key: string) => void values.delete(key)),
  };
});

let mockIsWeb = false;
jest.mock('@/theme/platform', () => ({
  get isWeb() {
    return mockIsWeb;
  },
}));

const key = () => new Uint8Array(randomBytes(32));

async function savesLoadsAndClears(store: KeyStore) {
  expect(await store.load()).toBeNull();
  const saved = key();
  await store.save(saved);
  expect(await store.load()).toEqual(saved);
  await store.clear();
  expect(await store.load()).toBeNull();
}

afterEach(() => {
  mockIsWeb = false;
  jest.clearAllMocks();
});

describe('the device key store', () => {
  it('saves, loads and clears through expo-secure-store', async () => {
    await savesLoadsAndClears(createDeviceKeyStore());
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('izi.identity.key', expect.any(String));
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('izi.identity.key');
  });

  it('uses localStorage on the web', async () => {
    mockIsWeb = true;
    const values = new Map<string, string>();
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        setItem: (name: string, value: string) => void values.set(name, value),
        getItem: (name: string) => values.get(name) ?? null,
        removeItem: (name: string) => void values.delete(name),
      },
    });
    try {
      const store = createDeviceKeyStore();
      await savesLoadsAndClears(store);
      await store.save(key());
      expect([...values.keys()]).toEqual(['izi.identity.key']);
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe('the memory key store', () => {
  it('saves, loads and clears', async () => {
    await savesLoadsAndClears(createMemoryKeyStore());
  });
});
