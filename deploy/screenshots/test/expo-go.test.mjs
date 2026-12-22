import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { open } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BUDGET_MS, DOWNLOAD_ATTEMPTS, DOWNLOAD_TIMEOUT_MS, REDIRECT_HOSTS, VERSIONS_URL, allowedDownloadUrl, allowedRedirectUrl, apkName, appName, ensureExpoGo as ensureExpoGoNow, newestCached, pickClient,
  readPackageText, sdkMajor,
} from '../lib/expo-go.mjs';

// Node's fetch Response; a global, as fetch itself is.
const { ReadableStream, Response } = globalThis;
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'fetch-expo-go.mjs');

const URL58 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.7/Expo-Go-58.0.7.apk';
const URL57 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-57.0.3/Expo-Go-57.0.3.apk';
const IOS58 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.9/Expo-Go-58.0.9.tar.gz';
const IOS57 = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-57.0.5/Expo-Go-57.0.5.tar.gz';
const versions = {
  data: {
    sdkVersions: {
      '58.0.0': { androidClientVersion: '58.0.7', androidClientUrl: URL58, iosClientVersion: '58.0.9', iosClientUrl: IOS58 },
      '57.0.0': { androidClientVersion: '57.0.3', androidClientUrl: URL57, iosClientVersion: '57.0.5', iosClientUrl: IOS57 },
    },
  },
};
const APK = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('rest of the apk')]);
// No waiting between tries in tests.
const ensureExpoGo = (options) => ensureExpoGoNow({ retryDelayMs: 0, ...options });
const pkg = (expo) => JSON.stringify({ dependencies: { expo } });

// By its real path: macOS's temporary folder is behind a link, which the package file's check refuses.
function tempDir(prefix = 'expo-go-') {
  return mkdtempSync(path.join(realpathSync(tmpdir()), prefix));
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
const json = (value) => (init) => {
  assert.equal(init?.redirect, 'error');
  return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
};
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
    pkg('latest'), pkg('~8.0.0'), pkg('~08.0.0'), pkg('~58'), pkg('file:../x'), pkg('$(id)'), pkg('58'), pkg(58),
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
  // The header alone stops it: the body would end at 19 bytes, well under maxBytes.
  await assert.rejects(run(APK, { maxBytes: 100 }, { headers: { 'content-length': '1000' } }), /larger than 100 bytes/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(Buffer.from('PK')), /not an APK/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(null), /not an APK/);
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
  assert.equal(result.file, 'Expo-Go-58.0.10.apk');
  assert.equal(result.version, '58.0.10');
  assert.equal(result.source, 'cache-offline');
  assert.match(result.warning, /cannot reach Expo for the versions list.*using the cached Expo-Go-58.0.10.apk/);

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
    // from 'x' and side-effect imports (import 'x'), either quote.
    const specifiers = [...source.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(specifiers.length > 0, file);
    // The library may load the one layer that starts processes, for unpacking the iOS client.
    const own = file === script ? './lib/expo-go.mjs' : './proc.mjs';
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:') || specifier === own, `${file}: ${specifier}`);
    }
    assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(|child_process|node:vm|\beval\s*\(|new Function/, file);
  }
  const library = readFileSync(path.join(here, '..', 'lib', 'expo-go.mjs'), 'utf8');
  // One process, a fixed program.
  assert.deepEqual([...library.matchAll(/\brun\(([^,]*),/g)].map((m) => m[1]), ["'/usr/bin/tar'"]);
  const proc = readFileSync(path.join(here, '..', 'lib', 'proc.mjs'), 'utf8');
  for (const [, specifier] of proc.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)) {
    assert.ok(specifier.startsWith('node:'), `proc.mjs: ${specifier}`);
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

test('follows a relative redirect, and checks where it leads', async () => {
  const cacheDir = tempDir();
  const { fetchImpl, calls } = fakeFetch({
    [VERSIONS_URL]: json(versions),
    [URL58]: redirect('https://release-assets.githubusercontent.com/a/one'),
    'https://release-assets.githubusercontent.com/a/one': redirect('../b'),
    'https://release-assets.githubusercontent.com/b': body(APK),
  });
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.equal(result.source, 'download');
  assert.equal(calls.at(-1), 'https://release-assets.githubusercontent.com/b');

  // Relative to github.com stays on github.com, which is not a redirect host.
  const other = tempDir();
  const refused = fakeFetch({ [VERSIONS_URL]: json(versions), [URL58]: redirect('/x') });
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: other, fetchImpl: refused.fetchImpl }),
    /redirect to github\.com is not allowed/);
});

