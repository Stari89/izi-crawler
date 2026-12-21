import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REDIRECT_HOSTS, VERSIONS_URL, allowedDownloadUrl, allowedRedirectUrl, apkName, ensureExpoGo, newestCached, pickClient,
  readPackageText, sdkMajor,
} from '../lib/expo-go.mjs';

// Node's fetch Response; a global, as fetch itself is.
const { Response } = globalThis;
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'fetch-expo-go.mjs');

const URL58 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.7/Expo-Go-58.0.7.apk';
const URL57 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-57.0.3/Expo-Go-57.0.3.apk';
const versions = {
  data: {
    sdkVersions: {
      '58.0.0': { androidClientVersion: '58.0.7', androidClientUrl: URL58 },
      '57.0.0': { androidClientVersion: '57.0.3', androidClientUrl: URL57 },
    },
  },
};
const APK = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('rest of the apk')]);
const pkg = (expo) => JSON.stringify({ dependencies: { expo } });

function tempDir(prefix = 'expo-go-') {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

// A fetch stand-in: a map from address to a function that makes the Response. Records every address asked.
function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    const route = routes[String(url)];
    if (!route) throw new TypeError(`fetch failed: ${url}`);
    return route(init);
  };
  return { fetchImpl, calls };
}
const json = (value) => () => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const redirect = (location) => (init) => {
  assert.equal(init?.redirect, 'manual');
  return new Response(null, { status: 302, headers: { location } });
};
const body = (bytes) => () => new Response(bytes);

test('reads the SDK from the expo dependency', () => {
  assert.equal(sdkMajor(pkg('~58.1.1')), 58);
  assert.equal(sdkMajor(pkg('^58.0.0')), 58);
  assert.equal(sdkMajor(pkg('58.1.1')), 58);
  assert.equal(sdkMajor(pkg('~57.0.3')), 57);
});

test('refuses anything that is not a two-digit version', () => {
  for (const text of [
    pkg('latest'), pkg('~8.0.0'), pkg('~58'), pkg('file:../x'), pkg('$(id)'), pkg('58'), pkg(58),
    JSON.stringify({ dependencies: {} }), JSON.stringify({}), JSON.stringify(null), 'not json {',
  ]) {
    assert.throws(() => sdkMajor(text), /cannot read the Expo SDK/, text);
  }
});

test('picks the client of the SDK', () => {
  assert.deepEqual(pickClient(versions, 58), { version: '58.0.7', url: URL58 });
  assert.throws(() => pickClient(versions, 59), /no Android client for SDK 59/);
  assert.throws(() => pickClient(null, 58), /no Android client for SDK 58/);
  assert.throws(() => pickClient({ data: { sdkVersions: { '58.0.0': { androidClientVersion: '58.0.7' } } } }, 58),
    /no Android client for SDK 58/);
});

test('refuses a client version or address it does not expect', () => {
  const entry = (androidClientVersion, androidClientUrl) => ({
    data: { sdkVersions: { '58.0.0': { androidClientVersion, androidClientUrl } } },
  });
  assert.throws(() => pickClient(entry('57.0.1', URL58), 58), /unexpected Expo Go version/);
  assert.throws(() => pickClient(entry('58.0.7; x', URL58), 58), /unexpected Expo Go version/);
  assert.throws(() => pickClient(entry(58, URL58), 58), /unexpected Expo Go version/);
  for (const url of [
    'http://github.com/expo/expo-go-releases/releases/download/a.apk',
    'https://github.com.example.invalid/expo/expo-go-releases/releases/download/a.apk',
    'https://github.com/other/repo/releases/download/a.apk',
    'https://user@github.com/expo/expo-go-releases/releases/download/a.apk',
    'https://github.com:8443/expo/expo-go-releases/releases/download/a.apk',
    // An allowed address, but for another version than the one the list names.
    URL57,
    'not a url',
  ]) {
    assert.throws(() => pickClient(entry('58.0.7', url), 58), /unexpected Expo Go address/, url);
  }
});

