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
  return { version: data.version, deployedAt };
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