// A file handle that passes everything to the real one, with its write changed.
function handleWith(write) {
  return async (file, flags) => {
    const real = await open(file, flags);
    return {
      write: (bytes, offset, length) => write(real, bytes, offset, length),
      sync: () => real.sync(),
      stat: () => real.stat(),
      close: () => real.close(),
    };
  };
}
const assetRoutes = (asset) => ({
  [VERSIONS_URL]: json(versions),
  [URL58]: redirect('https://release-assets.githubusercontent.com/x'),
  'https://release-assets.githubusercontent.com/x': asset,
});

test('short writes are continued, and what reached the disk is checked', async () => {
  const big = Buffer.concat([APK, Buffer.alloc(5000, 7)]);
  // At most 3 bytes per write, reported honestly: the file still comes out whole.
  const cacheDir = tempDir();
  const slow = handleWith((real, bytes, offset, length) => real.write(bytes, offset, Math.min(length, 3)));
  const { fetchImpl } = fakeFetch(assetRoutes(body(big)));
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl, openFile: slow });
  assert.equal(result.source, 'download');
  assert.deepEqual(readFileSync(path.join(cacheDir, 'Expo-Go-58.0.7.apk')), big);

  // A write that claims everything but stores half (a disk filling up): refused, nothing left behind.
  const lying = handleWith(async (real, bytes, offset, length) => {
    await real.write(bytes, offset, Math.ceil(length / 2));
    return { bytesWritten: length };
  });
  const other = tempDir();
  await assert.rejects(
    ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: other, fetchImpl: fakeFetch(assetRoutes(body(big))).fetchImpl,
      openFile: lying }),
    /the cache holds \d+ bytes of the 5019 received/);
  assert.deepEqual(readdirSync(other), []);

  // A write of nothing is an error, not an endless loop.
  const stuck = handleWith(async () => ({ bytesWritten: 0 }));
  const third = tempDir();
  await assert.rejects(
    ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: third, fetchImpl: fakeFetch(assetRoutes(body(big))).fetchImpl,
      openFile: stuck }),
    /could not write to the cache/);
  assert.deepEqual(readdirSync(third), []);
});

test('network failures are tried three times', async () => {
  let versionTries = 0;
  const flakyVersions = (init) => {
    versionTries += 1;
    if (versionTries < 3) throw new TypeError('fetch failed');
    return json(versions)(init);
  };
  let assetTries = 0;
  // The first answer breaks off after the zip header; the second is whole.
  const flakyAsset = () => {
    assetTries += 1;
    if (assetTries > 1) return new Response(APK);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(APK.subarray(0, 6)));
        controller.error(new TypeError('terminated'));
      },
    }));
  };
  const cacheDir = tempDir();
  const { fetchImpl } = fakeFetch({ ...assetRoutes(flakyAsset), [VERSIONS_URL]: flakyVersions });
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.equal(result.source, 'download');
  assert.equal(versionTries, 3);
  assert.equal(assetTries, 2);
  assert.deepEqual(readdirSync(cacheDir), ['Expo-Go-58.0.7.apk']);
});

test('when the download cannot be reached, an older client of the SDK is used', async () => {
  const down = () => {
    throw new TypeError('fetch failed');
  };
  const cacheDir = tempDir();
  writeFileSync(path.join(cacheDir, 'Expo-Go-58.0.5.apk'), APK);
  writeFileSync(path.join(cacheDir, 'Expo-Go-57.0.3.apk'), APK);
  const { fetchImpl, calls } = fakeFetch(assetRoutes(down));
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.equal(result.file, 'Expo-Go-58.0.5.apk');
  assert.equal(result.source, 'cache-offline');
  assert.match(result.warning, /cannot download Expo-Go-58\.0\.7\.apk: fetch failed; using the cached Expo-Go-58\.0\.5\.apk/);
  assert.equal(calls.filter((c) => c === 'https://release-assets.githubusercontent.com/x').length, DOWNLOAD_ATTEMPTS);

  // Another SDK's client is no stand-in.
  const only57 = tempDir();
  writeFileSync(path.join(only57, 'Expo-Go-57.0.3.apk'), APK);
  await assert.rejects(
    ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir: only57, fetchImpl: fakeFetch(assetRoutes(down)).fetchImpl }),
    /cannot download Expo-Go-58\.0\.7\.apk: fetch failed/);

  // A bad file is not a network failure: tried once, no stand-in, the run stops.
  const bad = fakeFetch(assetRoutes(body(Buffer.from('<html>'))));
  await assert.rejects(ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl: bad.fetchImpl }), /not an APK/);
  assert.equal(bad.calls.filter((c) => c === 'https://release-assets.githubusercontent.com/x').length, 1);
});

