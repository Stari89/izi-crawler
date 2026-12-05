import type { ExpoConfig } from 'expo/config';

type Variant = 'development' | 'staging' | 'beta';

const variants: Record<Variant, { name: string; id: string }> = {
  development: { name: 'Izi Crawler Dev', id: 'com.stari89.izicrawler.dev' },
  staging: { name: 'Izi Crawler Staging', id: 'com.stari89.izicrawler.staging' },
  beta: { name: 'Izi Crawler Beta', id: 'com.stari89.izicrawler.beta' },
};

function resolveVariant(raw: string | undefined): Variant {
  if (!raw) return 'development';
  if (raw in variants) return raw as Variant;
  throw new Error(
    `Unknown APP_VARIANT "${raw}". Expected one of: ${Object.keys(variants).join(', ')}`,
  );
}

const variant = resolveVariant(process.env.APP_VARIANT);
const { name, id } = variants[variant];

const config: ExpoConfig = {
  name,
  slug: 'izi-crawler',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'izicrawler',
  userInterfaceStyle: 'automatic',
  ios: { bundleIdentifier: id },
  android: {
    package: id,
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      { backgroundColor: '#208AEF', image: './assets/images/splash-icon.png', imageWidth: 76 },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: { variant },
};

export default config;
