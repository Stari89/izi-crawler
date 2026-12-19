import { fireEvent, screen } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, getSampleSos, resetSampleSos, setSampleSos } from '@/sample';

import { renderApp } from './render-app';

afterEach(resetSampleSos);

const banner = { name: 'Luka needs help' };
const id = ACTIVE_CRAWL_ID;

describe('theirs', () => {
  beforeEach(() => setSampleSos({ kind: 'theirs', crawlId: id }));

  test.each(['/crawls', `/crawl/${id}/map`, `/crawl/${id}/stops`, '/routes'])(
    'the banner shows on %s',
    async (url) => {
      await renderApp(url);
      expect(screen.getByRole('button', banner)).toBeTruthy();
    },
  );

  test.each([`/crawl/${id}/sos/respond`, `/observe/${id}/map`])('no banner on %s', async (url) => {
    await renderApp(url);
    expect(screen.queryByRole('button', banner)).toBeNull();
  });
});

describe('mine', () => {
  beforeEach(() => setSampleSos({ kind: 'mine', crawlId: id }));

  test.each(['/crawls', `/crawl/${id}/chat`])('%s ends at SOS sent', async (url) => {
    const app = await renderApp(url);
    expect(app.getPathname()).toBe(`/crawl/${id}/sos/sent`);
  });
});

test('off: nothing is redirected', async () => {
  const app = await renderApp('/crawls');
  expect(app.getPathname()).toBe('/crawls');
});

test('Dev: the Theirs tab shows the banner', async () => {
  await renderApp('/dev');
  expect(screen.queryByRole('button', banner)).toBeNull();
  await fireEvent.press(screen.getByRole('tab', { name: 'Theirs' }));
  expect(screen.getByRole('button', banner)).toBeTruthy();
});

test('Dev: ?sos=theirs sets the state', async () => {
  await renderApp('/dev?sos=theirs');
  expect(getSampleSos()).toEqual({ kind: 'theirs', crawlId: id });
});