// The workflow's "Fetch Expo Go" step has 12 minutes, container start included: the tool must end by itself
// well inside that, so its fallback to an older cached client can still run.
test('every try fits in the overall budget, and the budget in the step', () => {
  assert.equal(DOWNLOAD_ATTEMPTS, 2);
  assert.ok(DOWNLOAD_ATTEMPTS * DOWNLOAD_TIMEOUT_MS <= BUDGET_MS);
  assert.ok(BUDGET_MS <= 10 * 60 * 1000, `${BUDGET_MS} ms`);
});

test('a download still running when the budget ends gives way to the cached client', async () => {
  const cacheDir = tempDir();
  writeFileSync(path.join(cacheDir, 'Expo-Go-58.0.5.apk'), APK);
  // A body that never ends: only the fetch's signal stops it, as with a real stalled download.
  const stalled = (init) =>
    new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(APK.subarray(0, 6)));
        init.signal.addEventListener('abort', () => controller.error(init.signal.reason));
      },
    }));
  const { fetchImpl, calls } = fakeFetch(assetRoutes(stalled));
  const began = Date.now();
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl, budgetMs: 500 });
  assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
  assert.equal(result.source, 'cache-offline');
  assert.equal(result.file, 'Expo-Go-58.0.5.apk');
  assert.match(result.warning, /cannot download Expo-Go-58\.0\.7\.apk: /);
  // The first try used the whole budget: no second one is started.
  assert.equal(calls.filter((c) => c === 'https://release-assets.githubusercontent.com/x').length, 1);
  assert.deepEqual(readdirSync(cacheDir).sort(), ['Expo-Go-58.0.5.apk']);
});

test('the versions list counts against the budget too', async () => {
  const cacheDir = tempDir();
  writeFileSync(path.join(cacheDir, 'Expo-Go-58.0.5.apk'), APK);
  const hanging = (init) =>
    new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const { fetchImpl, calls } = fakeFetch({ [VERSIONS_URL]: hanging });
  const began = Date.now();
  const result = await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl, budgetMs: 300 });
  assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
  assert.equal(result.source, 'cache-offline');
  assert.equal(calls.length, 1);
});

test('the versions list is refused past 1 MB', async () => {
  const cacheDir = tempDir();
  const huge = () => new Response(' '.repeat(1024 * 1024 + 1));
  await assert.rejects(
    ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl: fakeFetch({ [VERSIONS_URL]: huge }).fetchImpl }),
    /no Expo Go for SDK 58 is cached \(the versions list is larger than 1048576 bytes\)/);
});

test('.part files of killed runs older than an hour go; fresh ones stay', async () => {
  const cacheDir = tempDir();
  const stale = path.join(cacheDir, 'Expo-Go-58.0.7.apk.12.0a0b0c0d.part');
  const fresh = path.join(cacheDir, 'Expo-Go-58.0.7.apk.34.1a1b1c1d.part');
  writeFileSync(stale, 'x');
  writeFileSync(fresh, 'y');
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(stale, old, old);
  const { fetchImpl } = fakeFetch(assetRoutes(body(APK)));
  await ensureExpoGo({ packageText: pkg('~58.1.1'), cacheDir, fetchImpl });
  assert.deepEqual(readdirSync(cacheDir).sort(), ['Expo-Go-58.0.7.apk', path.basename(fresh)]);
});

