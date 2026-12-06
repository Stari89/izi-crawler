import { parseEnvStatus, formatDeployedAt, liveState, parseBackupStatus, backupState, formatBytes, buildsFromResponse, appName } from './status-model.js';

const TIMEOUT_MS = 5000;
const REFRESH_MS = 30000;
const STATE_LABEL = { up: 'up', degraded: 'degraded', down: 'down', ok: '✓', unknown: 'checking', none: '' };

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readEnvStatus(env) {
  try {
    const res = await fetchWithTimeout(`status/${env}.json`);
    if (!res.ok) return null;
    return parseEnvStatus(await res.text());
  } catch {
    return null;
  }
}

async function readLiveState(env) {
  try {
    const res = await fetchWithTimeout(`/health/${env}`);
    return liveState(res);
  } catch {
    return liveState(null);
  }
}

function render(row, state, detail) {
  const stateEl = row.querySelector('.state');
  stateEl.dataset.state = state;
  stateEl.textContent = state === 'notdeployed' ? 'not deployed' : STATE_LABEL[state];
  row.querySelector('.detail').textContent = detail;
}

async function refreshEnv(row) {
  const env = row.dataset.env;
  const status = await readEnvStatus(env);
  if (!status) {
    render(row, 'notdeployed', '');
    return;
  }
  const detail = `${status.version}, deployed ${formatDeployedAt(status.deployedAt, new Date())}`;
  render(row, 'unknown', detail);
  render(row, await readLiveState(env), detail);
}

async function readBackupStatus() {
  try {
    const res = await fetchWithTimeout('status/backup.json');
    if (!res.ok) return null;
    return parseBackupStatus(await res.text());
  } catch {
    return null;
  }
}

async function refreshBackup(row) {
  const status = await readBackupStatus();
  const now = new Date();
  const state = backupState(status, now);
  if (state === 'none') {
    const stateEl = row.querySelector('.state');
    stateEl.dataset.state = 'none';
    stateEl.textContent = '—';
    row.querySelector('.detail').textContent = '';
    return;
  }
  let detail = formatDeployedAt(status.at, now);
  if (state === 'ok' && status.totalBytes !== null) detail += ` (${formatBytes(status.totalBytes)})`;
  render(row, { ok: 'ok', failed: 'down', stale: 'degraded' }[state], detail);
  if (state === 'failed' || state === 'stale') row.querySelector('.state').textContent = state;
}

async function readBuilds() {
  try {
    const res = await fetchWithTimeout('status/builds.json');
    return buildsFromResponse(res, res.status === 404 ? '' : await res.text());
  } catch {
    return null;
  }
}

function buildItem(build, now) {
  const item = document.createElement('li');
  item.className = 'build';
  const name = document.createElement('span');
  name.className = 'build-name';
  name.textContent = appName(build.profile);
  const meta = document.createElement('span');
  meta.className = 'build-meta';
  const number = build.build === null ? '' : ` (build ${build.build})`;
  meta.textContent = `v${build.version}${number}, ${formatDeployedAt(build.builtAt, now)}, ${formatBytes(build.size)}`;
  const link = document.createElement('a');
  link.href = encodeURI(build.file);
  link.textContent = 'download';
  link.setAttribute('download', '');
  item.append(name, meta, link);
  return item;
}

async function refreshBuilds(row) {
  const builds = await readBuilds();
  const list = row.querySelector('.builds');
  const stateEl = row.querySelector('.state');
  if (builds === null) {
    // Failed poll: keep a good list; on first load show a dash, like the backup row
    if (list.children.length === 0) stateEl.textContent = '\u2014';
    return;
  }
  const now = new Date();
  stateEl.dataset.state = 'none';
  stateEl.textContent = builds.length === 0 ? 'none yet' : '';
  // replaceChildren, not append: each refresh swaps the whole list
  list.replaceChildren(...builds.map((b) => buildItem(b, now)));
}

function refresh() {
  for (const row of document.querySelectorAll('.row[data-builds]')) {
    refreshBuilds(row);
  }
  for (const row of document.querySelectorAll('.row[data-backup]')) {
    refreshBackup(row);
  }
  for (const row of document.querySelectorAll('.row[data-env]')) {
    refreshEnv(row);
  }
}

refresh();
setInterval(refresh, REFRESH_MS);
