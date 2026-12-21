import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultFilter,
  parseFilter,
  serializeFilter,
  visiblePasses,
  visibleScreens,
  cellFor,
  passLabel,
  cssScale,
  passShape,
  rowSizes,
  previewWidth,
  versionedUrl,
  KEYS,
} from '../page/page-model.js';

const welcomeShot = {
  file: 'shots/web/web-360x640/00-welcome.png',
  preview: 'previews/web/web-360x640/00-welcome.webp',
  width: 1080,
  height: 1920,
};

const run = {
  meta: {
    ref: 'feature/add-chat',
    sha: '0123456789abcdef0123456789abcdef01234567',
    runId: '7',
    runUrl: 'https://example.invalid/run/7',
    startedAt: '2026-12-21T10:00:00.000Z',
    only: null,
    skipPhoneLandscape: false,
    platforms: ['web', 'android', 'ios'],
  },
  screens: [
    { index: 0, title: 'Welcome', group: 'Entry', route: '/', slug: '00-welcome' },
    { index: 1, title: 'Who are you?', group: 'Join and start', route: '/crawl/friday-night/who', slug: '01-who-are-you' },
  ],
  passes: [
    { id: 'web-360x640', deviceId: 'web-360x640', name: '360 × 640', platform: 'web', kind: 'window', orientation: null, width: 360, height: 640, scale: 3, touch: true },
    { id: 's22-portrait', deviceId: 's22', name: 'Galaxy S22', platform: 'android', kind: 'phone', orientation: 'portrait', width: 1080, height: 2340, density: 480 },
    { id: 's22-landscape', deviceId: 's22', name: 'Galaxy S22', platform: 'android', kind: 'phone', orientation: 'landscape', width: 1080, height: 2340, density: 480 },
    { id: 'ipad-portrait', deviceId: 'ipad', name: 'iPad', platform: 'ios', kind: 'tablet', orientation: 'portrait', deviceType: 'iPad (A16)' },
  ],
  platforms: {
    web: { state: 'shot' },
    android: { state: 'shot' },
    ios: { state: 'not-shot', reason: 'Mac offline' },
  },
  shots: {
    'web-360x640': { 0: welcomeShot, 1: { missing: 'timed out after 60 s' } },
    's22-portrait': {
      0: { file: 'shots/android/s22-portrait/00-welcome.png', preview: 'previews/android/s22-portrait/00-welcome.webp', width: 1080, height: 2340 },
    },
  },
};

const ids = (list) => list.map((item) => item.id ?? item.index);

test('the default filter selects everything the run contains', () => {
  assert.deepEqual(defaultFilter(run), {
    platforms: ['web', 'android', 'ios'],
    kinds: ['phone', 'tablet', 'window'],
    orientations: ['portrait', 'landscape'],
    devices: ['web-360x640', 's22', 'ipad'],
    groups: ['Entry', 'Join and start'],
    size: 'medium',
    search: '',
  });
});

test('the default filter round-trips to the empty string', () => {
  assert.equal(serializeFilter(defaultFilter(run), run), '');
  assert.deepEqual(parseFilter('', run), defaultFilter(run));
});

test('parseFilter reads platforms and search', () => {
  const filter = parseFilter('platforms=web&search=who', run);
  assert.deepEqual(filter.platforms, ['web']);
  assert.equal(filter.search, 'who');
  assert.deepEqual(filter.kinds, defaultFilter(run).kinds);
});

test('parseFilter drops an unknown platform and accepts a leading ?', () => {
  assert.deepEqual(parseFilter('?platforms=web,symbian', run).platforms, ['web']);
});

test('parseFilter keeps the run order and ignores duplicates and junk encoding', () => {
  assert.deepEqual(parseFilter('platforms=ios,web,ios', run).platforms, ['web', 'ios']);
  assert.deepEqual(parseFilter('platforms=%E0%A4%A,web', run).platforms, ['web']);
});

test('an empty value means nothing selected, and it round-trips', () => {
  const filter = { ...defaultFilter(run), kinds: [] };
  const query = serializeFilter(filter, run);
  assert.equal(query, 'kinds=');
  assert.deepEqual(parseFilter(query, run), filter);
});

