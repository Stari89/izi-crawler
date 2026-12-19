import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID } from '@/sample';

import { renderApp } from './render-app';

const base = `/crawl/${ACTIVE_CRAWL_ID}`;

test('Welcome → Join → Who are you? → Location → Map, with only Home behind it', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Join a crawl'));
  expect(app.getPathname()).toBe('/join');
  await fireEvent.press(screen.getByText('Join')); // the button under the code field
  expect(app.getPathname()).toBe(`${base}/who`);
  await fireEvent.press(screen.getByText('Join as guest'));
  expect(app.getPathname()).toBe(`${base}/location`);
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`${base}/map`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('plus sheet → Start a crawl → Location → Map', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Start a crawl'));
  expect(app.getPathname()).toBe(`${base}/location`);
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`${base}/map`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('plus sheet → Join a crawl → /join', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Join a crawl'));
  expect(app.getPathname()).toBe('/join');
});

test('Who are you? links to Sign in', async () => {
  const app = await renderApp(`${base}/who`);
  await fireEvent.press(screen.getByText('Sign in instead'));
  expect(app.getPathname()).toBe('/sign-in');
});

test('/crawl/nope/who shows not found', async () => {
  await renderApp('/crawl/nope/who');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('/crawl/nope/location shows not found', async () => {
  await renderApp('/crawl/nope/location');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});
