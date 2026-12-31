import * as SecureStore from 'expo-secure-store';

import { fromBase64Url, toBase64Url } from './base64url';
import { isWeb } from '@/theme/platform';

// Where the device's private key is kept.
export interface KeyStore {
  load(): Promise<Uint8Array | null>;
  save(privateKey: Uint8Array): Promise<void>;
  clear(): Promise<void>;
}

const KEY = 'izi.identity.key';

const decode = (text: string | null): Uint8Array | null =>
  text === null ? null : fromBase64Url(text);

// The system's secure storage on the phones; the browser has none, so localStorage on the web.
export function createDeviceKeyStore(): KeyStore {
  if (isWeb) {
    return {
      load: async () => decode(globalThis.localStorage.getItem(KEY)),
      save: async (privateKey) => globalThis.localStorage.setItem(KEY, toBase64Url(privateKey)),
      clear: async () => globalThis.localStorage.removeItem(KEY),
    };
  }
  return {
    load: async () => decode(await SecureStore.getItemAsync(KEY)),
    save: (privateKey) => SecureStore.setItemAsync(KEY, toBase64Url(privateKey)),
    clear: () => SecureStore.deleteItemAsync(KEY),
  };
}

export function createMemoryKeyStore(): KeyStore {
  let key: Uint8Array | null = null;
  return {
    load: async () => key && key.slice(),
    save: async (privateKey) => {
      key = privateKey.slice();
    },
    clear: async () => {
      key = null;
    },
  };
}
