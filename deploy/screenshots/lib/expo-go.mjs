// Expo Go for a branch's Expo SDK: the SDK from the branch's package file, the client from Expo's versions
// list, a checked download into the cache. Android's is an .apk; iOS's is a .tar.gz, unpacked into a folder
// named .app. Everything that comes from the branch or the network is data to check, never code or a path to
// follow (Android's cache has one writer, the fetch container).
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, rmSync,
  unlinkSync, utimesSync,
} from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from './proc.mjs';

export const VERSIONS_URL = 'https://api.expo.dev/v2/versions/latest';
// Where GitHub sends a release asset download: the one host a real fetch went to (21 Dec 2026). If GitHub
// moves its assets, the run stops with "redirect to <host> is not allowed"; add the host only if it is
// under githubusercontent.com.
export const REDIRECT_HOSTS = ['release-assets.githubusercontent.com'];

// The whole tool, every try and wait included, ends inside this: the workflow's "Fetch Expo Go" step has 12
// minutes, container start included, and the fallback to an older cached client must still get to run. A
// try is cut short when the budget ends, and none starts after it. Unpacking the iOS client is not cut short
// by it: it has its own limit, UNPACK_TIMEOUT_MS, on top.
export const BUDGET_MS = 600_000;
const VERSIONS_TIMEOUT_MS = 30_000;
const VERSIONS_MAX_BYTES = 1024 * 1024;
// Per attempt. The runner's link speed is not measured: 224 MB in 300 s needs 0.75 MB/s.
export const DOWNLOAD_TIMEOUT_MS = 300_000;
// Network errors and timeouts are tried this often, waiting retryDelayMs, then twice that, between tries.
const VERSIONS_ATTEMPTS = 3;
export const DOWNLOAD_ATTEMPTS = 2;
const MAX_REDIRECTS = 5;
// A .part file this old belongs to a run that was killed: the clean-up may take it.
const STALE_PART_MS = 60 * 60 * 1000;
const PACKAGE_MAX_BYTES = 1024 * 1024;
const UNPACK_TIMEOUT_MS = 60_000;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);
// What an app must hold at its top: its description and Expo Go's executable.
const APP_FILES = ['Info.plist', 'Expo Go'];

const SDK_ERROR = 'cannot read the Expo SDK from the package file';

// The SDK major of the branch's apps/mobile/package.json. The text is the branch's: only the number leaves.
export function sdkMajor(packageJsonText) {
  let expo;
  try {
    expo = JSON.parse(packageJsonText)?.dependencies?.expo;
  } catch {
    throw new Error(SDK_ERROR);
  }
  const match = typeof expo === 'string' ? /^[~^]?([1-9]\d)\./.exec(expo) : null;
  if (!match) throw new Error(SDK_ERROR);
  return Number(match[1]);
}

