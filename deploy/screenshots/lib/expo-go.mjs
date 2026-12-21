// Expo Go for a branch's Expo SDK: the SDK from the branch's package file, the client from Expo's versions
// list, a checked download into the cache. Runs in the fetch container, the only writer of the cache, so
// everything that comes from the branch or the network is data to check, never code or a path to follow.
import { Buffer } from 'node:buffer';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, utimesSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

export const VERSIONS_URL = 'https://api.expo.dev/v2/versions/latest';
// Where GitHub sends a release asset download: the one host a real fetch went to (21 Dec 2026). If GitHub
// moves its assets, the run stops with "redirect to <host> is not allowed"; add the host only if it is
// under githubusercontent.com.
export const REDIRECT_HOSTS = ['release-assets.githubusercontent.com'];

const VERSIONS_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const MAX_REDIRECTS = 5;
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
  const match = typeof expo === 'string' ? /^[~^]?(\d{2})\./.exec(expo) : null;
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

async function getVersions(fetchImpl) {
  const response = await fetchImpl(VERSIONS_URL, { signal: AbortSignal.timeout(VERSIONS_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function describeHost(url) {
  return parseUrl(url)?.host || 'an unreadable address';
}

async function openDownload(url, fetchImpl, signal) {
  let current = url;
  for (let redirects = 0; ; redirects++) {
    const response = await fetchImpl(current, { redirect: 'manual', signal });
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

async function download(url, cacheDir, name, fetchImpl, maxBytes) {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const partFile = path.join(cacheDir, `${name}.part`);
  // A run killed mid-download leaves its .part behind; start afresh (wx: never write through a link).
  await rm(partFile, { force: true });
  let handle;
  try {
    const response = await openDownload(url, fetchImpl, signal);
    const header = response.headers.get('content-length');
    const expected = header !== null && /^\d+$/.test(header) ? Number(header) : null;
    if (expected !== null && expected > maxBytes) throw new Error(`larger than ${maxBytes} bytes`);
    handle = await open(partFile, 'wx');
    let total = 0;
    const head = [];
    if (response.body) {
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        if (total < ZIP_MAGIC.length) head.push(bytes.subarray(0, ZIP_MAGIC.length - total));
        total += bytes.length;
        if (total > maxBytes) throw new Error(`larger than ${maxBytes} bytes`);
        if (total >= ZIP_MAGIC.length && head.length > 0) {
          if (!Buffer.concat(head).equals(ZIP_MAGIC)) throw new Error('not an APK (no zip header)');
          head.length = 0;
        }
        await handle.write(bytes);
      }
    }
    if (total < ZIP_MAGIC.length) throw new Error('not an APK (no zip header)');
    if (expected !== null && total !== expected) throw new Error(`ended after ${total} bytes, expected ${expected}`);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(partFile, path.join(cacheDir, name));
  } catch (error) {
    await handle?.close().catch(() => {});
    await rm(partFile, { force: true });
    const cause = error.cause?.message ? ` (${error.cause.message})` : '';
    throw new Error(`cannot download ${name}: ${error.message}${cause}`, { cause: error });
  }
}

export async function ensureExpoGo({ packageText, cacheDir, fetchImpl = fetch, maxBytes = 400 * 1024 * 1024 }) {
  const sdk = sdkMajor(packageText);
  let versions;
  try {
    versions = await getVersions(fetchImpl);
  } catch (error) {
    const cached = cachedVersions(cacheDir, sdk)[0];
    if (!cached) {
      const why = [error.message, error.cause?.message].filter(Boolean).join(': ');
      throw new Error(`cannot reach Expo for the versions list and no Expo Go for SDK ${sdk} is cached (${why})`, {
        cause: error,
      });
    }
    touch(path.join(cacheDir, cached.name));
    return { sdk, version: cached.version, file: cached.name, source: 'cache-offline' };
  }
  const { version, url } = pickClient(versions, sdk);
  const file = apkName(version);
  const target = path.join(cacheDir, file);
  if (isCachedFile(target)) {
    touch(target);
    return { sdk, version, file, source: 'cache' };
  }
  await download(url, cacheDir, file, fetchImpl, maxBytes);
  return { sdk, version, file, source: 'download' };
}
