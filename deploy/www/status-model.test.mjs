process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnvStatus, formatDeployedAt, liveState, parseBackupStatus, backupState, formatBytes } from './status-model.js';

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

test('parseBackupStatus returns null for missing or broken input', () => {
  assert.equal(parseBackupStatus(''), null);
  assert.equal(parseBackupStatus('{'), null);
  assert.equal(parseBackupStatus('[]'), null);
  assert.equal(parseBackupStatus('{"result":"ok"}'), null);
  assert.equal(parseBackupStatus('{"at":"nope","result":"ok"}'), null);
  assert.equal(parseBackupStatus('{"at":"2026-12-05T03:00:00Z","result":"maybe"}'), null);
});

test('parseBackupStatus parses ok and failed records', () => {
  const ok = parseBackupStatus(
    '{"at":"2026-12-05T03:00:00Z","result":"ok","databaseBytes":12000000,"photosBytes":400000000}',
  );
  assert.equal(ok.result, 'ok');
  assert.equal(ok.at.toISOString(), '2026-12-05T03:00:00.000Z');
  assert.equal(ok.totalBytes, 412000000);
  const failed = parseBackupStatus('{"at":"2026-12-05T03:00:00Z","result":"failed"}');
  assert.equal(failed.result, 'failed');
  assert.equal(failed.totalBytes, null);
});

test('backupState classifies by result and age', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  const rec = (result, iso) => ({ at: new Date(iso), result, totalBytes: null });
  assert.equal(backupState(null, now), 'none');
  assert.equal(backupState(rec('ok', '2026-12-05T10:00:00Z'), now), 'ok');
  assert.equal(backupState(rec('ok', '2026-12-03T23:00:00Z'), now), 'stale');
  assert.equal(backupState(rec('failed', '2026-12-05T10:00:00Z'), now), 'failed');
  assert.equal(backupState(rec('failed', '2026-11-01T10:00:00Z'), now), 'failed');
});

test('formatBytes uses base 1000 units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(412_000_000), '412 MB');
  assert.equal(formatBytes(1_500_000_000), '1.5 GB');
  assert.equal(formatBytes(5_000), '5.0 KB');
});
