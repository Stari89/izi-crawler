import { act, fireEvent, screen, testRouter } from 'expo-router/testing-library';

import {
  ACTIVE_CRAWL_ID,
  CURRENT_STOP_ID,
  getSampleSos,
  PLANNED_CRAWL_ID,
  resetSampleSos,
  setSampleSos,
} from '@/sample';

import { renderApp } from './render-app';

afterEach(resetSampleSos);

const banner = { name: 'Luka needs help, 350 m away' };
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

test('the hold sends the SOS: the state is mine and SOS sent opens', async () => {
  const app = await renderApp(`/crawl/${id}/sos`);
  await fireEvent(screen.getByText('Hold to send SOS'), 'longPress');
  expect(getSampleSos()).toEqual({ kind: 'mine', crawlId: id });
  expect(app.getPathname()).toBe(`/crawl/${id}/sos/sent`);
});

test('"I\'m fine, end SOS" frees the app', async () => {
  setSampleSos({ kind: 'mine', crawlId: id });
  const app = await renderApp(`/crawl/${id}/sos/sent`);
  await fireEvent.press(screen.getByText("I'm fine, end SOS"));
  expect(getSampleSos()).toEqual({ kind: 'off' });
  expect(app.getPathname()).toBe(`/crawl/${id}/map`);
  await testRouter.navigate('/crawls');
  expect(app.getPathname()).toBe('/crawls');
});

test('ending an SOS reached by the lock leaves the map with a way back', async () => {
  const app = await renderApp('/crawls');
  await act(() => setSampleSos({ kind: 'mine', crawlId: id }));
  expect(app.getPathname()).toBe(`/crawl/${id}/sos/sent`);
  await fireEvent.press(screen.getByText("I'm fine, end SOS"));
  expect(app.getPathname()).toBe(`/crawl/${id}/map`);
  expect(testRouter.canGoBack()).toBe(true);
  await testRouter.back();
  expect(app.getPathname()).toBe('/crawls');
});

test('the receiver: On my way, Mark as resolved ends the SOS and the banner goes', async () => {
  setSampleSos({ kind: 'theirs', crawlId: id });
  const app = await renderApp(`/crawl/${id}/sos/respond`);
  await fireEvent.press(screen.getByText('On my way'));
  expect(screen.getByText('you')).toBeTruthy();
  await fireEvent.press(screen.getByText('Mark as resolved'));
  expect(getSampleSos()).toEqual({ kind: 'off' });
  expect(app.getPathname()).toBe(`/crawl/${id}/map`);
  expect(screen.queryByRole('button', banner)).toBeNull();
});

test.each(['sent', 'respond'])('SOS %s shows the red pin on the map', async (screenName) => {
  await renderApp(`/crawl/${id}/sos/${screenName}`);
  expect(screen.getByTestId('map-sos-pin')).toBeTruthy();
});

test.each(['sos', 'sos/sent', 'sos/respond'])(
  'the planned crawl renders %s without "undefined"',
  async (screenName) => {
    await renderApp(`/crawl/${PLANNED_CRAWL_ID}/${screenName}`);
    expect(screen.queryByText(/undefined/)).toBeNull();
  },
);

test('theirs: a pushed observer screen shows no banner', async () => {
  setSampleSos({ kind: 'theirs', crawlId: id });
  await renderApp(`/observe/${id}/stop/${CURRENT_STOP_ID}`);
  expect(screen.queryByRole('button', banner)).toBeNull();
});
