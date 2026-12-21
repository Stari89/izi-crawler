// Writes .env from .env.example, generating fresh random values for the keys left empty there.
// Usage: npm run dev:setup            (an existing .env only gains keys it lacks; no existing line changes)
//        npm run dev:setup -- --force (replaces it; then reset the containers: npm run dev:infra:reset)
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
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
  AUTH_TOKEN_SECRET: () => hex(32),
};

const generateLine = (line, missing) => {
  const match = /^([A-Z0-9_]+)=$/.exec(line);
  if (!match) return line;
  const generate = generators[match[1]];
  if (!generate) {
    missing.push(match[1]);
    return line;
  }
  return `${match[1]}=${generate()}`;
};

if (existsSync(envPath) && !process.argv.includes('--force')) {
  // Add the keys that .env.example has and .env lacks; never touch a line that is there, never print a value.
  const have = new Set(
    readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
      .filter(Boolean),
  );
  const unresolved = [];
  const added = [];
  const additions = [];
  for (const line of readFileSync(examplePath, 'utf8').split(/\r?\n/)) {
    const key = /^([A-Z0-9_]+)=/.exec(line)?.[1];
    if (!key || have.has(key)) continue;
    added.push(key);
    additions.push(generateLine(line, unresolved));
  }
  if (unresolved.length > 0) {
    console.error(
      `.env lacks keys that have no value or generator in .env.example: ${unresolved.join(', ')}`,
    );
    process.exit(1);
  }
  if (additions.length === 0) {
    console.log('.env already has every key in .env.example; nothing to add.');
    process.exit(0);
  }
  const current = readFileSync(envPath, 'utf8');
  const gap = current === '' || current.endsWith('\n') ? '' : '\n';
  appendFileSync(envPath, `${gap}${additions.join('\n')}\n`);
  console.log(`Added to .env: ${added.join(', ')}. Existing lines are unchanged.`);
  process.exit(0);
}

const lines = readFileSync(examplePath, 'utf8').split(/\r?\n/);
const missing = [];
const out = lines.map((line) => generateLine(line, missing));

if (missing.length > 0) {
  console.error(`No generator for empty keys in .env.example: ${missing.join(', ')}`);
  process.exit(1);
}

writeFileSync(envPath, out.join('\n'), { mode: 0o600 });
console.log('Wrote .env with freshly generated dev secrets.');
