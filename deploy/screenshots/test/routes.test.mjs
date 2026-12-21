import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARENT, orderScreens, routeToOpen, safeRoute } from '../lib/routes.mjs';

test('orders / first and the sheets last', () => {
  const screens = ['/crawls', '/new', '/', '/crawl/plan/choose-route', '/crawl/plan'].map((route, index) => ({
    route,
    index,
  }));
  assert.deepEqual(
    orderScreens(screens).map((screen) => screen.route),
    ['/', '/crawls', '/crawl/plan', '/crawl/plan/choose-route', '/new'],
  );
  assert.deepEqual(Object.keys(PARENT), ['/new', '/crawl/plan/choose-route']);
});

test('opens / as /?r=1', () => {
  assert.equal(routeToOpen('/'), '/?r=1');
  assert.equal(routeToOpen('/crawls'), '/crawls');
});

test("accepts the app's routes and refuses shell characters", () => {
  for (const route of ['/', '/crawl/c1/who?signedIn=1', '/no-such-page', '/a.b_c~d%20e?x=1&y=2']) {
    assert.equal(safeRoute(route), true, route);
  }
  for (const route of ["/x'y", '/x;reboot', '/x y', '/x$(id)', '/x`id`', 'x', '/x"y', '/x\\y', '/x|y', '/x>y']) {
    assert.equal(safeRoute(route), false, route);
  }
});
