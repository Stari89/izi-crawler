// Makes sure the Expo Go cache holds the client for the branch's Expo SDK, and names it in the out file:
//   node fetch-expo-go.mjs --package <apps/mobile/package.json> --cache <dir> --out <file> [--platform android|ios]
// (android when not given; the client is an .apk, iOS's an unpacked .app folder) writes <file> as
// { "sdk", "version", "file" } and prints `expo go: <file> (<source>)`. On a failure:
// `error: <reason>` on stderr, exit 1, no <file>. When Expo or the download cannot be reached and an older
// client of the SDK is cached, that one is used: source `cache-offline`, and a `warning:` line on stderr.
// main's tool; for Android it is run by run-in-container.sh's fetch mode, the only container that may write
// the cache. The package file is the branch's: it is read as text (a plain file, no link, size capped) and only
// the SDK number is taken from it. Nothing else is written but the cache's files and <file>.
import { lstatSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ensureExpoGo, readPackageText } from './lib/expo-go.mjs';

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      package: { type: 'string' },
      cache: { type: 'string' },
      out: { type: 'string' },
      platform: { type: 'string', default: 'android' },
    },
    strict: true,
    allowPositionals: false,
  }));
} catch (error) {
  fail(error.message);
}
for (const name of ['package', 'cache', 'out']) {
  if (!values[name]) fail(`missing --${name}`);
}
const { platform } = values;
if (platform !== 'android' && platform !== 'ios') fail('--platform must be android or ios');
// What an earlier run left goes first: on a failure there is no out file at all.
try {
  rmSync(values.out, { force: true });
} catch (error) {
  fail(`cannot remove the old out file: ${error.message}`);
}

let cacheStat;
try {
  cacheStat = lstatSync(values.cache);
} catch {
  fail(`the cache folder does not exist: ${values.cache}`);
}
if (!cacheStat.isDirectory()) fail(`the cache is not a folder (or is a link): ${values.cache}`);

try {
  const packageText = readPackageText(values.package);
  const { sdk, version, file, source, warning } = await ensureExpoGo({
    packageText, cacheDir: values.cache, platform,
  });
  if (warning) console.error(`warning: ${warning}`);
  // Written beside the out file, then renamed: a killed run never leaves half a file under its name.
  const temp = `${values.out}.${process.pid}.tmp`;
  let created = false;
  try {
    writeFileSync(temp, `${JSON.stringify({ sdk, version, file }, null, 2)}\n`, { flag: 'wx' });
    created = true;
    renameSync(temp, values.out);
  } catch (error) {
    if (created) rmSync(temp, { force: true });
    throw error;
  }
  console.log(`expo go: ${file} (${source})`);
} catch (error) {
  fail(error.message);
}