test('the address rules', () => {
  assert.ok(allowedDownloadUrl(URL58));
  assert.ok(!allowedDownloadUrl('https://github.com/expo/expo-go-releases/releases/tag/x'));
  assert.ok(allowedRedirectUrl('https://release-assets.githubusercontent.com/x?sig=1'));
  assert.ok(!allowedRedirectUrl('http://release-assets.githubusercontent.com/x'));
  assert.ok(!allowedRedirectUrl('https://a:b@release-assets.githubusercontent.com/x'));
  assert.ok(!allowedRedirectUrl('https://release-assets.githubusercontent.com:444/x'));
  assert.ok(!allowedRedirectUrl('https://evil.githubusercontent.com.example.invalid/x'));
  assert.ok(!allowedRedirectUrl('nonsense'));
  assert.ok(!allowedRedirectUrl('https://objects.githubusercontent.com/x'));
  assert.deepEqual(REDIRECT_HOSTS, ['release-assets.githubusercontent.com']);
  assert.equal(apkName('58.0.7'), 'Expo-Go-58.0.7.apk');
  assert.equal(VERSIONS_URL, 'https://api.expo.dev/v2/versions/latest');
});

test('downloads once, through an allowed redirect', async () => {
  const cacheDir = tempDir();
  const { fetchImpl, calls } = fakeFetch({
    [VERSIONS_URL]: json(versions),
    [URL58]: redirect('https://release-assets.githubusercontent.com/x'),
    'https://release-assets.githubusercontent.com/x': body(APK),
  });
  const first = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.deepEqual(first, { sdk: 58, version: '58.0.7', file: 'Expo-Go-58.0.7.apk', source: 'download' });
  assert.deepEqual(readFileSync(path.join(cacheDir, 'Expo-Go-58.0.7.apk')), APK);
  assert.deepEqual(readdirSync(cacheDir), ['Expo-Go-58.0.7.apk']);

  calls.length = 0;
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(path.join(cacheDir, 'Expo-Go-58.0.7.apk'), old, old);
  const second = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.equal(second.source, 'cache');
  assert.deepEqual(calls, [VERSIONS_URL]);
  // The clean-up keeps the most recently used: a cache hit counts as a use.
  assert.ok(statSync(path.join(cacheDir, 'Expo-Go-58.0.7.apk')).mtimeMs > old.getTime() + 1000);
});

test('refuses a redirect to another host', async () => {
  const cacheDir = tempDir();
  const { fetchImpl } = fakeFetch({
    [VERSIONS_URL]: json(versions),
    [URL58]: redirect('https://example.invalid/x'),
    'https://example.invalid/x': body(APK),
  });
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl }), /redirect.*example\.invalid/);
  assert.deepEqual(readdirSync(cacheDir), []);
});

test('stops after five redirects', async () => {
  const cacheDir = tempDir();
  const hop = (n) => `https://release-assets.githubusercontent.com/${n}`;
  const routes = { [VERSIONS_URL]: json(versions), [URL58]: redirect(hop(0)) };
  for (let n = 0; n < 10; n++) routes[hop(n)] = redirect(hop(n + 1));
  const { fetchImpl } = fakeFetch(routes);
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl }), /too many redirects/);
  assert.deepEqual(readdirSync(cacheDir), []);
});

test('refuses a download that is not an APK, or too large, or cut short', async () => {
  const cacheDir = tempDir();
  const asset = 'https://release-assets.githubusercontent.com/x';
  const run = (bytes, options = {}, init = {}) => {
    const { fetchImpl } = fakeFetch({
      [VERSIONS_URL]: json(versions),
      [URL58]: redirect(asset),
      [asset]: () => new Response(bytes, init),
    });
    return ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl, ...options });
  };
  await assert.rejects(run(Buffer.from('<html>')), /not an APK/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(Buffer.concat([APK, Buffer.alloc(5)]), { maxBytes: 10 }), /larger than/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(APK, {}, { status: 404 }), /HTTP 404/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(APK, {}, { headers: { 'content-length': String(APK.length + 100) } }), /expected/);
  assert.deepEqual(readdirSync(cacheDir), []);
});

test('a branch on another SDK gets that SDK\'s client', async () => {
  const cacheDir = tempDir();
  const file58 = path.join(cacheDir, 'Expo-Go-58.0.7.apk');
  writeFileSync(file58, 'the 58 client');
  const before = statSync(file58).mtimeMs;
  const { fetchImpl } = fakeFetch({
    [VERSIONS_URL]: json(versions),
    [URL57]: redirect('https://release-assets.githubusercontent.com/y'),
    'https://release-assets.githubusercontent.com/y': body(APK),
  });
  const result = await ensureExpoGo({ packageText: pkg('~57.0.3'), cacheDir, fetchImpl });
  assert.deepEqual(result, { sdk: 57, version: '57.0.3', file: 'Expo-Go-57.0.3.apk', source: 'download' });
  assert.deepEqual(readFileSync(path.join(cacheDir, 'Expo-Go-57.0.3.apk')), APK);
  assert.equal(readFileSync(file58, 'utf8'), 'the 58 client');
  assert.equal(statSync(file58).mtimeMs, before);
});

