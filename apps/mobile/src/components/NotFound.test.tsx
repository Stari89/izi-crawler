import { renderRouter, screen } from 'expo-router/testing-library';

import { NotFound } from './NotFound';

test('says what was not found and links back to Crawls', async () => {
  await renderRouter({ index: () => <NotFound what="Crawl" /> });
  expect(screen.getByText('Crawl not found')).toBeTruthy();
  expect(screen.getByText('Back to Crawls')).toBeTruthy();
});
