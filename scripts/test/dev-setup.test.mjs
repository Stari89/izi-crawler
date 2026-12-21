import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import process from 'node:process';

const real = join(import.meta.dirname, '..', '..');
const dirs = [];

// A throwaway copy of the repo's root: the script finds .env and .env.example next to its parent folder.
function sandbox(example, env) {
  const dir = mkdtempSync(join(tmpdir(), 'dev-setup-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'scripts'));
  cpSync(join(real, 'scripts', 'dev-setup.mjs'), join(dir, 'scripts', 'dev-setup.mjs'));
  writeFileSync(join(dir, '.env.example'), example);
  if (env !== undefined) writeFileSync(join(dir, '.env'), env);
  return dir;
}

const run = (dir, ...args) =>
  spawnSync(process.execPath, [join(dir, 'scripts', 'dev-setup.mjs'), ...args], {
    encoding: 'utf8',
  });

after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const example = 'DB_PASSWORD=\nPORT=3000\nCORS_ORIGINS=http://localhost:8081\n';

test('an existing .env gains the keys it lacks and keeps every existing line', () => {
  const existing = 'DB_PASSWORD=secret-value-1\nPORT=4000\n';
  const dir = sandbox(example, existing);
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(dir, '.env'), 'utf8'),
    `${existing}CORS_ORIGINS=http://localhost:8081\n`,
  );
  assert.match(result.stdout, /CORS_ORIGINS/);
  assert.doesNotMatch(result.stdout + result.stderr, /secret-value-1|4000/);
});

test('an existing .env that has every key is left alone', () => {
  const existing = 'DB_PASSWORD=x\nPORT=1\nCORS_ORIGINS=http://other\n';
  const dir = sandbox(example, existing);
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), existing);
  assert.match(result.stdout, /nothing to add/i);
});

test('a missing key with no value in the example is not invented', () => {
  const dir = sandbox('NEW_SECRET=\nPORT=3000\n', 'PORT=3000\n');
  const result = run(dir);
  assert.notEqual(result.status, 0);
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), 'PORT=3000\n');
  assert.match(result.stderr, /NEW_SECRET/);
});

test('a fresh run still writes .env with generated secrets', () => {
  const dir = sandbox('DB_PASSWORD=\nPORT=3000\n');
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  const [generated, port] = readFileSync(join(dir, '.env'), 'utf8').split('\n');
  const [key, value] = generated.split('=');
  assert.equal(key, 'DB_PASSWORD');
  assert.match(value, /^[0-9a-f]{48}$/);
  assert.equal(port, 'PORT=3000');
});

test('an empty AUTH_TOKEN_SECRET in the example becomes 64 hex characters in a new .env', () => {
  const dir = sandbox('AUTH_TOKEN_SECRET=\nPORT=3000\n');
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  const [generated] = readFileSync(join(dir, '.env'), 'utf8').split('\n');
  assert.match(generated, /^AUTH_TOKEN_SECRET=[0-9a-f]{64}$/);
});

test('AUTH_TOKEN_SECRET is added to an existing .env that lacks it, without printing it', () => {
  const dir = sandbox('AUTH_TOKEN_SECRET=\nPORT=3000\n', 'PORT=3000\n');
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(join(dir, '.env'), 'utf8').split('\n');
  assert.equal(lines[0], 'PORT=3000');
  assert.match(lines[1], /^AUTH_TOKEN_SECRET=[0-9a-f]{64}$/);
  assert.doesNotMatch(result.stdout + result.stderr, /[0-9a-f]{64}/);
});
