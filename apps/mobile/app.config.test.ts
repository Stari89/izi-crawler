import type { ExpoConfig } from 'expo/config';

type Config = ExpoConfig & {
  android: { versionCode: number; package: string };
  extra: { eas?: { projectId: string } };
};

const KEYS = ['APP_VARIANT', 'APP_VERSION', 'ANDROID_VERSION_CODE', 'EAS_PROJECT_ID', 'IZI_SCREENSHOTS'] as const;

// Fresh module per call: app.config.ts reads process.env at import time.
function load(env: Partial<Record<(typeof KEYS)[number], string>> = {}) {
  const saved = { ...process.env };
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
  try {
    let config: Config | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      config = require('./app.config').default;
    });
    return config as Config;
  } finally {
    process.env = saved;
  }
}

describe('app.config', () => {
  it('uses defaults without env', () => {
    const c = load();
    expect(c.version).toBe('0.0.0');
    expect(c.android.versionCode).toBe(1);
    expect(c.extra.eas).toBeUndefined();
  });

  it('reads version and version code from env', () => {
    const c = load({ APP_VERSION: '0.1.1-3-gabc1234', ANDROID_VERSION_CODE: '42' });
    expect(c.version).toBe('0.1.1-3-gabc1234');
    expect(c.android.versionCode).toBe(42);
  });

  it.each(['0', '-1', 'abc', '1.5'])('rejects ANDROID_VERSION_CODE=%s', (v) => {
    expect(() => load({ ANDROID_VERSION_CODE: v })).toThrow();
  });

  it('reads the EAS project id from env', () => {
    const c = load({ EAS_PROJECT_ID: 'x' });
    expect(c.extra.eas?.projectId).toBe('x');
    expect(c.owner).toBe('stari89');
  });

  it('keeps the variant behavior', () => {
    expect(load({ APP_VARIANT: 'beta' }).android.package).toBe('com.stari89.izicrawler.beta');
  });

  it('has a neutral web variant for the web image', () => {
    const c = load({ APP_VARIANT: 'web' });
    expect(c.name).toBe('Izi Crawler');
    expect(c.android.package).toBe('com.stari89.izicrawler.web');
    expect(c.ios?.bundleIdentifier).toBe('com.stari89.izicrawler.web');
    expect(c.extra).toMatchObject({ variant: 'web' });
  });

  it('keeps the development variant by default', () => {
    expect(load().name).toBe('Izi Crawler Dev');
  });

  it('locks the app to portrait', () => {
    expect(load().orientation).toBe('portrait');
  });

  it('leaves rotation free for screenshot runs', () => {
    expect(load({ IZI_SCREENSHOTS: '1' }).orientation).toBe('default');
  });

  it.each(['0', 'true', ''])('stays portrait with IZI_SCREENSHOTS=%s', (v) => {
    expect(load({ IZI_SCREENSHOTS: v }).orientation).toBe('portrait');
  });

  it('configures the web build', () => {
    expect(load().web).toEqual({
      bundler: 'metro',
      output: 'single',
      favicon: './assets/images/favicon.png',
    });
  });
});
