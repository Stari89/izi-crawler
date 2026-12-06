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
};
const nodeGlobals = { process: 'readonly' };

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
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  { ...reactHooks.configs.flat.recommended, files: ['apps/mobile/**/*.{ts,tsx}'] },
  { files: ['deploy/www/**/*.js'], languageOptions: { globals: browserGlobals } },
  { files: ['deploy/www/**/*.mjs'], languageOptions: { globals: nodeGlobals } },
  prettier,
);
