import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'read-screens.mjs');
const fixture = (name) => path.join(here, 'fixtures', name);
const run = (appDir) => spawnSync(process.execPath, [script, appDir], { encoding: 'utf8' });

test('reads a fixture app, with the react stub and the @/ alias', () => {
  const result = run(fixture('app-ok'));
  assert.equal(result.status, 0, result.stderr);
  const screens = JSON.parse(result.stdout);
  assert.deepEqual(screens.map((s) => s.route), ['/', '/crawl/c1/who?signedIn=1']);
  assert.equal(screens[1].variant, 'signed in');
  assert.equal(result.stderr, '');
});

test('built-ins, relative and @/ imports and a type-only package import still pass', () => {
  const result = run(fixture('app-allowed-imports'));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [{ title: 'Welcome1', group: 'Entry', route: '/' }]);
  assert.equal(result.stderr, '');
});

for (const name of ['app-syntax-error', 'app-missing-import']) {
  test(`${name} exits 1 with the cannot-read message`, () => {
    const result = run(fixture(name));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot read the dev list/);
    assert.match(result.stderr, /screen-list\.ts/);
  });
}

test('a bare package that is not stubbed fails with its name', () => {
  const result = run(fixture('app-missing-package'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot read the dev list/);
  assert.match(result.stderr, /some-missing-package/);
  assert.match(result.stderr, /ts-loader\.mjs/);
});

// CI's check job has the app's node_modules installed, and the tools have their own: Node could load a
// package from either, so only the loader can make the run in CI fail as it would in the container.
test('a package Node could load is still refused, naming it and what to do', () => {
  const result = run(fixture('app-installed-package'));
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /cannot read the dev list/);
  assert.match(result.stderr, /'semver'/);
  assert.match(result.stderr, /installed\.ts/);
  assert.match(result.stderr, /STUBS in deploy\/screenshots\/lib\/ts-loader\.mjs on main/);
});

test('a path that does not exist exits 1', () => {
  const result = run(fixture('no-such-app'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot read the dev list/);
});

const realApp = path.resolve(here, '..', '..', '..', 'apps', 'mobile');
test('reads the real app', { skip: existsSync(realApp) ? false : 'apps/mobile is not beside the repo root' }, () => {
  const result = run(realApp);
  assert.equal(result.status, 0, result.stderr);
  const screens = JSON.parse(result.stdout);
  assert.ok(screens.length >= 40, `only ${screens.length} screens`);
  // The list has no entry for /: it opens Crawls, and the lanes shoot / themselves for their baseline.
  assert.deepEqual(screens[0], { title: 'Sign in', group: 'Entry', route: '/sign-in' });
  assert.equal(screens.some(({ route }) => route === '/'), false);
  assert.equal(result.stderr, '');
});
