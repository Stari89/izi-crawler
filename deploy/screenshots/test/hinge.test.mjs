import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildHinge, setPosture } from '../lib/hinge.mjs';
import { tools } from '../lib/proc.mjs';

const skip = process.platform === 'win32' ? 'process groups and shebang files need Linux or macOS' : false;

const FAKE_TOOLS = tools({ IZI_XCODEBUILD: fileURLToPath(new URL('./fixtures/fake-ios/xcodebuild', import.meta.url)) });
const UDID = '00000000-0000-0000-0000-000000000001';
const SWIFT = 'HingeUITests/HingeUITests.swift';

// A project of the three source files (their content does not matter to the fake) and an empty cache.
async function withProject(switches, work) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hinge-'));
  try {
    const projectDir = path.join(dir, 'project');
    for (const file of ['Hinge.xcodeproj/project.pbxproj', 'Hinge.xcodeproj/xcshareddata/xcschemes/Hinge.xcscheme', SWIFT]) {
      mkdirSync(path.dirname(path.join(projectDir, file)), { recursive: true });
      writeFileSync(path.join(projectDir, file), `${file}\n`);
    }
    process.env.FAKE_IOS_STATE = dir;
    process.env.FAKE_IOS = JSON.stringify(switches);
    const log = path.join(dir, 'calls.log');
    await work({
      projectDir,
      cacheDir: path.join(dir, 'cache'),
      calls: (action) =>
        (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []).filter((line) =>
          line.startsWith(`xcodebuild ${action} `),
        ),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const build = ({ projectDir, cacheDir }) => buildHinge({ projectDir, cacheDir, tools: FAKE_TOOLS });

test('builds once and then uses the cache', { skip }, () =>
  withProject({}, async (project) => {
    const first = await build(project);
    const second = await build(project);
    assert.deepEqual(second, first);
    assert.equal(project.calls('build-for-testing').length, 1);
    assert.ok(existsSync(first.xctestrun));
    assert.equal(first.xctestrun.startsWith(`${first.derivedDataPath}/`), true);
    assert.deepEqual(readdirSync(project.cacheDir), [path.basename(first.derivedDataPath)]);
    assert.match(path.basename(first.derivedDataPath), /^[0-9a-f]{64}$/);
    assert.match(
      project.calls('build-for-testing')[0],
      /-project \S+\/project\/Hinge\.xcodeproj -scheme Hinge -destination generic\/platform=iOS Simulator -derivedDataPath \S+\.part-\d+$/,
    );
  }));

test('a changed source builds again', { skip }, () =>
  withProject({}, async (project) => {
    const first = await build(project);
    writeFileSync(path.join(project.projectDir, SWIFT), 'changed\n');
    const second = await build(project);
    assert.notEqual(second.derivedDataPath, first.derivedDataPath);
    assert.equal(project.calls('build-for-testing').length, 2);
  }));

test('another Xcode builds again', { skip }, () =>
  withProject({}, async (project) => {
    const first = await build(project);
    process.env.FAKE_IOS = JSON.stringify({ xcodeVersion: 'Xcode 27.4\nBuild version 27B1' });
    const second = await build(project);
    assert.notEqual(second.derivedDataPath, first.derivedDataPath);
    assert.equal(project.calls('build-for-testing').length, 2);
  }));

test('a build that fails rejects and leaves no cache entry', { skip }, () =>
  withProject({ buildFails: true }, async (project) => {
    await assert.rejects(build(project), { message: 'the hinge test did not build: ** TEST BUILD FAILED **' });
    assert.deepEqual(readdirSync(project.cacheDir), []);
  }));

test('open sends pi, closed sends 0, an orientation its name, each alone or both in one run', { skip }, () =>
  withProject({}, async (project) => {
    const built = await build(project);
    const set = (posture) => setPosture({ build: built, udid: UDID, tools: FAKE_TOOLS, ...posture });
    // What the caller's environment holds does not count.
    Object.assign(process.env, { TEST_RUNNER_HINGE_ANGLE: '1', TEST_RUNNER_ORIENTATION: 'x' });
    try {
      await set({ hinge: 'open' });
      await set({ hinge: 'closed' });
      await set({ orientation: 'landscape' });
      await set({ hinge: 'open', orientation: 'portrait' });
    } finally {
      delete process.env.TEST_RUNNER_HINGE_ANGLE;
      delete process.env.TEST_RUNNER_ORIENTATION;
    }
    const [open, closed, turned, both, ...more] = project.calls('test-without-building');
    assert.deepEqual(more, []);
    const common =
      `xcodebuild test-without-building -project ${path.join(project.projectDir, 'Hinge.xcodeproj')} -scheme Hinge ` +
      `-destination id=${UDID} -derivedDataPath ${built.derivedDataPath}`;
    assert.equal(open, `${common} TEST_RUNNER_HINGE_ANGLE=3.14159`);
    assert.equal(closed, `${common} TEST_RUNNER_HINGE_ANGLE=0`);
    assert.equal(turned, `${common} TEST_RUNNER_ORIENTATION=landscape`);
    assert.equal(both, `${common} TEST_RUNNER_HINGE_ANGLE=3.14159 TEST_RUNNER_ORIENTATION=portrait`);
    await assert.rejects(set({ hinge: 'half' }), /hinge state/);
    await assert.rejects(set({ orientation: 'sideways' }), /orientation/);
    await assert.rejects(set({}), /nothing to set/);
  }));

test('a failed test rejects with a reason', { skip }, () =>
  withProject({ hingeFails: true }, async (project) => {
    const built = await build(project);
    const set = (posture) => setPosture({ build: built, udid: UDID, tools: FAKE_TOOLS, ...posture });
    await assert.rejects(set({ hinge: 'open', orientation: 'portrait' }), {
      message: /^the hinge did not move: .*this device has no hinge/,
    });
    await assert.rejects(set({ orientation: 'portrait' }), { message: /^the simulator did not turn: / });
  }));
