import { defineConfig, devices } from '@playwright/test';

// `npm run test:web:dev` runs against the dev server on port 8081; WEB_BASE_URL does the same for any address.
const devServer =
  process.env.npm_lifecycle_event === 'test:web:dev' ? 'http://localhost:8081' : undefined;
const external = process.env.WEB_BASE_URL ?? devServer;
const baseURL = external ?? 'http://localhost:8098';

const viewport = { width: 412, height: 915 };

export default defineConfig({
  testDir: './e2e',
  // Fails at the start, with what to do, when the API is not answering or does not allow this page's origin.
  globalSetup: './e2e/global-setup.ts',
  reporter: 'list',
  forbidOnly: !!process.env.CI,
  use: {
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    baseURL,
    viewport,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // The tabs' rule leans on each browser's own locks, so its tests also run in Firefox and
    // WebKit, when asked: WEB_ALL_BROWSERS=1 (CI installs Chromium only).
    ...(process.env.WEB_ALL_BROWSERS === '1'
      ? [
          {
            name: 'firefox',
            testMatch: /tabs\.spec\.ts/,
            use: { ...devices['Desktop Firefox'], viewport },
          },
          {
            name: 'webkit',
            testMatch: /tabs\.spec\.ts/,
            use: { ...devices['Desktop Safari'], viewport },
          },
        ]
      : []),
  ],
  // Without WEB_BASE_URL the tests run against the web export, served locally.
  webServer: external
    ? undefined
    : {
        // The export includes the fixtures, for the database screen's tests.
        env: { EXPO_PUBLIC_FIXTURES: '1' },
        command: 'npx expo export --platform web && node e2e/serve.mjs dist 8098',
        url: baseURL,
        timeout: 300_000,
        // A busy port 8098 must fail loudly, not test whatever is there.
        reuseExistingServer: false,
      },
});
