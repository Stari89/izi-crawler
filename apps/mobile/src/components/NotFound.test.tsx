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

test('backHref null shows no link', async () => {
  await renderRouter({ index: () => <NotFound what="Crawl" backHref={null} /> });
  expect(screen.getByText('Crawl not found')).toBeTruthy();
  expect(screen.queryByText('Back to Crawls')).toBeNull();
});

test('the link is found by role and name', async () => {
  await renderRouter({ index: () => <NotFound what="Crawl" />, crawls: () => null });
  expect(screen.getByRole('link', { name: 'Back to Crawls' })).toBeTruthy();
});

test('the message is a header and the help line shows', async () => {
  await renderRouter({ index: () => <NotFound what="Crawl" />, crawls: () => null });
  expect(screen.getByRole('header', { name: 'Crawl not found' })).toBeTruthy();
  expect(screen.getByText('It may have ended, or the link is wrong.')).toBeTruthy();
});

test('backHref null shows the message and the help line but no link', async () => {
  await renderRouter({ index: () => <NotFound what="Crawl" backHref={null} /> });
  expect(screen.getByText('It may have ended, or the link is wrong.')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});
