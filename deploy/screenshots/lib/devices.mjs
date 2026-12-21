const PLATFORMS = ['android', 'ios', 'web'];
const KINDS = ['phone', 'foldable', 'tablet', 'window'];
const ORIENTATIONS = ['portrait', 'landscape'];

const COMMON_KEYS = ['id', 'name', 'platform', 'kind', 'note', 'textSize', 'navigation'];
const KEYS = {
  web: [...COMMON_KEYS, 'width', 'height', 'scale', 'touch', 'engine'],
  android: [...COMMON_KEYS, 'width', 'height', 'density', 'orientations'],
  ios: [...COMMON_KEYS, 'deviceType', 'display', 'hinge', 'scale', 'orientations'],
};

// It becomes a command argument on the Mac.
export const DEVICE_TYPE = /^com\.apple\.CoreSimulator\.SimDeviceType\.[A-Za-z0-9-]+$/;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v) => typeof v === 'string' && v.length > 0;
const isPositiveInt = (v) => Number.isInteger(v) && v > 0;
const isIntBetween = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isScale = (v) => typeof v === 'number' && v >= 1 && v <= 4;

// Every pass id a device could get (see expandPasses): a phone's landscape id is reserved even when the
// entry lists portrait only, so whether two devices clash never depends on their orientations.
const passIds = (entry) =>
  entry.platform === 'web' ? [entry.id] : ORIENTATIONS.map((orientation) => `${entry.id}-${orientation}`);

export function validateDevices(data) {
  if (!Array.isArray(data) || data.length === 0) return ['The device list must be a non-empty array.'];
  const errors = [];
  const seen = new Set();
  const passOwners = new Map();

  data.forEach((entry, position) => {
    if (!isObject(entry)) {
      errors.push(`Entry ${position} is not an object.`);
      return;
    }
    const who = typeof entry.id === 'string' && entry.id ? `"${entry.id}"` : `entry ${position}`;
    const err = (message) => errors.push(`${who}: ${message}`);

    if (typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(entry.id)) {
      err('id must match ^[a-z0-9][a-z0-9-]*$');
    } else if (seen.has(entry.id)) {
      err('duplicate id');
    } else {
      seen.add(entry.id);
      if (PLATFORMS.includes(entry.platform)) {
        for (const passId of passIds(entry)) {
          const owner = passOwners.get(passId);
          if (owner !== undefined) err(`pass id "${passId}" is also a pass of "${owner}"`);
          else passOwners.set(passId, entry.id);
        }
      }
    }
    if (!isString(entry.name)) err('name must be a non-empty string');

    const platformOk = PLATFORMS.includes(entry.platform);
    if (!platformOk) err(`platform must be one of ${PLATFORMS.join(', ')}`);
    if (!KINDS.includes(entry.kind)) {
      err(`kind must be one of ${KINDS.join(', ')}`);
    } else if (platformOk && (entry.kind === 'window') !== (entry.platform === 'web')) {
      err('kind window is for web only, and web is always kind window');
    }

    if (entry.textSize !== undefined && !isString(entry.textSize)) err('textSize must be a non-empty string');
    if (entry.navigation !== undefined && !['gesture', 'buttons'].includes(entry.navigation)) {
      err('navigation must be gesture or buttons');
    }

    if (!platformOk) return;
    const allowed = KEYS[entry.platform];
    for (const key of Object.keys(entry)) {
      if (!allowed.includes(key)) err(`unknown key "${key}"${key === 'orientations' && entry.platform === 'web' ? ' (web has no orientations)' : ''}`);
    }

    if (entry.platform === 'web') {
      if (!isIntBetween(entry.width, 200, 8000)) err('width must be an integer from 200 to 8000');
      if (!isIntBetween(entry.height, 200, 8000)) err('height must be an integer from 200 to 8000');
      if (!isScale(entry.scale)) err('scale must be from 1 to 4');
      if (typeof entry.touch !== 'boolean') err('touch must be a boolean');
      if (entry.engine !== undefined && entry.engine !== 'chromium') err('engine must be chromium');
      return;
    }

    if (entry.platform === 'android') {
      if (!isPositiveInt(entry.width)) err('width must be a positive integer');
      if (!isPositiveInt(entry.height)) err('height must be a positive integer');
      if (!isPositiveInt(entry.density)) err('density must be a positive integer');
    } else {
      if (!isString(entry.deviceType) || !DEVICE_TYPE.test(entry.deviceType)) err('deviceType must be a CoreSimulator device type id');
      if (entry.display !== undefined && !isPositiveInt(entry.display)) err('display must be a positive integer');
      if (entry.hinge !== undefined && !['closed', 'open'].includes(entry.hinge)) err('hinge must be closed or open');
      // Device pixels per CSS pixel, which the page needs to draw the shots at their real size.
      if (!isScale(entry.scale)) err('scale must be from 1 to 4');
    }
    const o = entry.orientations;
    if (
      !Array.isArray(o) ||
      o.length === 0 ||
      !o.every((x) => ORIENTATIONS.includes(x)) ||
      new Set(o).size !== o.length
    ) {
      err('orientations must be a non-empty list of portrait and landscape, without duplicates');
    }
  });

  return errors;
}

export function expandPasses(devices, { platforms, skipPhoneLandscape }) {
  const passes = [];
  for (const device of devices) {
    if (!platforms.includes(device.platform)) continue;
    const { id, orientations, ...withNote } = device;
    const fields = { ...withNote };
    delete fields.note;
    if (device.platform === 'web') {
      passes.push({ id, deviceId: id, ...fields, orientation: null });
      continue;
    }
    for (const orientation of ORIENTATIONS) {
      if (!orientations.includes(orientation)) continue;
      if (orientation === 'landscape' && skipPhoneLandscape && device.kind === 'phone') continue;
      passes.push({ id: `${id}-${orientation}`, deviceId: id, ...fields, orientation });
    }
  }
  return passes;
}
