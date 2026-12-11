import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import { NotFound } from './NotFound';

test('says what was not found and links back to Crawls', async () => {
  const app = await renderRouter({
    index: () => <NotFound what="Crawl" />,
    crawls: () => null,
  });
  expect(screen.getByText('Crawl not found')).toBeTruthy();
  await fireEvent.press(screen.getByText('Back to Crawls'));
  expect(app.getPathname()).toBe('/crawls');
});