test('the command succeeds: out file and the line it prints', () => {
  const dir = tempDir();
  const packageFile = path.join(dir, 'package.json');
  writeFileSync(packageFile, pkg('~58.1.1'));
  const cacheDir = path.join(dir, 'cache');
  mkdirSync(cacheDir);
  const out = path.join(dir, 'expo-go.json');
  const args = ['--package', packageFile, '--cache', cacheDir, '--out', out];
  // The preload swaps fetch for fixed answers, as a test option to node itself: the tool has no such option.
  const preload = pathToFileURL(path.join(here, 'fixtures', 'fake-expo-fetch.mjs')).href;
  const run = () => spawnSync(process.execPath, ['--import', preload, script, ...args], { encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, 'expo go: Expo-Go-58.0.7.apk (download)\n');
  assert.equal(first.stderr, '');
  assert.equal(readFileSync(out, 'utf8'), '{\n  "sdk": 58,\n  "version": "58.0.7",\n  "file": "Expo-Go-58.0.7.apk"\n}\n');
  assert.deepEqual(readdirSync(cacheDir), ['Expo-Go-58.0.7.apk']);
  assert.deepEqual(readdirSync(dir).sort(), ['cache', 'expo-go.json', 'package.json']);
  const second = run();
  assert.equal(second.stdout, 'expo go: Expo-Go-58.0.7.apk (cache)\n');

  // A failing run takes away what an earlier run wrote.
  writeFileSync(packageFile, pkg('latest'));
  const failed = run();
  assert.equal(failed.status, 1);
  assert.ok(!existsSync(out));
});

const ASSET = 'https://release-assets.githubusercontent.com/ios';
const TGZ = Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.from('rest of the archive')]);
const iosRoutes = (url = IOS58, asset = body(TGZ)) => ({
  [VERSIONS_URL]: json(versions),
  [url]: redirect(ASSET),
  [ASSET]: asset,
});
// An untar stand-in: writes the given files into the folder, as unpacking would.
const fakeUntar = (files = ['Info.plist', 'Expo Go'], more = () => {}) => async (archive, dir) => {
  assert.deepEqual(readFileSync(archive), TGZ);
  for (const name of files) writeFileSync(path.join(dir, name), name);
  more(dir);
};
const ensureIos = (options) => ensureExpoGo({ packageText: pkg('~58.1.1'), platform: 'ios', untar: fakeUntar(), ...options });

// A cached iOS client, as an earlier run left it.
function cachedApp(cacheDir, version) {
  const dir = path.join(cacheDir, `Exponent-${version}.app`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'Info.plist'), 'plist');
  return dir;
}

test('picks the iOS client of the SDK', () => {
  assert.deepEqual(pickClient(versions, 58, 'ios'), { version: '58.0.9', url: IOS58 });
  assert.throws(() => pickClient(versions, 59, 'ios'), /no iOS client for SDK 59/);
  assert.deepEqual(pickClient(versions, 58), { version: '58.0.7', url: URL58 });
  assert.equal(appName('58.0.9'), 'Exponent-58.0.9.app');
  // The Android address is not an iOS client.
  assert.throws(() => pickClient({ data: { sdkVersions: { '58.0.0': { iosClientVersion: '58.0.7', iosClientUrl: URL58 } } } },
    58, 'ios'), /unexpected Expo Go address/);
});

test('downloads and unpacks once', async () => {
  const cacheDir = tempDir();
  const { fetchImpl, calls } = fakeFetch(iosRoutes());
  const first = await ensureIos({ cacheDir, fetchImpl });
  assert.deepEqual(first, { sdk: 58, version: '58.0.9', file: 'Exponent-58.0.9.app', source: 'download' });
  assert.deepEqual(readdirSync(cacheDir), ['Exponent-58.0.9.app']);
  const app = path.join(cacheDir, 'Exponent-58.0.9.app');
  assert.deepEqual(readdirSync(app).sort(), ['Expo Go', 'Info.plist']);

  calls.length = 0;
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(app, old, old);
  const second = await ensureIos({ cacheDir, fetchImpl });
  assert.equal(second.source, 'cache');
  assert.deepEqual(calls, [VERSIONS_URL]);
  assert.ok(statSync(app).mtimeMs > old.getTime() + 1000);
});

test('refuses a download that is not gzip', async () => {
  const cacheDir = tempDir();
  for (const bytes of [APK, Buffer.from([0x1f])]) {
    const { fetchImpl } = fakeFetch(iosRoutes(IOS58, body(bytes)));
    const untar = async () => assert.fail('not to be unpacked');
    await assert.rejects(ensureIos({ cacheDir, fetchImpl, untar }), /not a gzip archive/);
    assert.deepEqual(readdirSync(cacheDir), []);
  }
});

test('refuses an archive without the app, or one that cannot be unpacked', async () => {
  const cacheDir = tempDir();
  const run = (untar) => ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar });
  await assert.rejects(run(fakeUntar(['Expo Go'])), /Info\.plist/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(fakeUntar(['Info.plist'])), /Expo Go/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(fakeUntar(['Expo Go'], (dir) => mkdirSync(path.join(dir, 'Info.plist')))), /Info\.plist/);
  assert.deepEqual(readdirSync(cacheDir), []);
  await assert.rejects(run(fakeUntar(['Info.plist'], () => {
    throw new Error('tar broke');
  })), /cannot download Exponent-58\.0\.9\.app: tar broke/);
  assert.deepEqual(readdirSync(cacheDir), []);
});

