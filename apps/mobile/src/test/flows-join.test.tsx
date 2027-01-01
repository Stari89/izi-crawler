import { fireEvent, screen } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { renderApp } from './render-app';

// The sample screens around joining that are still sample: Location, and the sample crawl's
// Invite. Asking to join itself is in flows-asking-to-join.test.tsx.

const base = `/crawl/${ACTIVE_CRAWL_ID}`;

test('plus sheet → Join a crawl → /join', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Join a crawl'));
  expect(app.getPathname()).toBe('/join');
});

test('/crawl/nope/location shows not found', async () => {
  await renderApp('/crawl/nope/location');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('Location: the switch starts off and turns on', async () => {
  await renderApp(`${base}/location`);
  const name = 'Share my location';
  expect(screen.getByRole('switch', { name })).not.toBeChecked();
  await fireEvent.press(screen.getByRole('switch', { name }));
  expect(screen.getByRole('switch', { name })).toBeChecked();
});

test('Invite shows the code, the QR code and both share buttons, and no Close', async () => {
  await renderApp(`${base}/invite`);
  expect(screen.getByLabelText('QR code')).toBeTruthy();
  expect(screen.getByText(findCrawl(ACTIVE_CRAWL_ID)!.joinCode)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share join link' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share observer link' })).toBeTruthy();
  expect(screen.queryByText('Close')).toBeNull();
});

test('Location has no header title and keeps the "Before you go" label', async () => {
  await renderApp(`${base}/location`);
  expect(screen.getByText('Before you go')).toBeTruthy();
  expect(screen.queryByRole('header', { name: 'Before you go' })).toBeNull();
  expect(screen.getByText('Let your crew find you')).toBeTruthy();
});

test('Sign in opened from Profile: Back returns to Profile', async () => {
  const app = await renderApp('/profile');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(app.getPathname()).toBe('/sign-in');
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(app.getPathname()).toBe('/profile');
});
