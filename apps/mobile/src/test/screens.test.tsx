import { screen } from 'expo-router/testing-library';

import { screenList } from '@/dev/screen-list';

import { hrefToUrl, renderApp } from './render-app';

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

test.each(screenList)('$title renders at $path', async ({ href }) => {
  const url = hrefToUrl(href);
  const app = await renderApp(url);
  expect(app.getPathname()).toBe(url.split('?')[0]);
  expect(screen.queryByText(/not found/i)).toBeNull();
  expect(screen.toJSON()).not.toBeNull();
});

// The native header's title is a prop of the header config, so it shows in the rendered tree.
test.each([
  ['/sign-in', 'Sign in'],
  ['/profile', 'Profile'],
  ['/dev', 'All screens'],
  ['/dev/health', 'API health'],
])('%s has the header title "%s"', async (url, title) => {
  await renderApp(url);
  expect(JSON.stringify(screen.toJSON())).toContain(`"title":"${title}"`);
});