test('refuses a link that leaves the app; keeps one that stays inside', { skip: process.platform === 'win32' }, async () => {
  const outside = tempDir();
  const run = (cacheDir, more) => ensureIos({
    cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar: fakeUntar(['Info.plist', 'Expo Go'], more),
  });
  const nested = (target) => (dir) => {
    mkdirSync(path.join(dir, 'Frameworks'));
    symlinkSync(target, path.join(dir, 'Frameworks', 'link'));
  };
  for (const more of [
    (dir) => symlinkSync('/etc', path.join(dir, 'link')),
    nested('../..'),
    nested(outside),
    nested('missing'),
    // Textually inside, but `s` is the folder itself, so `s/..` is its parent.
    (dir) => {
      symlinkSync('.', path.join(dir, 's'));
      symlinkSync('s/..', path.join(dir, 't'));
    },
    // An absolute link into the folder would point at the old place after the rename.
    (dir) => symlinkSync(path.join(dir, 'Expo Go'), path.join(dir, 'absolute')),
  ]) {
    const cacheDir = tempDir();
    await assert.rejects(run(cacheDir, more), /link/);
    assert.deepEqual(readdirSync(cacheDir), []);
  }
  const cacheDir = tempDir();
  assert.equal((await run(cacheDir, nested('../Expo Go'))).source, 'download');
});

test('a broken folder under the client\'s name is replaced', async () => {
  const cacheDir = tempDir();
  const app = path.join(cacheDir, 'Exponent-58.0.9.app');
  mkdirSync(app);
  writeFileSync(path.join(app, 'half'), 'x');
  const result = await ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl });
  assert.equal(result.source, 'download');
  assert.deepEqual(readdirSync(app).sort(), ['Expo Go', 'Info.plist']);
});

test('a client another run put there meanwhile is kept', async () => {
  const cacheDir = tempDir();
  const untar = fakeUntar(['Info.plist', 'Expo Go'], () => cachedApp(cacheDir, '58.0.9'));
  const result = await ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar });
  assert.equal(result.file, 'Exponent-58.0.9.app');
  assert.deepEqual(readdirSync(cacheDir), ['Exponent-58.0.9.app']);
  assert.equal(readFileSync(path.join(cacheDir, 'Exponent-58.0.9.app', 'Info.plist'), 'utf8'), 'plist');
});

test('a folder time the archive sets does not make the client look old', async () => {
  const cacheDir = tempDir();
  const old = new Date('2020-01-01T00:00:00Z');
  const untar = fakeUntar(['Info.plist', 'Expo Go'], (dir) => utimesSync(dir, old, old));
  await ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar });
  assert.ok(Date.now() - statSync(path.join(cacheDir, 'Exponent-58.0.9.app')).mtimeMs < 60_000);
});

// Root can remove anything, and Windows has no such modes.
const canRemoveAll = process.platform === 'win32' || process.getuid() === 0;
test('a half-unpacked folder that cannot be removed does not hide why', { skip: canRemoveAll }, async () => {
  const cacheDir = tempDir();
  let locked;
  const untar = fakeUntar(['Info.plist'], (dir) => {
    locked = path.join(dir, 'locked');
    mkdirSync(locked);
    writeFileSync(path.join(locked, 'file'), 'x');
    chmodSync(locked, 0o500);
    throw new Error('tar broke');
  });
  try {
    await assert.rejects(ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar }), /: tar broke$/);
  } finally {
    chmodSync(locked, 0o700);
  }
});

test('a branch on another SDK gets that SDK\'s iOS client', async () => {
  const cacheDir = tempDir();
  const app58 = cachedApp(cacheDir, '58.0.9');
  const before = statSync(app58).mtimeMs;
  const result = await ensureIos({ packageText: pkg('~57.0.3'), cacheDir, fetchImpl: fakeFetch(iosRoutes(IOS57)).fetchImpl });
  assert.deepEqual(result, { sdk: 57, version: '57.0.5', file: 'Exponent-57.0.5.app', source: 'download' });
  assert.deepEqual(readdirSync(cacheDir).sort(), ['Exponent-57.0.5.app', 'Exponent-58.0.9.app']);
  assert.equal(statSync(app58).mtimeMs, before);
});