// Reads the branch's package file as text: a plain file, no link in its path, at most 1 MB.
export function readPackageText(file) {
  const fail = (why) => {
    throw new Error(`cannot read the package file: ${why}`);
  };
  const full = path.resolve(file);
  const { root } = path.parse(full);
  let at = root;
  for (const part of full.slice(root.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    let stat;
    try {
      stat = lstatSync(at);
    } catch {
      fail('it does not exist');
    }
    if (stat.isSymbolicLink()) fail('its path holds a link');
  }
  if (!lstatSync(full).isFile()) fail('it is not a plain file');
  // O_NOFOLLOW and O_NONBLOCK (a fifo swapped in after the check does not hang us) where the system has them.
  const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) fail('it is not a plain file');
    if (stat.size > PACKAGE_MAX_BYTES) fail('it is larger than 1 MB');
    const buffer = Buffer.alloc(PACKAGE_MAX_BYTES + 1);
    let length = 0;
    for (let n; length < buffer.length && (n = readSync(fd, buffer, length, buffer.length - length, null)) > 0;) {
      length += n;
    }
    if (length > PACKAGE_MAX_BYTES) fail('it is larger than 1 MB');
    return buffer.subarray(0, length).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function parseUrl(url, base) {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
}

// https, no user or password, the default port (URL drops an explicit :443, so port stays '').
function plainHttps(u) {
  return u !== null && u.protocol === 'https:' && u.port === '' && u.username === '' && u.password === '';
}

export function allowedDownloadUrl(url) {
  const u = parseUrl(url);
  return plainHttps(u) && u.hostname === 'github.com'
    && u.pathname.startsWith('/expo/expo-go-releases/releases/download/');
}

export function allowedRedirectUrl(url) {
  const u = parseUrl(url);
  return plainHttps(u) && REDIRECT_HOSTS.includes(u.hostname);
}

export function apkName(version) {
  return `Expo-Go-${version}.apk`;
}

export function appName(version) {
  return `Exponent-${version}.app`;
}

// What differs between the two clients. `asset` is the file name the download address must end with, `file`
// the name in the cache, `part` the name the download's .part file starts with.
const PLATFORMS = {
  android: {
    label: 'Android',
    versionKey: 'androidClientVersion',
    urlKey: 'androidClientUrl',
    asset: apkName,
    file: apkName,
    part: apkName,
    prefix: 'Expo-Go-',
    suffix: '.apk',
    magic: ZIP_MAGIC,
    wrongMagic: 'not an APK (no zip header)',
  },
  ios: {
    label: 'iOS',
    versionKey: 'iosClientVersion',
    urlKey: 'iosClientUrl',
    asset: (version) => `Expo-Go-${version}.tar.gz`,
    file: appName,
    part: (version) => `Exponent-${version}.tar.gz`,
    prefix: 'Exponent-',
    suffix: '.app',
    magic: GZIP_MAGIC,
    wrongMagic: 'not a gzip archive',
  },
};

export function pickClient(versions, major, platform = 'android') {
  const { label, versionKey, urlKey, asset } = PLATFORMS[platform];
  const entry = versions?.data?.sdkVersions?.[`${major}.0.0`];
  const version = entry?.[versionKey];
  const url = entry?.[urlKey];
  if (version === undefined || version === null || url === undefined || url === null) {
    throw new Error(`Expo has no ${label} client for SDK ${major}`);
  }
  if (typeof version !== 'string' || !new RegExp(`^${major}\\.\\d{1,3}\\.\\d{1,3}$`).test(version)) {
    throw new Error('unexpected Expo Go version');
  }
  // The address must also name the version the list gives, so the file we name after it is that client.
  if (typeof url !== 'string' || !allowedDownloadUrl(url) || !new URL(url).pathname.endsWith(`/${asset(version)}`)) {
    throw new Error('unexpected Expo Go address');
  }
  return { version, url };
}

function isFile(file) {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
}

// A client in the cache, never a link: Android's is a file, iOS's a folder with its Info.plist.
function isClient(file, platform) {
  if (platform === 'android') return isFile(file);
  try {
    return lstatSync(file).isDirectory() && isFile(path.join(file, 'Info.plist'));
  } catch {
    return false;
  }
}

function cachedVersions(cacheDir, major, platform) {
  const { prefix, suffix } = PLATFORMS[platform];
  const pattern = new RegExp(`^${prefix}(${major}\\.(\\d{1,3})\\.(\\d{1,3}))\\${suffix}$`);
  const found = [];
  for (const name of readdirSync(cacheDir)) {
    const match = pattern.exec(name);
    if (!match || !isClient(path.join(cacheDir, name), platform)) continue;
    found.push({ name, version: match[1], minor: Number(match[2]), patch: Number(match[3]) });
  }
  return found.sort((a, b) => b.minor - a.minor || b.patch - a.patch);
}

export function newestCached(cacheDir, major, platform = 'android') {
  return cachedVersions(cacheDir, major, platform)[0]?.name ?? null;
}

function touch(file) {
  const now = new Date();
  utimesSync(file, now, now);
}

// A network failure: fetch rejecting, or a body breaking off, or a time limit. Only these are tried again;
// a refusal (address, size, content) or a local error (a full disk) is not.
class NetworkError extends Error {
  constructor(error) {
    super([error?.message, error?.cause?.message].filter(Boolean).join(': ') || 'network error', { cause: error });
    this.name = 'NetworkError';
  }
}

async function net(promise) {
  try {
    return await promise;
  } catch (error) {
    throw new NetworkError(error);
  }
}

// attempt gets the time it may take: its own limit, or what is left of the budget when that is less.
async function withRetries(attempt, { attempts, timeoutMs, retryDelayMs, deadline }) {
  for (let tries = 1; ; tries++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new NetworkError(new Error('out of time'));
    try {
      return await attempt(Math.min(timeoutMs, left));
    } catch (error) {
      if (!(error instanceof NetworkError) || tries === attempts) throw error;
      if (Date.now() + retryDelayMs * tries >= deadline) throw error;
      await sleep(retryDelayMs * tries);
    }
  }
}

// Reads a body chunk by chunk; network failures come out as NetworkError. onChunk may throw to stop.
async function eachChunk(response, onChunk) {
  if (!response.body) return;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await net(reader.read());
      if (done) return;
      await onChunk(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function getVersions(fetchImpl, timeoutMs) {
  const response = await net(fetchImpl(VERSIONS_URL, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }));
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const chunks = [];
  let total = 0;
  await eachChunk(response, (bytes) => {
    total += bytes.length;
    if (total > VERSIONS_MAX_BYTES) throw new Error(`the versions list is larger than ${VERSIONS_MAX_BYTES} bytes`);
    chunks.push(bytes);
  });
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function describeHost(url) {
  return parseUrl(url)?.host || 'an unreadable address';
}

async function openDownload(url, fetchImpl, signal) {
  let current = url;
  for (let redirects = 0; ; redirects++) {
    const response = await net(fetchImpl(current, { redirect: 'manual', signal }));
    if (!REDIRECT_STATUSES.has(response.status)) {
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      return response;
    }
    await response.body?.cancel();
    if (redirects === MAX_REDIRECTS) throw new Error(`too many redirects (more than ${MAX_REDIRECTS})`);
    const location = response.headers.get('location');
    const next = location === null ? null : parseUrl(location, current);
    if (next === null || !allowedRedirectUrl(next.href)) {
      throw new Error(`redirect to ${next === null ? 'no address' : describeHost(next.href)} is not allowed`);
    }
    current = next.href;
  }
}

// Writes all of bytes: a short write is continued, a write of nothing is an error.
async function writeAll(handle, bytes) {
  for (let offset = 0; offset < bytes.length; ) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset);
    if (!(bytesWritten > 0)) throw new Error('could not write to the cache');
    offset += bytesWritten;
  }
}

// .part files (and, for iOS, half-unpacked folders) of runs that were killed: those older than an hour go,
// fresh ones (a run going on) stay.
function removeStaleParts(cacheDir, platform) {
  for (const name of readdirSync(cacheDir)) {
    if (!name.startsWith(PLATFORMS[platform].prefix)) continue;
    const download = name.endsWith('.part');
    const unpacked = platform === 'ios' && /\.app\.part-\d+-[0-9a-f]{8}$/.test(name);
    if (!download && !unpacked) continue;
    const file = path.join(cacheDir, name);
    try {
      const stat = lstatSync(file);
      if (Date.now() - stat.mtimeMs <= STALE_PART_MS) continue;
      if (download && (stat.isFile() || stat.isSymbolicLink())) unlinkSync(file);
      else if (unpacked && stat.isDirectory()) rmSync(file, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to take.
    }
  }
}

// The default unpacking: a fixed program, and both paths are names this tool made.
async function unpackWithTar(archive, dir) {
  const result = await run('/usr/bin/tar', ['-xzf', archive, '-C', dir], { timeoutMs: UNPACK_TIMEOUT_MS });
  if (result.timedOut) throw new Error(`cannot unpack: longer than ${UNPACK_TIMEOUT_MS} ms`);
  if (result.code !== 0) throw new Error(`cannot unpack: ${result.stderr.trim().slice(0, 500)}`);
}

// A link stays inside when it is relative (the folder gets another name) and what it resolves to, as the
// system resolves it, is in the folder. realpathSync.native: the other one reads `a/..` as text.
function linkStaysInside(link, root) {
  if (path.isAbsolute(readlinkSync(link))) return false;
  let real;
  try {
    real = realpathSync.native(link);
  } catch {
    return false;
  }
  return real === root || real.startsWith(root + path.sep);
}

function checkApp(dir) {
  for (const name of APP_FILES) {
    if (!isFile(path.join(dir, name))) throw new Error(`the archive does not hold the app (no file ${name} at its top)`);
  }
  const root = realpathSync.native(dir);
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isSymbolicLink() && !linkStaysInside(full, root)) {
        throw new Error('the archive holds a link that leaves the app');
      }
    }
  };
  walk(dir);
}