test('a filter round-trips through the query, with spaces and commas encoded', () => {
  const filter = { ...defaultFilter(run), groups: ['Join and start'], devices: ['s22'], search: 'a, b&c' };
  const query = serializeFilter(filter, run);
  assert.equal(query, 'devices=s22&groups=Join%20and%20start&search=a%2C%20b%26c');
  assert.deepEqual(parseFilter(query, run), filter);
});

test('visiblePasses with portrait keeps the web pass and both portrait passes', () => {
  const filter = { ...defaultFilter(run), orientations: ['portrait'] };
  assert.deepEqual(ids(visiblePasses(run, filter)), ['web-360x640', 's22-portrait', 'ipad-portrait']);
});

test('visiblePasses with tablet keeps only the tablet', () => {
  const filter = { ...defaultFilter(run), kinds: ['tablet'] };
  assert.deepEqual(ids(visiblePasses(run, filter)), ['ipad-portrait']);
});

test('visiblePasses filters by platform and device', () => {
  assert.deepEqual(ids(visiblePasses(run, { ...defaultFilter(run), platforms: ['android'] })), ['s22-portrait', 's22-landscape']);
  assert.deepEqual(ids(visiblePasses(run, { ...defaultFilter(run), devices: ['ipad'] })), ['ipad-portrait']);
});

test('visibleScreens matches the search in the title, case-insensitive', () => {
  assert.deepEqual(ids(visibleScreens(run, { ...defaultFilter(run), search: 'WHO' })), [1]);
});

test('visibleScreens matches the search in the route', () => {
  assert.deepEqual(ids(visibleScreens(run, { ...defaultFilter(run), search: 'friday-night' })), [1]);
});

test('visibleScreens filters by group', () => {
  assert.deepEqual(ids(visibleScreens(run, { ...defaultFilter(run), groups: ['Entry'] })), [0]);
});

test('cellFor returns the shot, a recorded missing, and the platform reason', () => {
  const [web, , landscape, ipad] = run.passes;
  const [welcome, who] = run.screens;
  assert.deepEqual(cellFor(run, web, welcome), welcomeShot);
  assert.deepEqual(cellFor(run, web, who), { missing: 'timed out after 60 s' });
  assert.deepEqual(cellFor(run, ipad, welcome), { missing: 'Mac offline' });
  assert.deepEqual(cellFor(run, landscape, welcome), { missing: 'not shot' });
});

test('passLabel adds the orientation', () => {
  assert.equal(passLabel(run.passes[0]), '360 × 640');
  assert.equal(passLabel(run.passes[2]), 'Galaxy S22 landscape');
});

test('cssScale uses scale, then density, then the kind', () => {
  assert.equal(cssScale({ platform: 'web', kind: 'window', scale: 2 }), 2);
  assert.equal(cssScale({ platform: 'android', kind: 'tablet', density: 320 }), 2);
  assert.equal(cssScale({ platform: 'android', kind: 'phone', density: 480, scale: 1.5 }), 1.5);
  assert.equal(cssScale({ platform: 'ios', kind: 'phone' }), 3);
  assert.equal(cssScale({ platform: 'ios', kind: 'foldable' }), 3);
  assert.equal(cssScale({ platform: 'ios', kind: 'tablet' }), 2);
  assert.equal(cssScale({ platform: 'web', kind: 'window' }), 1);
});

test('passShape of an iOS pass comes from its shot divided by the kind scale', () => {
  const iphone = { id: 'iphone-portrait', deviceId: 'iphone', name: 'iPhone', platform: 'ios', kind: 'phone', orientation: 'portrait' };
  const withShot = { ...run, shots: { 'iphone-portrait': { 0: { file: 'a.png', preview: 'a.webp', width: 1179, height: 2556 } } } };
  assert.deepEqual(passShape(withShot, iphone), { width: 393, height: 852 });
});

test('passShape is in CSS pixels', () => {
  const [web, portrait, landscape, ipad] = run.passes;
  // From the shot: 1080 / 3.
  assert.deepEqual(passShape(run, web), { width: 360, height: 640 });
  // From the shot and the density: 1080 / (480 / 160).
  assert.deepEqual(passShape(run, portrait), { width: 360, height: 780 });
  // No shot: the pass's pixels, turned for landscape.
  assert.deepEqual(passShape(run, landscape), { width: 780, height: 360 });
  // iOS has no size in the plan and no shot here: a typical tablet.
  assert.deepEqual(passShape(run, ipad), { width: 820, height: 1180 });
});

