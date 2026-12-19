import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, PLANNED_CRAWL_ID, resetSampleSos, setSampleSos } from '@/sample';

import { SosBanner } from './SosBanner';

afterEach(resetSampleSos);

const routes = { index: () => <SosBanner />, 'crawl/[crawlId]/sos/respond': () => <SosBanner /> };

test('off: no banner', async () => {
  await renderRouter(routes);
  expect(screen.queryByRole('button', { name: 'Luka needs help' })).toBeNull();
});

test('theirs: the banner shows the distance and opens the respond screen', async () => {
  setSampleSos({ kind: 'theirs', crawlId: ACTIVE_CRAWL_ID });
  const app = await renderRouter(routes);
  expect(screen.getByRole('button', { name: 'Luka needs help' })).toBeTruthy();
  expect(screen.getByText(/· 350 m away/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Luka needs help' }));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/sos/respond`);
  expect(screen.queryByRole('button', { name: 'Luka needs help' })).toBeNull();
});

test('theirs on a crawl with no SOS data: nothing', async () => {
  setSampleSos({ kind: 'theirs', crawlId: PLANNED_CRAWL_ID });
  await renderRouter(routes);
  expect(screen.queryByRole('button', { name: /needs help/ })).toBeNull();
});

test('mine: nothing', async () => {
  setSampleSos({ kind: 'mine', crawlId: ACTIVE_CRAWL_ID });
  await renderRouter(routes);
  expect(screen.queryByRole('button', { name: /needs help/ })).toBeNull();
});
