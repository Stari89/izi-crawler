import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

const browserGlobals = {
  document: 'readonly',
  fetch: 'readonly',
  AbortController: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  window: 'readonly',
  CSS: 'readonly',
};
const nodeGlobals = {
  process: 'readonly',
  console: 'readonly',
  URL: 'readonly',
  fetch: 'readonly',
  AbortSignal: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.expo/**',
      '**/android/**',
      '**/ios/**',
      'legacy/**',
      '**/node_modules/**',
      '**/coverage/**',
      // Fixture apps for the screenshots tests; one is broken on purpose.
      'deploy/screenshots/test/fixtures/**',
      '.claude/**',
      // Local, git-ignored browser output (screenshots, built pages, exported app).
      '.playwright-mcp/**',
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  { ...reactHooks.configs.flat.recommended, files: ['apps/mobile/**/*.{ts,tsx}'] },
  {
    files: ['deploy/www/**/*.js', 'deploy/screenshots/page/**/*.js'],
    languageOptions: { globals: browserGlobals },
  },
  {
    files: ['apps/mobile/*.config.js', 'apps/mobile/src/test/css-stub.js'],
    languageOptions: {
      globals: { require: 'readonly', module: 'readonly', __dirname: 'readonly' },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['deploy/www/**/*.mjs', 'apps/mobile/e2e/*.mjs', 'deploy/screenshots/**/*.mjs'],
    languageOptions: { globals: nodeGlobals },
  },
  prettier,
);
