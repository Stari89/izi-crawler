// Writes plan.json: node build-plan.mjs --screens <file> --devices <file> --out <file> --ref <ref> --sha <sha>
//   --run-id <id> --run-url <url> --platforms web [--only <text>] [--skip-phone-landscape]
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { validateDevices, expandPasses } from './lib/devices.mjs';
import { slugify } from './lib/slug.mjs';

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    screens: { type: 'string' },
    devices: { type: 'string' },
    out: { type: 'string' },
    ref: { type: 'string' },
    sha: { type: 'string' },
    'run-id': { type: 'string' },
    'run-url': { type: 'string' },
    platforms: { type: 'string', default: 'web' },
    only: { type: 'string' },
    'skip-phone-landscape': { type: 'boolean', default: false },
  },
});
for (const name of ['screens', 'devices', 'out', 'ref', 'sha', 'run-id', 'run-url']) {
  if (!values[name]) fail(`missing --${name}`);
}

function readJson(file, what) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return fail(`cannot read ${what} (${file}): ${error.message}`);
  }
}

const devices = readJson(values.devices, 'the devices');
const deviceErrors = validateDevices(devices);
if (deviceErrors.length > 0) {
  for (const message of deviceErrors) console.error(`error: ${message}`);
  process.exit(1);
}

const rawScreens = readJson(values.screens, 'the screens');
if (!Array.isArray(rawScreens) || rawScreens.length === 0) fail('the screens file is not a non-empty array');
// The dev list is the branch's: check its shape here, so a bad entry stops the run with one plain line.
rawScreens.forEach((screen, index) => {
  const value = (field) => (typeof screen === 'object' && screen !== null ? screen[field] : undefined);
  for (const field of ['title', 'group', 'route']) {
    const ok = typeof value(field) === 'string' && (field !== 'route' || value(field).startsWith('/'));
    if (!ok) fail(`screen ${index} in the dev list has no ${field}`);
  }
});

const platforms = values.platforms.split(',').map((p) => p.trim()).filter(Boolean);
const skipPhoneLandscape = values['skip-phone-landscape'];

const all = rawScreens.map((screen, index) => ({
  index,
  title: screen.title,
  group: screen.group,
  route: screen.route,
  ...(screen.variant ? { variant: screen.variant } : {}),
  slug: `${String(index).padStart(2, '0')}-${slugify(screen.title)}`,
}));

let screens = all;
if (values.only) {
  const needle = values.only.toLowerCase();
  screens = all.filter((s) => s.title.toLowerCase().includes(needle) || s.route.toLowerCase().includes(needle));
  if (screens.length === 0) fail(`no screen matches '${values.only}'`);
}

const plan = {
  meta: {
    ref: values.ref,
    sha: values.sha,
    runId: values['run-id'],
    runUrl: values['run-url'],
    startedAt: new Date().toISOString(),
    only: values.only ?? null,
    skipPhoneLandscape,
    platforms,
  },
  screens,
  passes: expandPasses(devices, { platforms, skipPhoneLandscape }),
};
writeFileSync(values.out, `${JSON.stringify(plan, null, 2)}\n`);
