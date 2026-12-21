// Builds the screenshots page of one run.
// Usage: node build-page.mjs --plan <plan.json> --in <dir> --out <dir> [--reason <platform>=<text>]...
// --reason says why a planned lane has no results (1 to 80 characters); it is ignored for a lane that has a
// results file or is not in the plan. <in> holds the lane folders and their results-<platform>.json. Writes
// into <out>: the page files, run.json, every PNG under shots/ and a WebP preview of each (at most 640 wide)
// under previews/. A planned shot that a lane's results file does not mention is missing, "not reached: the
// lane stopped first". Exits 1, writing nothing, when there is no screenshot at all.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PREVIEW_MAX_WIDTH } from './page/page-model.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE_FILES = ['index.html', 'page.js', 'page-model.js', 'style.css'];
const CONCURRENCY = 4;
const NOT_REACHED = 'not reached: the lane stopped first';
// Lane-relative PNG paths: plain segments only, so nothing can point outside <in> or <out>.
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*\.png$/;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    plan: { type: 'string' },
    in: { type: 'string' },
    out: { type: 'string' },
    reason: { type: 'string', multiple: true },
  },
});
for (const name of ['plan', 'in', 'out']) {
  if (!values[name]) fail(`missing --${name}`);
}
// Why a planned lane has no results: platform -> text. The text is data; the page escapes it.
const reasons = new Map();
for (const value of values.reason ?? []) {
  const split = value.indexOf('=');
  const platform = value.slice(0, split);
  const text = value.slice(split + 1);
  if (split < 0 || !/^[a-z]+$/.test(platform) || text === '' || text.length > 80) fail(`bad --reason '${value}'`);
  reasons.set(platform, text);
}
const inDir = path.resolve(values.in);
const outDir = path.resolve(values.out);

let plan;
try {
  plan = JSON.parse(readFileSync(values.plan, 'utf8'));
} catch (error) {
  fail(`cannot read the plan (${values.plan}): ${error.message}`);
}
if (!plan?.meta || !Array.isArray(plan.screens) || !Array.isArray(plan.passes)) fail('the plan is not a plan');
if (existsSync(outDir) && readdirSync(outDir).length > 0) fail(`${outDir} is not empty`);

const passById = new Map(plan.passes.map((pass) => [pass.id, pass]));
const screenIndexes = new Set(plan.screens.map((screen) => screen.index));
const platforms = {};
const shots = {};
// Recorded screenshots still to check and copy: { passId, screenIndex, file }.
const found = [];

function readResults(platform) {
  const file = path.join(inDir, `results-${platform}.json`);
  if (!existsSync(file)) return { results: null, reason: undefined };
  try {
    const results = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(results?.shots)) throw new Error('no shots list');
    return { results };
  } catch (error) {
    // The reason shows in every cell of the platform, so it stays short; the detail goes to the log.
    console.error(`warning: ${platform}: ${file}: ${error.message}`);
    return { results: null, reason: 'results unreadable' };
  }
}

function record(passId, screenIndex, cell) {
  shots[passId] ??= {};
  shots[passId][screenIndex] = cell;
}

for (const platform of plan.meta.platforms ?? []) {
  const { results, reason = reasons.get(platform) } = readResults(platform);
  if (!results) {
    platforms[platform] = reason ? { state: 'not-shot', reason } : { state: 'not-shot' };
    if (!reason) console.error(`warning: ${platform}: no results file`);
    continue;
  }
  platforms[platform] = { state: 'failed' };
  for (const entry of results.shots) {
    const pass = passById.get(entry?.passId);
    if (!pass || pass.platform !== platform || !screenIndexes.has(entry.screenIndex)) {
      console.error(`warning: ${platform}: skipped a result for an unknown pass or screen: ${JSON.stringify(entry)}`);
      continue;
    }
    if (typeof entry.file === 'string') {
      if (!SAFE_FILE.test(entry.file)) {
        record(pass.id, entry.screenIndex, { missing: 'bad file name in the results' });
      } else if (!existsSync(path.join(inDir, entry.file)) || !statSync(path.join(inDir, entry.file)).isFile()) {
        record(pass.id, entry.screenIndex, { missing: 'the screenshot file is absent' });
      } else {
        found.push({ passId: pass.id, screenIndex: entry.screenIndex, file: entry.file });
      }
    } else {
      const missing = typeof entry.missing === 'string' && entry.missing !== '' ? entry.missing : 'no reason given';
      record(pass.id, entry.screenIndex, { missing });
    }
  }
  // A lane that was stopped wrote only what it reached: the rest of its planned shots get a reason, so the
  // page and the run's summary list them too. A recorded screenshot is in `found` until it is checked.
  const recorded = new Set(found.map((shot) => `${shot.passId}/${shot.screenIndex}`));
  for (const pass of plan.passes.filter((p) => p.platform === platform)) {
    for (const screen of plan.screens) {
      if (shots[pass.id]?.[screen.index] === undefined && !recorded.has(`${pass.id}/${screen.index}`)) {
        record(pass.id, screen.index, { missing: NOT_REACHED });
      }
    }
  }
}

// Read every screenshot's size before writing anything.
await pool(found, async (shot) => {
  try {
    const { width, height, format } = await sharp(path.join(inDir, shot.file)).metadata();
    if (format !== 'png' || !width || !height) throw new Error('not a PNG');
    Object.assign(shot, { width, height });
  } catch {
    shot.unreadable = true;
  }
});
const good = found.filter((shot) => !shot.unreadable);
for (const shot of found.filter((s) => s.unreadable)) {
  record(shot.passId, shot.screenIndex, { missing: 'the screenshot file is unreadable' });
}
if (good.length === 0) fail('no screenshot exists at all');

const createdOut = !existsSync(outDir);
try {
  for (const shot of good) {
    const preview = shot.file.replace(/\.png$/, '.webp');
    record(shot.passId, shot.screenIndex, {
      file: `shots/${shot.file}`,
      preview: `previews/${preview}`,
      width: shot.width,
      height: shot.height,
    });
    platforms[passById.get(shot.passId).platform] = { state: 'shot' };
  }
  for (const [platform, entry] of Object.entries(platforms)) {
    if (entry.state === 'failed') console.error(`warning: ${platform}: the lane took no screenshot`);
  }

  await mkdir(outDir, { recursive: true });
  for (const name of PAGE_FILES) await copyFile(path.join(here, 'page', name), path.join(outDir, name));
  await pool(good, async (shot) => {
    const source = path.join(inDir, shot.file);
    const full = path.join(outDir, 'shots', shot.file);
    const preview = path.join(outDir, 'previews', shot.file.replace(/\.png$/, '.webp'));
    await mkdir(path.dirname(full), { recursive: true });
    await mkdir(path.dirname(preview), { recursive: true });
    await copyFile(source, full);
    await sharp(source).resize({ width: PREVIEW_MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toFile(preview);
  });
  const run = { ...plan, platforms, shots };
  await writeFile(path.join(outDir, 'run.json'), `${JSON.stringify(run)}\n`);
} catch (error) {
  // Leave nothing half-written behind.
  if (createdOut) await rm(outDir, { recursive: true, force: true });
  else for (const name of readdirSync(outDir)) await rm(path.join(outDir, name), { recursive: true, force: true });
  fail(`could not write the page: ${error.message}`);
}

async function pool(items, work) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}
