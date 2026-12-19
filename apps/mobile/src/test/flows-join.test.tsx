import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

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

test('a signed-in user sees only Join', async () => {
  const app = await renderApp(`${base}/who?signedIn=1`);
  expect(screen.getByText('Join')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Join the crawl' })).toBeTruthy();
  expect(screen.queryByText('Join as guest')).toBeNull();
  expect(screen.queryByLabelText('Your name')).toBeNull();
  expect(screen.queryByText('Sign in instead')).toBeNull();
  await fireEvent.press(screen.getByText('Join'));
  expect(app.getPathname()).toBe(`${base}/location`);
});

test('Join shows the scanner and the code', async () => {
  await renderApp('/join');
  expect(screen.getByLabelText('QR scanner')).toBeTruthy();
  expect(screen.getByLabelText('Join code')).toBeTruthy();
});

test('the dev list shows both Who are you? entries without a key error', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  await renderApp('/dev');
  expect(screen.getByText('Who are you?')).toBeTruthy();
  expect(screen.getByText('Who are you? (signed in)')).toBeTruthy();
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

test('Sign in opened from Welcome: Back returns to Welcome', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Sign in'));
  expect(app.getPathname()).toBe('/sign-in');
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(app.getPathname()).toBe('/');
});
