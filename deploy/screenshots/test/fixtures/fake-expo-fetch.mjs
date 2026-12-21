// Test preload for fetch-expo-go.mjs (`node --import <this> fetch-expo-go.mjs ...`): fetch gets fixed answers,
// so the command's success path runs without a network.
const URL58 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.7/Expo-Go-58.0.7.apk';
const ASSET = 'https://release-assets.githubusercontent.com/x';
const versions = {
  data: { sdkVersions: { '58.0.0': { androidClientVersion: '58.0.7', androidClientUrl: URL58 } } },
};

globalThis.fetch = async (url) => {
  if (url === 'https://api.expo.dev/v2/versions/latest') return new Response(JSON.stringify(versions));
  if (url === URL58) return new Response(null, { status: 302, headers: { location: ASSET } });
  if (url === ASSET) return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
  throw new TypeError(`fetch failed: ${url}`);
};
