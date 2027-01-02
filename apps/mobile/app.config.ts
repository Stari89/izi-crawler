import type { ExpoConfig } from 'expo/config';

type Variant = 'development' | 'staging' | 'beta' | 'web';

const variants: Record<Variant, { name: string; id: string }> = {
  development: { name: 'Izi Crawler Dev', id: 'com.stari89.izicrawler.dev' },
  staging: { name: 'Izi Crawler Staging', id: 'com.stari89.izicrawler.staging' },
  beta: { name: 'Izi Crawler Beta', id: 'com.stari89.izicrawler.beta' },
  // The web image's variant: names no environment, so one image serves them all. Web only; the
  // native build scripts accept staging and beta alone.
  web: { name: 'Izi Crawler', id: 'com.stari89.izicrawler.web' },
};

function resolveVariant(raw: string | undefined): Variant {
  if (!raw) return 'development';
  if (raw in variants) return raw as Variant;
  throw new Error(
    `Unknown APP_VARIANT "${raw}". Expected one of: ${Object.keys(variants).join(', ')}`,
  );
}

function resolveVersionCode(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 1;
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new Error(`ANDROID_VERSION_CODE must be a positive integer, got "${raw}"`);
  }
  return Number(raw);
}

const variant = resolveVariant(process.env.APP_VARIANT);
const { name, id } = variants[variant];
const versionCode = resolveVersionCode(process.env.ANDROID_VERSION_CODE);
// Why env: the project id is not committed; the build machine supplies it.
const easProjectId = process.env.EAS_PROJECT_ID;

const config: ExpoConfig = {
  name,
  slug: 'izi-crawler',
  owner: 'stari89',
  version: process.env.APP_VERSION || '0.0.0',
  // The Screenshots workflow sets IZI_SCREENSHOTS=1 so its landscape passes can rotate the app.
  orientation: process.env.IZI_SCREENSHOTS === '1' ? 'default' : 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'izicrawler',
  userInterfaceStyle: 'automatic',
  ios: { bundleIdentifier: id },
  android: {
    package: id,
    versionCode,
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
  },
  web: { bundler: 'metro', output: 'single', favicon: './assets/images/favicon.png' },
  plugins: [
    // One bundle on the web, as on the phones. Expo splits the web's bundle by route unless told
    // otherwise, and a route's part is fetched when the route is first opened: with no connection
    // a screen not opened before would not open, and the app has to work there.
    ['expo-router', { asyncRoutes: { web: false } }],
    [
      'expo-splash-screen',
      { backgroundColor: '#208AEF', image: './assets/images/splash-icon.png', imageWidth: 76 },
    ],
    // The location is read once, after a press, for the pin of a place the person names at a
    // check-in: while the app is in use only, never in the background.
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Your location puts a place you check in at on the map. It is read only when you check in.',
        // Every other usage text is switched off: the plugin writes its own for each one that
        // is not, and the app would declare "always" and motion that it never asks for.
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        locationFullAccuracyPermission: false,
        isAndroidBackgroundLocationEnabled: false,
        isIosBackgroundLocationEnabled: false,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: { variant, ...(easProjectId ? { eas: { projectId: easProjectId } } : {}) },
};

export default config;
