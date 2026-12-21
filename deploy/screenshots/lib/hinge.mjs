// The folding simulator's hinge. simctl cannot move it; a UI test can (deploy/mac/hinge/), so it is built
// once per version of its sources and then run with the wanted angle.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { run } from './proc.mjs';

const BUILD_TIMEOUT_MS = 300000;
// 42 s the first time on a simulator, 16 s after (measured).
const RUN_TIMEOUT_MS = 90000;
const SOURCES = [
  'Hinge.xcodeproj/project.pbxproj',
  'Hinge.xcodeproj/xcshareddata/xcschemes/Hinge.xcscheme',
  'HingeUITests/HingeUITests.swift',
];
// Radians: 0 is closed, pi fully open.
const ANGLES = { closed: '0', open: '3.14159' };

const lines = (text) => String(text).split('\n').map((line) => line.trim()).filter(Boolean);

const project = (projectDir) => ['-project', path.join(projectDir, 'Hinge.xcodeproj'), '-scheme', 'Hinge'];

// The test's .xctestrun in a derived data folder, or null.
function testRun(derivedDataPath) {
  const products = path.join(derivedDataPath, 'Build/Products');
  if (!existsSync(products)) return null;
  const name = readdirSync(products).find((file) => file.endsWith('.xctestrun'));
  return name ? path.join(products, name) : null;
}

// Builds the hinge test, or finds it in the cache: { projectDir, derivedDataPath, xctestrun } for setHinge.
export async function buildHinge({ projectDir, cacheDir, tools }) {
  const hash = createHash('sha256');
  for (const source of SOURCES) hash.update(`${source}\0`).update(readFileSync(path.join(projectDir, source))).update('\0');
  const derivedDataPath = path.resolve(cacheDir, hash.digest('hex'));
  const built = () => {
    const xctestrun = testRun(derivedDataPath);
    return xctestrun && { projectDir: path.resolve(projectDir), derivedDataPath, xctestrun };
  };
  if (built()) return built();

  // Built beside its place and renamed, so a build that is stopped leaves nothing that looks finished.
  const part = `${derivedDataPath}.part-${process.pid}`;
  mkdirSync(cacheDir, { recursive: true });
  try {
    rmSync(part, { recursive: true, force: true });
    const result = await run(
      tools.xcodebuild,
      ['build-for-testing', ...project(path.resolve(projectDir)), '-destination', 'generic/platform=iOS Simulator',
        '-derivedDataPath', part],
      { timeoutMs: BUILD_TIMEOUT_MS },
    );
    if (result.timedOut || result.code !== 0 || !testRun(part)) {
      const reason = result.timedOut
        ? 'timed out'
        : lines(result.stderr).at(-1) ?? lines(result.stdout).at(-1) ?? `exit code ${result.code}`;
      throw new Error(`the hinge test did not build: ${reason}`);
    }
    rmSync(derivedDataPath, { recursive: true, force: true });
    renameSync(part, derivedDataPath);
  } finally {
    rmSync(part, { recursive: true, force: true });
  }
  return built();
}

// Moves the hinge of a booted simulator; `build` is from buildHinge. The test does not read the angle back
// (the simulator reports the old one for a moment): the caller tells by its screenshots, where the display
// not in use is black. The test runner takes the front, so the app has to be opened again.
export async function setHinge({ build, udid, state, tools }) {
  if (!Object.hasOwn(ANGLES, state)) throw new Error(`unknown hinge state ${state}`);
  const result = await run(
    tools.xcodebuild,
    ['test-without-building', ...project(build.projectDir), '-destination', `id=${udid}`,
      '-derivedDataPath', build.derivedDataPath],
    { timeoutMs: RUN_TIMEOUT_MS, env: { ...process.env, TEST_RUNNER_HINGE_ANGLE: ANGLES[state] } },
  );
  if (result.timedOut) throw new Error('the hinge did not move: xcodebuild timed out');
  if (result.code !== 0) {
    const said = [...lines(result.stdout), ...lines(result.stderr)];
    const reason = said.find((line) => line.includes('error:'))?.replace(/^.*?error: /, '');
    throw new Error(`the hinge did not move: ${reason ?? said.at(-1) ?? `exit code ${result.code}`}`);
  }
}
