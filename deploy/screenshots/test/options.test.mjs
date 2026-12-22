import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageError, parseOptions, readJson } from '../lib/options.mjs';

const SPEC = { required: ['plan', 'expo-go'], numbers: { workers: [3, 1, 16], 'settle-ms': [3000, 0] } };
const parse = (...args) => parseOptions(SPEC, args);

test('gives the values by camelCase name, with the defaults', () => {
  assert.deepEqual(parse('--plan', 'p', '--expo-go', 'e'), { plan: 'p', expoGo: 'e', workers: 3, settleMs: 3000 });
  assert.equal(parse('--plan', 'p', '--expo-go', 'e', '--settle-ms', '0').settleMs, 0);
});

test('a missing, unknown or wrong option is a usage error', () => {
  const refuses = (args, message) =>
    assert.throws(() => parse(...args), (error) => error instanceof UsageError && message.test(error.message));
  refuses(['--plan', 'p'], /^missing --expo-go$/);
  refuses(['--plan', 'p', '--expo-go', 'e', '--what', 'x'], /--what/);
  refuses(['--plan', 'p', '--expo-go', 'e', '--workers', '17'], /^--workers must be a whole number from 1 to 16$/);
  refuses(['--plan', 'p', '--expo-go', 'e', '--settle-ms', '1.5'], /^--settle-ms must be a whole number from 0$/);
});

test('a file that cannot be read is a usage error', () => {
  assert.throws(() => readJson('/no/such/file.json', 'the plan'), /^Error: cannot read the plan \/no\/such\/file\.json: /);
});
