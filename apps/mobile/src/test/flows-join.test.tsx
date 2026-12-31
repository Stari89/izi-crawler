import { waitFor } from '@testing-library/react-native';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { renderApp } from './render-app';

const base = `/crawl/${ACTIVE_CRAWL_ID}`;

test('Crawls → Join → Who are you? → Location → Map, with only Home behind it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Join a crawl'));
  expect(app.getPathname()).toBe('/join');
  await fireEvent.press(screen.getByText('Join')); // the button under the code field
  expect(app.getPathname()).toBe(`${base}/who`);
  // No name yet: the crawl, the name field, and a button that waits for the name.
  expect(screen.getByRole('header', { name: 'Who are you?' })).toBeTruthy();
  expect(screen.getByText(findCrawl(ACTIVE_CRAWL_ID)!.name)).toBeTruthy();
  const join = () => screen.getByRole('button', { name: 'Join' });
  await waitFor(() => expect(screen.getByLabelText('Your name')).toBeTruthy());
  expect(join()).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  expect(join()).toBeEnabled();
  await fireEvent.press(join());
  await waitFor(() => expect(app.getPathname()).toBe(`${base}/location`));
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`${base}/map`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
  // The name was saved: Home's avatar has its initial.
  await waitFor(() => expect(screen.getByLabelText('Profile')).toHaveTextContent('A'));
});

test('plus sheet → Start a crawl → Who are you? the first time → Location → Map', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Start a crawl'));
  expect(app.getPathname()).toBe('/who');
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(app.getPathname()).toBe(`${base}/location`));
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`${base}/map`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);

  // With a name, "Who are you?" is skipped.
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Start a crawl'));
  expect(app.getPathname()).toBe(`${base}/location`);
});

test('plus sheet → Join a crawl → /join', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Join a crawl'));
  expect(app.getPathname()).toBe('/join');
});

test('/crawl/nope/who shows not found', async () => {
  await renderApp('/crawl/nope/who');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('/crawl/nope/location shows not found', async () => {
  await renderApp('/crawl/nope/location');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('a person with a name sees only the crawl and Join', async () => {
  const app = await renderApp(`${base}/who?fixture=named`);
  expect(await screen.findByText("You'll join as Ana.")).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Join the crawl' })).toBeTruthy();
  expect(screen.queryByLabelText('Your name')).toBeNull();
  expect(screen.queryByText('Join as guest')).toBeNull();
  expect(screen.queryByText('Sign in instead')).toBeNull();
  await fireEvent.press(screen.getByText('Join'));
  expect(app.getPathname()).toBe(`${base}/location`);
});

test('Join shows the scanner and the code', async () => {
  await renderApp('/join');
  expect(screen.getByLabelText('QR scanner')).toBeTruthy();
  expect(screen.getByLabelText('Join code')).toBeTruthy();
});

test('the dev list shows every Who are you? entry without a key error', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  await renderApp('/dev');
  expect(screen.getByText('Who are you?')).toBeTruthy();
  expect(screen.getByText('Who are you? (joining)')).toBeTruthy();
  expect(screen.getByText('Who are you? (joining, has a name)')).toBeTruthy();
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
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
