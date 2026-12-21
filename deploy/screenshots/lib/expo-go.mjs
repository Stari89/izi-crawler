// Expo Go for a branch's Expo SDK: the SDK from the branch's package file, the client from Expo's versions
// list, a checked download into the cache. Runs in the fetch container, the only writer of the cache, so
// everything that comes from the branch or the network is data to check, never code or a path to follow.
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, unlinkSync, utimesSync,
} from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const VERSIONS_URL = 'https://api.expo.dev/v2/versions/latest';
// Where GitHub sends a release asset download: the one host a real fetch went to (21 Dec 2026). If GitHub
// moves its assets, the run stops with "redirect to <host> is not allowed"; add the host only if it is
// under githubusercontent.com.
export const REDIRECT_HOSTS = ['release-assets.githubusercontent.com'];

// The whole tool, every try and wait included, ends inside this: the workflow's "Fetch Expo Go" step has 12
// minutes, container start included, and the fallback to an older cached client must still get to run. A
// try is cut short when the budget ends, and none starts after it.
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
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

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

export function pickClient(versions, major) {
  const entry = versions?.data?.sdkVersions?.[`${major}.0.0`];
  const version = entry?.androidClientVersion;
  const url = entry?.androidClientUrl;
  if (version === undefined || version === null || url === undefined || url === null) {
    throw new Error(`Expo has no Android client for SDK ${major}`);
  }
  if (typeof version !== 'string' || !new RegExp(`^${major}\\.\\d{1,3}\\.\\d{1,3}$`).test(version)) {
    throw new Error('unexpected Expo Go version');
  }
  // The address must also name the version the list gives, so the file we name after it is that client.
  if (typeof url !== 'string' || !allowedDownloadUrl(url) || !new URL(url).pathname.endsWith(`/${apkName(version)}`)) {
    throw new Error('unexpected Expo Go address');
  }
  return { version, url };
}

function cachedVersions(cacheDir, major) {
  const pattern = new RegExp(`^Expo-Go-(${major}\\.(\\d{1,3})\\.(\\d{1,3}))\\.apk$`);
  const found = [];
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    const match = entry.isFile() ? pattern.exec(entry.name) : null;
    if (match) found.push({ name: entry.name, version: match[1], minor: Number(match[2]), patch: Number(match[3]) });
  }
  return found.sort((a, b) => b.minor - a.minor || b.patch - a.patch);
}

export function newestCached(cacheDir, major) {
  return cachedVersions(cacheDir, major)[0]?.name ?? null;
}

function isCachedFile(file) {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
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

// .part files of runs that were killed: those older than an hour go, fresh ones (a run going on) stay.
function removeStaleParts(cacheDir) {
  for (const name of readdirSync(cacheDir)) {
    if (!name.startsWith('Expo-Go-') || !name.endsWith('.part')) continue;
    const file = path.join(cacheDir, name);
    try {
      const stat = lstatSync(file);
      if ((stat.isFile() || stat.isSymbolicLink()) && Date.now() - stat.mtimeMs > STALE_PART_MS) unlinkSync(file);
    } catch {
      // Gone already, or not ours to take.
    }
  }
}

async function downloadOnce({ url, cacheDir, name, fetchImpl, maxBytes, openFile, timeoutMs }) {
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
      if (total < ZIP_MAGIC.length) head.push(bytes.subarray(0, ZIP_MAGIC.length - total));
      total += bytes.length;
      if (total > maxBytes) throw new Error(`larger than ${maxBytes} bytes`);
      if (total >= ZIP_MAGIC.length && head.length > 0) {
        if (!Buffer.concat(head).equals(ZIP_MAGIC)) throw new Error('not an APK (no zip header)');
        head.length = 0;
      }
      await writeAll(handle, bytes);
    });
    if (total < ZIP_MAGIC.length) throw new Error('not an APK (no zip header)');
    if (expected !== null && total !== expected) throw new Error(`ended after ${total} bytes, expected ${expected}`);
    await handle.sync();
    const { size } = await handle.stat();
    if (size !== total) throw new Error(`the cache holds ${size} bytes of the ${total} received`);
    await handle.close();
    handle = undefined;
    await rename(partFile, path.join(cacheDir, name));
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

// Options past maxBytes are for tests: retryDelayMs (1 s, then 2 s), openFile (fs/promises open), budgetMs.
export async function ensureExpoGo({
  packageText,
  cacheDir,
  fetchImpl = fetch,
  maxBytes = 400 * 1024 * 1024,
  retryDelayMs = 1000,
  openFile = open,
  budgetMs = BUDGET_MS,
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
    const cached = cachedVersions(cacheDir, sdk)[0];
    if (!cached) {
      throw new Error(`cannot reach Expo for the versions list and no Expo Go for SDK ${sdk} is cached (${error.message})`, {
        cause: error,
      });
    }
    return useCached(cacheDir, cached, sdk, why);
  }
  const { version, url } = pickClient(versions, sdk);
  const file = apkName(version);
  const target = path.join(cacheDir, file);
  if (isCachedFile(target)) {
    touch(target);
    return { sdk, version, file, source: 'cache' };
  }
  removeStaleParts(cacheDir);
  try {
    await withRetries(
      (timeoutMs) => downloadOnce({ url, cacheDir, name: file, fetchImpl, maxBytes, openFile, timeoutMs }),
      { attempts: DOWNLOAD_ATTEMPTS, timeoutMs: DOWNLOAD_TIMEOUT_MS, retryDelayMs, deadline },
    );
  } catch (error) {
    const why = `cannot download ${file}: ${error.message}`;
    // Only when the network failed: a refused address or a bad file stops the run, loud.
    const cached = error instanceof NetworkError ? cachedVersions(cacheDir, sdk)[0] : undefined;
    if (!cached) throw new Error(why, { cause: error });
    return useCached(cacheDir, cached, sdk, why);
  }
  return { sdk, version, file, source: 'download' };
}
