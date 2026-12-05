// Writes .env from .env.example, generating fresh random values for the keys left empty there.
// Usage: npm run dev:setup            (refuses to overwrite an existing .env)
//        npm run dev:setup -- --force (replaces it; then reset the containers: npm run dev:infra:reset)
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import console from 'node:console';
import process from 'node:process';

const root = join(import.meta.dirname, '..');
const examplePath = join(root, '.env.example');
const envPath = join(root, '.env');

const hex = (bytes) => randomBytes(bytes).toString('hex');
const generators = {
  DB_PASSWORD: () => hex(24),
  // Garage key IDs are "GK" followed by 24 hex characters; secrets are 64 hex characters.
  S3_ACCESS_KEY: () => `GK${hex(12)}`,
  S3_SECRET_KEY: () => hex(32),
  GARAGE_RPC_SECRET: () => hex(32),
  GARAGE_ADMIN_TOKEN: () => hex(32),
};

if (existsSync(envPath) && !process.argv.includes('--force')) {
  console.error('.env already exists. Use `npm run dev:setup -- --force` to replace it.');
  process.exit(1);
}

const lines = readFileSync(examplePath, 'utf8').split(/\r?\n/);
const missing = [];
const out = lines.map((line) => {
  const match = /^([A-Z0-9_]+)=$/.exec(line);
  if (!match) return line;
  const generate = generators[match[1]];
  if (!generate) {
    missing.push(match[1]);
    return line;
  }
  return `${match[1]}=${generate()}`;
});

if (missing.length > 0) {
  console.error(`No generator for empty keys in .env.example: ${missing.join(', ')}`);
  process.exit(1);
}

writeFileSync(envPath, out.join('\n'), { mode: 0o600 });
console.log('Wrote .env with freshly generated dev secrets.');
