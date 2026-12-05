process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnvStatus, formatDeployedAt, liveState } from './status-model.js';

test('parseEnvStatus accepts a valid status file', () => {
  const parsed = parseEnvStatus('{"env":"staging","version":"sha-1a2b3c4","deployedAt":"2026-12-03T14:10:00Z"}');
  assert.equal(parsed.version, 'sha-1a2b3c4');
  assert.ok(parsed.deployedAt instanceof Date);
  assert.equal(parsed.deployedAt.toISOString(), '2026-12-03T14:10:00.000Z');
});

test('parseEnvStatus returns null for missing or broken input', () => {
  assert.equal(parseEnvStatus(null), null);
  assert.equal(parseEnvStatus(''), null);
  assert.equal(parseEnvStatus('{'), null);
  assert.equal(parseEnvStatus('null'), null);
  assert.equal(parseEnvStatus('[]'), null);
  assert.equal(parseEnvStatus('{"version":1,"deployedAt":"2026-12-03T14:10:00Z"}'), null);
  assert.equal(parseEnvStatus('{"version":"v1.0.0"}'), null);
  assert.equal(parseEnvStatus('{"version":"v1.0.0","deployedAt":"not a date"}'), null);
  assert.equal(parseEnvStatus('{"version":"v1.0.0","deployedAt":5}'), null);
});

test('liveState maps responses', () => {
  assert.equal(liveState({ ok: true, status: 200 }), 'up');
  assert.equal(liveState({ ok: false, status: 503 }), 'degraded');
  assert.equal(liveState({ ok: false, status: 502 }), 'down');
  assert.equal(liveState(null), 'down');
});

test('formatDeployedAt omits the year in the current year', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  assert.equal(formatDeployedAt(new Date('2026-12-03T14:10:00Z'), now), '3 Dec 14:10');
});

test('formatDeployedAt adds the year when it differs', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  assert.equal(formatDeployedAt(new Date('2025-12-03T14:10:00Z'), now), '3 Dec 2025 14:10');
});