test('without Expo, the newest cached client of that SDK is used', async () => {
  const cacheDir = tempDir();
  for (const name of ['Expo-Go-58.0.5.apk', 'Expo-Go-58.0.10.apk', 'Expo-Go-57.0.3.apk', 'Expo-Go-58.0.99.apk.part']) {
    writeFileSync(path.join(cacheDir, name), APK);
  }
  mkdirSync(path.join(cacheDir, 'Expo-Go-58.0.50.apk'));
  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(newestCached(cacheDir, 58), 'Expo-Go-58.0.10.apk');
  assert.equal(newestCached(cacheDir, 59), null);
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl: offline });
  assert.deepEqual(result, { sdk: 58, version: '58.0.10', file: 'Expo-Go-58.0.10.apk', source: 'cache-offline' });

  const empty = tempDir();
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: empty, fetchImpl: offline }),
    /cannot reach Expo for the versions list and no Expo Go for SDK 58 is cached/);
  const failing = fakeFetch({ [VERSIONS_URL]: () => new Response('down', { status: 503 }) });
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: empty, fetchImpl: failing.fetchImpl }),
    /no Expo Go for SDK 58 is cached/);
});

test('reads the package file only as a small plain file', (t) => {
  const dir = tempDir();
  const file = path.join(dir, 'package.json');
  writeFileSync(file, pkg('~58.1.1'));
  assert.equal(readPackageText(file), pkg('~58.1.1'));
  const big = path.join(dir, 'big.json');
  writeFileSync(big, ' '.repeat(2 * 1024 * 1024));
  assert.throws(() => readPackageText(big), /cannot read the package file/);
  assert.throws(() => readPackageText(dir), /cannot read the package file/);
  assert.throws(() => readPackageText(path.join(dir, 'missing.json')), /cannot read the package file/);

  // A link, to the file itself or in a folder on the way, is refused: the branch could point it anywhere.
  const target = path.join(tempDir(), 'secret.json');
  writeFileSync(target, pkg('~58.1.1'));
  try {
    symlinkSync(target, path.join(dir, 'link.json'));
    symlinkSync(path.dirname(target), path.join(dir, 'linkdir'), 'dir');
  } catch {
    t.skip('cannot create links here');
    return;
  }
  assert.throws(() => readPackageText(path.join(dir, 'link.json')), /cannot read the package file/);
  assert.throws(() => readPackageText(path.join(dir, 'linkdir', 'secret.json')), /cannot read the package file/);
});

test('the tools load only Node built-ins and their own library', () => {
  for (const file of [script, path.join(here, '..', 'lib', 'expo-go.mjs')]) {
    const source = readFileSync(file, 'utf8');
    const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1]);
    assert.ok(specifiers.length > 0, file);
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:') || specifier === './lib/expo-go.mjs', `${file}: ${specifier}`);
    }
    assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(|child_process|node:vm|\beval\s*\(|new Function/, file);
  }
});

function runCommand(args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

test('the command writes the out file', () => {
  const dir = tempDir();
  const packageFile = path.join(dir, 'package.json');
  writeFileSync(packageFile, pkg('latest'));
  const cacheDir = path.join(dir, 'cache');
  mkdirSync(cacheDir);
  const out = path.join(dir, 'expo-go.json');
  const result = runCommand(['--package', packageFile, '--cache', cacheDir, '--out', out]);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, 'error: cannot read the Expo SDK from the package file\n');
  assert.ok(!existsSync(out));
  assert.deepEqual(readdirSync(dir).sort(), ['cache', 'package.json']);
});

test('the command takes only its three options', () => {
  const dir = tempDir();
  const packageFile = path.join(dir, 'package.json');
  writeFileSync(packageFile, pkg('latest'));
  const out = path.join(dir, 'expo-go.json');
  for (const args of [
    ['--package', packageFile, '--cache', dir],
    ['--package', packageFile, '--cache', dir, '--out', out, '--import', 'x.mjs'],
    ['--package', packageFile, '--cache', dir, '--out', out, 'extra'],
    ['--package', packageFile, '--cache', path.join(dir, 'missing'), '--out', out],
  ]) {
    const result = runCommand(args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /^error: /);
    assert.ok(!existsSync(out));
  }
});