test('rowSizes draws the widest pass 320 wide, the rest at the same scale with a floor of 90', () => {
  const wide = { id: 'web-2560x1440', deviceId: 'web-2560x1440', name: '2560 × 1440', platform: 'web', kind: 'window', orientation: null, width: 2560, height: 1440, scale: 1 };
  const tablet = { id: 'web-768x1024', deviceId: 'web-768x1024', name: '768 × 1024', platform: 'web', kind: 'window', orientation: null, width: 768, height: 1024, scale: 2 };
  const sizes = rowSizes({ ...run, passes: [run.passes[0], tablet, wide] }, [run.passes[0], tablet, wide]);
  assert.deepEqual(sizes.get('web-2560x1440'), { width: 320, height: 180 });
  assert.deepEqual(sizes.get('web-768x1024'), { width: 96, height: 128 });
  assert.deepEqual(sizes.get('web-360x640'), { width: 90, height: 160 });
});

test('rowSizes with one pass draws it 320 wide', () => {
  const sizes = rowSizes(run, [run.passes[1]]);
  assert.deepEqual(sizes.get('s22-portrait'), { width: 320, height: 693 });
});

test('size=large round-trips; medium is the default and is left out', () => {
  const large = { ...defaultFilter(run), size: 'large' };
  assert.equal(serializeFilter(large, run), 'size=large');
  assert.deepEqual(parseFilter('size=large', run), large);
  assert.equal(parseFilter('size=small&search=who', run).size, 'small');
  assert.equal(serializeFilter({ ...defaultFilter(run), size: 'medium' }, run), '');
  assert.equal(serializeFilter({ ...defaultFilter(run), size: 'small', search: 'who' }, run), 'size=small&search=who');
});

test('an unknown size is dropped', () => {
  assert.equal(parseFilter('size=huge', run).size, 'medium');
  assert.equal(parseFilter('size=', run).size, 'medium');
});

test('rowSizes is larger for large and smaller for small, in the same proportions', () => {
  const window = (w, h) => ({ id: `web-${w}x${h}`, deviceId: `web-${w}x${h}`, name: `${w} × ${h}`, platform: 'web', kind: 'window', orientation: null, width: w, height: h, scale: 1 });
  const passes = [window(2560, 1440), window(1366, 768), window(1024, 768)];
  const r = { ...run, passes };
  const widths = (size) => passes.map((p) => rowSizes(r, passes, size).get(p.id).width);
  assert.deepEqual(widths('medium'), [320, 171, 128]);
  assert.deepEqual(widths('large'), [560, 299, 224]);
  assert.deepEqual(widths('small'), [200, 107, 80]);
  assert.deepEqual(rowSizes(r, passes), rowSizes(r, passes, 'medium'));
  // The floor scales too: a 360-wide phone next to the 2560 window.
  const phone = { ...window(360, 640), id: 'web-360x640', deviceId: 'web-360x640' };
  const withPhone = { ...run, passes: [...passes, phone] };
  const floor = (size) => rowSizes(withPhone, withPhone.passes, size).get('web-360x640').width;
  assert.ok(floor('small') < floor('medium') && floor('medium') < floor('large'));
});

test('previewWidth is the shot width, at most 640', () => {
  assert.equal(previewWidth({ width: 2560 }), 640);
  assert.equal(previewWidth({ width: 200 }), 200);
});

test('versionedUrl adds the run start, encoded, so a new run never shows cached pictures', () => {
  assert.equal(versionedUrl(run, welcomeShot.file), 'shots/web/web-360x640/00-welcome.png?v=2026-12-21T10%3A00%3A00.000Z');
  assert.equal(versionedUrl({ ...run, meta: { ...run.meta, startedAt: 'a b&c' } }, 'x.webp'), 'x.webp?v=a%20b%26c');
  assert.equal(versionedUrl({ ...run, meta: { ...run.meta, startedAt: undefined } }, 'x.webp'), 'x.webp');
  assert.equal(versionedUrl({ ...run, meta: undefined }, 'x.webp'), 'x.webp');
});

test('KEYS lists the filter dimensions in order', () => {
  assert.deepEqual(KEYS, ['platforms', 'kinds', 'orientations', 'devices', 'groups']);
});
