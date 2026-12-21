// Pure helpers for the screenshots page. No DOM and no Node-only APIs, so the browser and node:test share them.
// `run` is run.json: plan.json plus `platforms` (state per platform) and `shots` (per pass, per screen index).

const KIND_ORDER = ['phone', 'foldable', 'tablet', 'window'];
const ORIENTATION_ORDER = ['portrait', 'landscape'];
// The filter's dimensions, in the order of the query.
export const KEYS = ['platforms', 'kinds', 'orientations', 'devices', 'groups'];

// Per preview size: the row's widest pass is drawn `widest` CSS pixels wide, and no cell narrower than `floor`.
export const SIZES = {
  small: { widest: 200, floor: 56 },
  medium: { widest: 320, floor: 90 },
  large: { widest: 560, floor: 160 },
};
export const DEFAULT_SIZE = 'medium';
// Previews are at most this wide (build-page.mjs makes them, never upscaled): twice a medium row's widest
// cell, so they stay sharp on 2x screens. A cell drawn wider than a preview covers gets the full PNG.
export const PREVIEW_MAX_WIDTH = 640;

const unique = (values) => [...new Set(values)];

// Every value of each dimension the run contains, in a stable order.
export function choices(run) {
  const passes = run.passes;
  const kinds = new Set(passes.map((p) => p.kind));
  const orientations = new Set(passes.map((p) => p.orientation).filter(Boolean));
  return {
    platforms: unique(passes.map((p) => p.platform)),
    kinds: KIND_ORDER.filter((k) => kinds.has(k)).concat([...kinds].filter((k) => !KIND_ORDER.includes(k))),
    orientations: ORIENTATION_ORDER.filter((o) => orientations.has(o)),
    devices: unique(passes.map((p) => p.deviceId)),
    groups: unique(run.screens.map((s) => s.group)),
  };
}

export function defaultFilter(run) {
  return { ...choices(run), size: DEFAULT_SIZE, search: '' };
}

function decode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

// A key that is absent means everything; an empty value means nothing; unknown values are dropped.
export function parseFilter(query, run) {
  const all = choices(run);
  const filter = defaultFilter(run);
  const text = String(query ?? '').replace(/^\?/, '');
  for (const pair of text.split('&')) {
    if (pair === '') continue;
    const at = pair.indexOf('=');
    const key = at === -1 ? pair : pair.slice(0, at);
    const value = at === -1 ? '' : pair.slice(at + 1);
    if (key === 'search') {
      filter.search = decode(value) ?? '';
    } else if (key === 'size') {
      const size = decode(value);
      if (Object.hasOwn(SIZES, size)) filter.size = size;
    } else if (KEYS.includes(key)) {
      const wanted = new Set(value === '' ? [] : value.split(',').map(decode));
      filter[key] = all[key].filter((v) => wanted.has(v));
    }
  }
  return filter;
}

// The default filter serializes to ''; a dimension with everything selected is left out.
export function serializeFilter(filter, run) {
  const all = choices(run);
  const parts = [];
  for (const key of KEYS) {
    const selected = new Set(filter[key]);
    const kept = all[key].filter((v) => selected.has(v));
    if (kept.length === all[key].length) continue;
    parts.push(`${key}=${kept.map(encodeURIComponent).join(',')}`);
  }
  if (filter.size !== DEFAULT_SIZE && Object.hasOwn(SIZES, filter.size)) parts.push(`size=${filter.size}`);
  const search = (filter.search ?? '').trim();
  if (search !== '') parts.push(`search=${encodeURIComponent(search)}`);
  return parts.join('&');
}

export function visiblePasses(run, filter) {
  const platforms = new Set(filter.platforms);
  const kinds = new Set(filter.kinds);
  const orientations = new Set(filter.orientations);
  const devices = new Set(filter.devices);
  return run.passes.filter(
    (p) =>
      platforms.has(p.platform) &&
      kinds.has(p.kind) &&
      devices.has(p.deviceId) &&
      (p.orientation === null || p.orientation === undefined || orientations.has(p.orientation)),
  );
}