test('without Expo, the newest cached iOS client of that SDK is used', async () => {
  const cacheDir = tempDir();
  cachedApp(cacheDir, '58.0.5');
  cachedApp(cacheDir, '58.0.10');
  cachedApp(cacheDir, '57.0.3');
  mkdirSync(path.join(cacheDir, 'Exponent-58.0.50.app'));
  writeFileSync(path.join(cacheDir, 'Exponent-58.0.60.app'), 'a file');
  writeFileSync(path.join(cacheDir, 'Expo-Go-58.0.7.apk'), APK);
  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(newestCached(cacheDir, 58, 'ios'), 'Exponent-58.0.10.app');
  assert.equal(newestCached(cacheDir, 58), 'Expo-Go-58.0.7.apk');
  assert.equal(newestCached(cacheDir, 59, 'ios'), null);
  const result = await ensureIos({ cacheDir, fetchImpl: offline });
  assert.equal(result.file, 'Exponent-58.0.10.app');
  assert.equal(result.version, '58.0.10');
  assert.equal(result.source, 'cache-offline');

  // The same when only the download cannot be reached.
  const down = () => {
    throw new TypeError('fetch failed');
  };
  const later = await ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes(IOS58, down)).fetchImpl });
  assert.equal(later.file, 'Exponent-58.0.10.app');
  assert.match(later.warning, /cannot download Exponent-58\.0\.9\.app: fetch failed/);
});

test('leftovers of killed iOS runs older than an hour go; fresh ones stay', async () => {
  const cacheDir = tempDir();
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const staleFile = path.join(cacheDir, 'Exponent-58.0.9.tar.gz.12.0a0b0c0d.part');
  const staleDir = path.join(cacheDir, 'Exponent-58.0.9.app.part-12-0a0b0c0d');
  const freshDir = path.join(cacheDir, 'Exponent-58.0.9.app.part-34-1a1b1c1d');
  writeFileSync(staleFile, 'x');
  mkdirSync(staleDir);
  writeFileSync(path.join(staleDir, 'Info.plist'), 'x');
  mkdirSync(freshDir);
  utimesSync(staleFile, old, old);
  utimesSync(staleDir, old, old);
  await ensureIos({ cacheDir, fetchImpl: fakeFetch(iosRoutes()).fetchImpl });
  assert.deepEqual(readdirSync(cacheDir).sort(), ['Exponent-58.0.9.app', path.basename(freshDir)]);
});

test('the default unpacking is the system\'s tar', { skip: process.platform === 'win32' }, async () => {
  const source = tempDir();
  writeFileSync(path.join(source, 'Info.plist'), 'plist');
  writeFileSync(path.join(source, 'Expo Go'), 'binary');
  const archive = path.join(tempDir(), 'a.tar.gz');
  assert.equal(spawnSync('/usr/bin/tar', ['-czf', archive, '-C', source, '.']).status, 0);
  const cacheDir = tempDir();
  const { fetchImpl } = fakeFetch(iosRoutes(IOS58, body(readFileSync(archive))));
  await ensureIos({ cacheDir, fetchImpl, untar: undefined });
  assert.equal(readFileSync(path.join(cacheDir, 'Exponent-58.0.9.app', 'Expo Go'), 'utf8'), 'binary');

  // Not an archive past its two magic bytes: tar fails, nothing stays.
  const other = tempDir();
  await assert.rejects(ensureIos({ cacheDir: other, fetchImpl: fakeFetch(iosRoutes()).fetchImpl, untar: undefined }),
    /cannot unpack/);
  assert.deepEqual(readdirSync(other), []);
});

test('the command takes --platform', () => {
  const dir = tempDir();
  const packageFile = path.join(dir, 'package.json');
  writeFileSync(packageFile, pkg('latest'));
  const args = ['--package', packageFile, '--cache', dir, '--out', path.join(dir, 'expo-go.json'), '--platform'];
  const ios = runCommand([...args, 'ios']);
  assert.equal(ios.status, 1);
  assert.equal(ios.stderr, 'error: cannot read the Expo SDK from the package file\n');
  const windows = runCommand([...args, 'windows']);
  assert.equal(windows.status, 1);
  assert.equal(windows.stderr, 'error: --platform must be android or ios\n');

  // The platform reaches the library: the preload's versions list has no iOS client.
  writeFileSync(packageFile, pkg('~58.1.1'));
  const preload = pathToFileURL(path.join(here, 'fixtures', 'fake-expo-fetch.mjs')).href;
  const passed = spawnSync(process.execPath, ['--import', preload, script, ...args, 'ios'], { encoding: 'utf8' });
  assert.equal(passed.stderr, 'error: Expo has no iOS client for SDK 58\n');
});
