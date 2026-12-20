// Pure helpers for the status page. No DOM and no Node-only APIs, so the browser and node:test share them.

export function parseEnvStatus(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  if (typeof data.version !== 'string' || data.version === '') return null;
  if (typeof data.deployedAt !== 'string') return null;
  const deployedAt = new Date(data.deployedAt);
  if (Number.isNaN(deployedAt.getTime())) return null;
  // No webVersion means the environment has no web yet (deployed before the web existed).
  const webVersion = typeof data.webVersion === 'string' && data.webVersion !== '' ? data.webVersion : null;
  return { version: data.version, webVersion, deployedAt };
}

// The live web's /version.json: {"version": "..."}.
export function parseWebVersion(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  return typeof data.version === 'string' && data.version !== '' ? data.version : null;
}

// One deploy brings up the API and the web at one tag, so a different live web version is a mismatch.
export function webState(apiVersion, liveWebVersion) {
  if (liveWebVersion === null) return 'down';
  return liveWebVersion === apiVersion ? 'up' : 'mismatch';
}

const WEB_URLS = { staging: 'https://staging.izi-crawler.dko.si', beta: 'https://beta.izi-crawler.dko.si' };

export function webUrl(env) {
  return Object.hasOwn(WEB_URLS, env) ? WEB_URLS[env] : undefined;
}

export function formatDeployedAt(date, now) {
  const showYear = date.getFullYear() !== now.getFullYear();
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: showYear ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  const day = `${get('day')} ${get('month')}${showYear ? ` ${get('year')}` : ''}`;
  return `${day} ${get('hour')}:${get('minute')}`;
}

export function liveState(response) {
  if (!response) return 'down';
  if (response.ok) return 'up';
  if (response.status === 503) return 'degraded';
  return 'down';
}

const STALE_MS = 36 * 60 * 60 * 1000;

export function parseBackupStatus(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  if (typeof data.at !== 'string') return null;
  const at = new Date(data.at);
  if (Number.isNaN(at.getTime())) return null;
  if (data.result !== 'ok' && data.result !== 'failed') return null;
  let totalBytes = null;
  if (data.result === 'ok' && Number.isFinite(data.databaseBytes) && Number.isFinite(data.photosBytes)) {
    totalBytes = data.databaseBytes + data.photosBytes;
  }
  return { at, result: data.result, totalBytes };
}

export function backupState(status, now) {
  if (!status) return 'none';
  if (status.result === 'failed') return 'failed';
  return now.getTime() - status.at.getTime() > STALE_MS ? 'stale' : 'ok';
}

export function formatBytes(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = n;
  let i = 0;
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000;
    i += 1;
  }
  if (i === 0) return `${value} B`;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

const APP_NAMES = { staging: 'Izi Crawler Staging', beta: 'Izi Crawler Beta' };

export function appName(profile) {
  return APP_NAMES[profile];
}

const APK_FILE = /^apk\/(staging|beta)\/[^/]+\.apk$/;

// The file becomes a link href, so anything but a relative apk path of the entry's own profile is dropped.
export function parseBuilds(text) {
  if (typeof text !== 'string' || text.trim() === '') return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const builds = [];
  for (const entry of data) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (!Object.hasOwn(APP_NAMES, entry.profile)) continue;
    if (typeof entry.version !== 'string' || entry.version === '') continue;
    if (typeof entry.file !== 'string') continue;
    const match = APK_FILE.exec(entry.file);
    if (!match || match[1] !== entry.profile) continue;
    if (typeof entry.builtAt !== 'string') continue;
    const builtAt = new Date(entry.builtAt);
    if (Number.isNaN(builtAt.getTime())) continue;
    if (!Number.isFinite(entry.size) || entry.size < 0) continue;
    // The build number (Android version code) tells two builds of one commit apart; older entries may lack it.
    const build = Number.isInteger(entry.versionCode) && entry.versionCode > 0 ? entry.versionCode : null;
    builds.push({ profile: entry.profile, version: entry.version, build, builtAt, file: entry.file, size: entry.size });
  }
  return builds;
}

// null means "could not tell" (network error, timeout, 5xx): the page keeps what it shows. 404 means no list yet.
export function buildsFromResponse(response, text) {
  if (!response) return null;
  if (response.status === 404) return [];
  if (!response.ok) return null;
  return parseBuilds(text);
}
