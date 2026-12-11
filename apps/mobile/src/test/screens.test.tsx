import { screen } from 'expo-router/testing-library';

import { screenList } from '@/dev/screen-list';

import { hrefToUrl, renderApp } from './render-app';

jest.mock('@/api/health', () => ({
  fetchHealth: jest.fn().mockResolvedValue({ kind: 'unreachable', error: 'test' }),
}));

test.each(screenList)('$title renders at $path', async ({ href }) => {
  await renderApp(hrefToUrl(href));
  expect(screen.queryByText(/not found/i)).toBeNull();
  expect(screen.toJSON()).not.toBeNull();
});
