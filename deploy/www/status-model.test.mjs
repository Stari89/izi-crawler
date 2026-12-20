process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseEnvStatus,
  formatDeployedAt,
  liveState,
  parseBackupStatus,
  backupState,
  formatBytes,
  parseBuilds,
  appName,
  buildsFromResponse,
  parseWebVersion,
  webState,
  webUrl,
} from './status-model.js';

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

test('parseEnvStatus keeps webVersion', () => {
  const at = '"deployedAt":"2026-12-03T14:10:00Z"';
  assert.equal(parseEnvStatus(`{"version":"sha-1a2b3c4","webVersion":"sha-1a2b3c4",${at}}`).webVersion, 'sha-1a2b3c4');
  for (const web of ['', ',"webVersion":""', ',"webVersion":5', ',"webVersion":null']) {
    const parsed = parseEnvStatus(`{"version":"v0.1.0",${at}${web}}`);
    assert.notEqual(parsed, null, web);
    assert.equal(parsed.version, 'v0.1.0');
    assert.equal(parsed.webVersion, null, web);
  }
});

test('parseWebVersion reads version.json', () => {
  assert.equal(parseWebVersion('{"version":"v1.0.0"}'), 'v1.0.0');
  for (const text of [null, '', '{', '[]', 'null', '"v1"', '{"version":""}', '{"version":1}', '{}']) {
    assert.equal(parseWebVersion(text), null, String(text));
  }
});

test('webState compares the live web with the API', () => {
  assert.equal(webState('v1', 'v1'), 'up');
  assert.equal(webState('v1', 'v2'), 'mismatch');
  assert.equal(webState('v1', null), 'down');
});

test('webUrl names both environments', () => {
  assert.equal(webUrl('staging'), 'https://staging.izi-crawler.dko.si');
  assert.equal(webUrl('beta'), 'https://beta.izi-crawler.dko.si');
  assert.equal(webUrl('prod'), undefined);
  assert.equal(webUrl('toString'), undefined);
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

const build = (o = {}) => ({
  profile: 'beta',
  version: '0.4.0',
  versionCode: 40,
  builtAt: '2026-11-28T10:00:00Z',
  file: 'apk/beta/izi-crawler-beta-0.4.0.apk',
  size: 61_000_000,
  ...o,
});

test('parseBuilds keeps valid entries in order', () => {
  const text = JSON.stringify([build(), build({ profile: 'staging', version: '0.4.2', file: 'apk/staging/izi-crawler-staging-0.4.2.apk' })]);
  const builds = parseBuilds(text);
  assert.equal(builds.length, 2);
  assert.equal(builds[0].profile, 'beta');
  assert.equal(builds[0].version, '0.4.0');
  assert.equal(builds[0].size, 61_000_000);
  assert.equal(builds[0].file, 'apk/beta/izi-crawler-beta-0.4.0.apk');
  assert.ok(builds[0].builtAt instanceof Date);
  assert.equal(builds[0].builtAt.toISOString(), '2026-11-28T10:00:00.000Z');
  assert.equal(builds[1].profile, 'staging');
});

test('parseBuilds keeps the build number, or null when it is missing or invalid', () => {
  const text = JSON.stringify([
    build(),
    build({ versionCode: undefined }),
    build({ versionCode: 0 }),
    build({ versionCode: 1.5 }),
    build({ versionCode: '7' }),
  ]);
  assert.deepEqual(
    parseBuilds(text).map((b) => b.build),
    [40, null, null, null, null],
  );
});

test('parseBuilds returns [] for bad JSON or a non-array', () => {
  assert.deepEqual(parseBuilds(null), []);
  assert.deepEqual(parseBuilds(''), []);
  assert.deepEqual(parseBuilds('{'), []);
  assert.deepEqual(parseBuilds('{}'), []);
  assert.deepEqual(parseBuilds('null'), []);
});

test('parseBuilds drops invalid entries', () => {
  const good = build();
  const text = JSON.stringify([
    build({ profile: 'prod', file: 'apk/prod/x.apk' }),
    build({ file: '../x.apk' }),
    build({ file: 'apk/beta/../../x.apk' }),
    build({ file: 'https://evil.example/apk/beta/x.apk' }),
    build({ file: 'apk/staging/x.apk' }),
    build({ file: 'apk/beta/x.txt' }),
    build({ builtAt: 'yesterday' }),
    build({ version: '' }),
    build({ size: 'big' }),
    null,
    'x',
    good,
  ]);
  assert.deepEqual(parseBuilds(text).map((b) => b.file), [good.file]);
});

test('appName names both profiles', () => {
  assert.equal(appName('staging'), 'Izi Crawler Staging');
  assert.equal(appName('beta'), 'Izi Crawler Beta');
});

test('parseBuilds drops bad size and builtAt, keeps mixed-profile order', () => {
  const a = build({ profile: 'staging', file: 'apk/staging/a.apk' });
  const b = build({ file: 'apk/beta/b.apk' });
  const c = build({ profile: 'staging', file: 'apk/staging/c.apk' });
  const text = JSON.stringify([
    a,
    build({ size: -1 }),
    build({ size: null }),
    build({ size: 'NaN' }),
    build({ builtAt: 1764324000 }),
    build({ builtAt: null }),
    b,
    c,
  ]);
  assert.deepEqual(parseBuilds(text).map((x) => x.file), [a.file, b.file, c.file]);
});

test('buildsFromResponse returns null on failures so the page keeps its list', () => {
  assert.equal(buildsFromResponse(null, ''), null);
  assert.equal(buildsFromResponse({ ok: false, status: 500 }, ''), null);
  assert.equal(buildsFromResponse({ ok: false, status: 503 }, '[]'), null);
});

test('buildsFromResponse treats 404 and empty or invalid lists as none', () => {
  assert.deepEqual(buildsFromResponse({ ok: false, status: 404 }, 'Not found'), []);
  assert.deepEqual(buildsFromResponse({ ok: true, status: 200 }, '[]'), []);
  assert.deepEqual(buildsFromResponse({ ok: true, status: 200 }, 'junk'), []);
  assert.equal(buildsFromResponse({ ok: true, status: 200 }, JSON.stringify([build()])).length, 1);
});
