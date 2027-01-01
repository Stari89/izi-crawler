import { withoutCoveredSheets } from './covered-sheets';

const stack = (...names: string[]) => ({
  index: names.length - 1,
  key: 'stack',
  routes: names.map((name, i) => ({ name, key: `${name}-${i}` })),
});

const sheet = 'crawl/[crawlId]/member/[personId]';

it('a sheet on top stays', () => {
  expect(withoutCoveredSheets(stack('(home)', 'new'))).toBeNull();
  expect(withoutCoveredSheets(stack('(home)', 'crawl/[crawlId]/(tabs)', sheet))).toBeNull();
  expect(withoutCoveredSheets(stack('(home)', 'join/index'))).toBeNull();
});

it('a sheet with a screen above it leaves, and the other screens keep their keys and order', () => {
  expect(withoutCoveredSheets(stack('(home)', 'new', 'join/index'))).toEqual({
    index: 1,
    key: 'stack',
    routes: [
      { name: '(home)', key: '(home)-0' },
      { name: 'join/index', key: 'join/index-2' },
    ],
  });
  const next = withoutCoveredSheets(stack('(home)', 'crawl/[crawlId]/(tabs)', sheet, 'profile'));
  expect(next?.routes.map(({ name }) => name)).toEqual([
    '(home)',
    'crawl/[crawlId]/(tabs)',
    'profile',
  ]);
  expect(next?.index).toBe(2);
});

it('a sheet opened over a covered sheet stays, and the covered one leaves', () => {
  const next = withoutCoveredSheets(stack('(home)', sheet, 'new'));
  expect(next?.routes.map(({ name }) => name)).toEqual(['(home)', 'new']);
});

it('a sheet that is the only screen beneath leaves too', () => {
  const next = withoutCoveredSheets(stack('new', 'join/index'));
  expect(next).toMatchObject({ index: 0, routes: [{ name: 'join/index' }] });
});