export function visibleScreens(run, filter) {
  const groups = new Set(filter.groups);
  const needle = (filter.search ?? '').trim().toLowerCase();
  return run.screens.filter(
    (s) =>
      groups.has(s.group) &&
      (needle === '' || s.title.toLowerCase().includes(needle) || s.route.toLowerCase().includes(needle)),
  );
}

export function cellFor(run, pass, screen) {
  const recorded = run.shots?.[pass.id]?.[screen.index];
  if (recorded && typeof recorded.file === 'string') {
    const { file, preview, width, height } = recorded;
    return { file, preview, width, height };
  }
  if (recorded && typeof recorded.missing === 'string') return { missing: recorded.missing };
  return { missing: run.platforms?.[pass.platform]?.reason ?? 'not shot' };
}

// An image's URL with the run's start time as `?v=`: file names repeat from run to run, so without it a
// browser could show the pictures of an earlier run.
export function versionedUrl(run, file) {
  const startedAt = run?.meta?.startedAt;
  if (typeof startedAt !== 'string' || startedAt === '') return file;
  return `${file}?v=${encodeURIComponent(startedAt)}`;
}

// The width of a shot's preview, for its srcset.
export function previewWidth(shot) {
  return Math.min(shot.width, PREVIEW_MAX_WIDTH);
}

export function passLabel(pass) {
  return pass.orientation ? `${pass.name} ${pass.orientation}` : pass.name;
}

// Device pixels per CSS pixel: the pass's scale, else its density (Android: 160 dpi = 1), else by kind:
// 3 for phones and foldables, 2 for tablets, 1 for anything else. The kind fallback exists only because iOS
// devices carry neither yet; the device list should carry `scale` for iOS (a later plan adds it).
export function cssScale(pass) {
  if (typeof pass.scale === 'number' && pass.scale > 0) return pass.scale;
  if (typeof pass.density === 'number' && pass.density > 0) return pass.density / 160;
  if (pass.kind === 'phone' || pass.kind === 'foldable') return 3;
  if (pass.kind === 'tablet') return 2;
  return 1;
}

// When nothing tells the size (an iOS pass with no shot yet): a typical device of the kind, in CSS pixels.
const TYPICAL = { phone: [390, 844], foldable: [720, 840], tablet: [820, 1180], window: [1366, 768] };

// The pass's shape in CSS pixels: from its first shot when there is one, else from the plan.
export function passShape(run, pass) {
  const shots = Object.values(run.shots?.[pass.id] ?? {});
  const shot = shots.find((s) => s && s.width > 0 && s.height > 0);
  const scale = cssScale(pass);
  if (shot) return { width: round(shot.width / scale), height: round(shot.height / scale) };
  let width;
  let height;
  if (pass.width > 0 && pass.height > 0) {
    // Web sizes are the window in CSS pixels; Android sizes are device pixels.
    const divide = pass.platform === 'web' ? 1 : scale;
    width = round(pass.width / divide);
    height = round(pass.height / divide);
  } else {
    [width, height] = TYPICAL[pass.kind] ?? TYPICAL.phone;
  }
  if ((pass.orientation === 'landscape' && width < height) || (pass.orientation === 'portrait' && width > height)) {
    [width, height] = [height, width];
  }
  return { width, height };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

// Drawn sizes for the passes of one row, at one common scale: the widest is the size's `widest`,
// no cell narrower than its `floor`. Returns Map passId -> { width, height } in whole CSS pixels.
export function rowSizes(run, passes, size = DEFAULT_SIZE) {
  const { widest: target, floor } = SIZES[size] ?? SIZES[DEFAULT_SIZE];
  const shapes = passes.map((pass) => [pass.id, passShape(run, pass)]);
  const widest = Math.max(...shapes.map(([, shape]) => shape.width));
  const k = target / widest;
  const sizes = new Map();
  for (const [id, shape] of shapes) {
    const width = Math.max(floor, Math.round(shape.width * k));
    sizes.set(id, { width, height: Math.round((width * shape.height) / shape.width) });
  }
  return sizes;
}
