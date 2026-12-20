import { screen } from 'expo-router/testing-library';

import { screenList } from '@/dev/screen-list';

import { hrefPath } from '../dev/href-path';
import { renderApp } from './render-app';

jest.mock('@/api/health', () => ({
  fetchHealth: jest.fn().mockResolvedValue({ kind: 'unreachable', error: 'test' }),
}));

test('/dev/components shows the component showcase', async () => {
  await renderApp('/dev/components');
  expect(screen.getByText('Back to crawl')).toBeTruthy();
  expect(screen.getByText('SOS')).toBeTruthy();
  expect(screen.getAllByText('Check in').length).toBeGreaterThan(0);
  expect(screen.getByText('99+')).toBeTruthy();
  expect(screen.getAllByLabelText('Loading').length).toBeGreaterThan(0);
  expect(screen.getByText('Going out?')).toBeTruthy();
  expect(screen.getByText('Today · 20:00')).toBeTruthy();
  expect(screen.getByText('Planned and past crawls will show up here.')).toBeTruthy();
  expect(screen.getByText('Right now, one tap')).toBeTruthy();
});

// The Not found entry is the one screen that must show "not found"; it has its own test below.
const NOT_FOUND_PATH = '/+not-found';

test.each(screenList.filter((entry) => entry.path !== NOT_FOUND_PATH))(
  '$title renders at $path',
  async ({ href }) => {
    const url = hrefPath(href);
    const app = await renderApp(url);
    expect(app.getPathname()).toBe(url.split('?')[0]);
    expect(screen.queryByText(/not found/i)).toBeNull();
    expect(screen.toJSON()).not.toBeNull();
  },
);

test('an unmatched URL shows Not found', async () => {
  const entry = screenList.filter((e) => e.path === NOT_FOUND_PATH);
  expect(entry).toHaveLength(1);
  await renderApp(hrefPath(entry[0].href));
  expect(screen.getByText('Page not found')).toBeTruthy();
  expect(screen.getByText('It may have ended, or the link is wrong.')).toBeTruthy();
});

test.each([
  ['/sign-in', 'Sign in'],
  ['/profile', 'Profile'],
  ['/dev', 'All screens'],
  ['/dev/health', 'API health'],
])('%s has the header title "%s"', async (url, title) => {
  await renderApp(url);
  expect(screen.getByRole('header', { name: title })).toBeTruthy();
});

test('the dev list shows its group labels', async () => {
  await renderApp('/dev');
  for (const group of new Set(screenList.map((s) => s.group))) {
    expect(screen.getAllByText(group).length).toBeGreaterThan(0);
  }
  expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(screenList.length);
});

test('API health without a configured URL explains how to set it', async () => {
  await renderApp('/dev/health');
  expect(screen.getByText('API URL not configured')).toBeTruthy();
  expect(screen.getByText(/EXPO_PUBLIC_API_URL/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
});
