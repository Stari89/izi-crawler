import { closeSharedAppData, hasSharedAppData } from '@/data/app/shared-app-data';

// What a test that renders the app's root needs, so it runs the real data layer: the database on
// node:sqlite behind the real openAppDatabase, and the device's
// native modules as memory. A test file's own jest.mock of any of these wins over these.

// The device's files, by name: a file keeps its rows when it is closed and opened again, as on
// a device, and every test starts with none.
const mockFiles = new Map<string, import('@/data/db/types').Engine>();
jest.mock('@/data/db/expo-engine', () => ({
  openExpoEngine: async (name: string) => {
    let engine = mockFiles.get(name);
    if (!engine) {
      const { createNodeEngine } = jest.requireActual(
        '@/data/db/testing/node-engine',
      ) as typeof import('@/data/db/testing/node-engine');
      mockFiles.set(name, (engine = createNodeEngine()));
    }
    return { ...engine, close: async () => undefined };
  },
  deleteExpoDatabase: async (name: string) => {
    await mockFiles.get(name)?.close();
    mockFiles.delete(name);
  },
  releaseExpoFiles: async () => true,
}));

jest.mock('expo-crypto', () => jest.requireActual('@/data/testing/expo-crypto-node'));

const mockSecureStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockSecureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecureStore.set(key, value),
  deleteItemAsync: async (key: string) => void mockSecureStore.delete(key),
}));

jest.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: async () => ({}),
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));

// No location and no prompt, unless a test says otherwise (`mockLocation` in
// `@/test/location`): the permission was never asked for, and asking refuses it.
jest.mock('expo-location', () =>
  (jest.requireActual('@/test/location') as typeof import('@/test/location')).expoLocationMock(),
);

// The app holds one database for the whole run. Between tests it is closed and forgotten, after
// the screens that use it are gone, so each test starts as a first open of an empty device.
afterEach(async () => {
  if (hasSharedAppData()) {
    // Loaded only here: a test that rendered the app has it already, and no other test needs it.
    const { cleanup } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@testing-library/react-native') as typeof import('@testing-library/react-native');
    await cleanup();
    await closeSharedAppData();
  }
  (jest.requireActual('@/test/location') as typeof import('@/test/location')).resetLocation();
  mockSecureStore.clear();
  for (const engine of mockFiles.values()) await engine.close();
  mockFiles.clear();
});