// Unpacked beside the target, checked, then renamed: the client's name never holds half an app.
async function installApp(archive, target, untar) {
  const staging = `${target}.part-${process.pid}-${randomBytes(4).toString('hex')}`;
  await mkdir(staging);
  try {
    await untar(archive, staging);
    // The archive may set the folder's time, and the clean-ups go by it.
    touch(staging);
    checkApp(staging);
    // A client there now is another run's, made since this one looked, and may be in use.
    if (isClient(target, 'ios')) {
      touch(target);
      await rm(staging, { recursive: true, force: true });
      return;
    }
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
  } catch (error) {
    // What cannot be removed is left to a later clean-up: the reason is what counts.
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

// Downloads into a .part file, checks it, hands it to store, and leaves no .part behind.
async function downloadOnce({ url, cacheDir, name, magic, wrongMagic, store, fetchImpl, maxBytes, openFile, timeoutMs }) {
  const signal = AbortSignal.timeout(timeoutMs);
  // Unique per attempt (a pid alone repeats from container to container); wx never writes through a link.
  const partFile = path.join(cacheDir, `${name}.${process.pid}.${randomBytes(4).toString('hex')}.part`);
  let handle;
  try {
    const response = await openDownload(url, fetchImpl, signal);
    const header = response.headers.get('content-length');
    const expected = header !== null && /^\d+$/.test(header) ? Number(header) : null;
    if (expected !== null && expected > maxBytes) {
      await response.body?.cancel();
      throw new Error(`larger than ${maxBytes} bytes`);
    }
    handle = await openFile(partFile, 'wx');
    let total = 0;
    const head = [];
    await eachChunk(response, async (bytes) => {
      if (total < magic.length) head.push(bytes.subarray(0, magic.length - total));
      total += bytes.length;
      if (total > maxBytes) throw new Error(`larger than ${maxBytes} bytes`);
      if (total >= magic.length && head.length > 0) {
        if (!Buffer.concat(head).equals(magic)) throw new Error(wrongMagic);
        head.length = 0;
      }
      await writeAll(handle, bytes);
    });
    if (total < magic.length) throw new Error(wrongMagic);
    if (expected !== null && total !== expected) throw new Error(`ended after ${total} bytes, expected ${expected}`);
    await handle.sync();
    const { size } = await handle.stat();
    if (size !== total) throw new Error(`the cache holds ${size} bytes of the ${total} received`);
    await handle.close();
    handle = undefined;
    await store(partFile);
    await rm(partFile, { force: true });
  } catch (error) {
    await handle?.close().catch(() => {});
    await rm(partFile, { force: true });
    throw error;
  }
}

function useCached(cacheDir, cached, sdk, why) {
  touch(path.join(cacheDir, cached.name));
  return {
    sdk,
    version: cached.version,
    file: cached.name,
    source: 'cache-offline',
    warning: `${why}; using the cached ${cached.name}`,
  };
}

// Options past maxBytes are for tests: retryDelayMs (1 s, then 2 s), openFile (fs/promises open), budgetMs,
// untar (iOS: unpacks the archive into the folder).
export async function ensureExpoGo({
  packageText,
  cacheDir,
  fetchImpl = fetch,
  maxBytes = 400 * 1024 * 1024,
  retryDelayMs = 1000,
  openFile = open,
  budgetMs = BUDGET_MS,
  platform = 'android',
  untar = unpackWithTar,
}) {
  const sdk = sdkMajor(packageText);
  const deadline = Date.now() + budgetMs;
  let versions;
  try {
    versions = await withRetries((timeoutMs) => getVersions(fetchImpl, timeoutMs), {
      attempts: VERSIONS_ATTEMPTS, timeoutMs: VERSIONS_TIMEOUT_MS, retryDelayMs, deadline,
    });
  } catch (error) {
    const why = `cannot reach Expo for the versions list (${error.message})`;
    const cached = cachedVersions(cacheDir, sdk, platform)[0];
    if (!cached) {
      throw new Error(`cannot reach Expo for the versions list and no Expo Go for SDK ${sdk} is cached (${error.message})`, {
        cause: error,
      });
    }
    return useCached(cacheDir, cached, sdk, why);
  }
  const { version, url } = pickClient(versions, sdk, platform);
  const { file: fileName, part, magic, wrongMagic } = PLATFORMS[platform];
  const file = fileName(version);
  const target = path.join(cacheDir, file);
  if (isClient(target, platform)) {
    touch(target);
    return { sdk, version, file, source: 'cache' };
  }
  removeStaleParts(cacheDir, platform);
  const store = platform === 'ios'
    ? (partFile) => installApp(partFile, target, untar)
    : (partFile) => rename(partFile, target);
  const download = { url, cacheDir, name: part(version), magic, wrongMagic, store, fetchImpl, maxBytes, openFile };
  try {
    await withRetries(
      (timeoutMs) => downloadOnce({ ...download, timeoutMs }),
      { attempts: DOWNLOAD_ATTEMPTS, timeoutMs: DOWNLOAD_TIMEOUT_MS, retryDelayMs, deadline },
    );
  } catch (error) {
    const why = `cannot download ${file}: ${error.message}`;
    // Only when the network failed: a refused address or a bad file stops the run, loud.
    const cached = error instanceof NetworkError ? cachedVersions(cacheDir, sdk, platform)[0] : undefined;
    if (!cached) throw new Error(why, { cause: error });
    return useCached(cacheDir, cached, sdk, why);
  }
  return { sdk, version, file, source: 'download' };
}
