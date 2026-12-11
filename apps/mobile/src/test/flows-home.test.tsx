import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, findCrawl, PAST_CRAWL_ID, PLANNED_CRAWL_ID } from '@/sample';

import { renderApp } from './render-app';

test('Welcome → Sign in → Crawls, and back does not return to Sign in', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Sign in'));
  expect(app.getPathname()).toBe('/sign-in');
  await fireEvent.press(screen.getByText('Continue with Google'));
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Create an account on Welcome opens Sign in, and the toggle shows the name field', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Create an account'));
  expect(app.getPathname()).toBe('/sign-in');
  expect(screen.queryByPlaceholderText('Name')).toBeNull();
  await fireEvent.press(screen.getByText('Create an account'));
  expect(screen.getByPlaceholderText('Name')).toBeTruthy();
});

test('the Home bar switches tabs and the plus opens the sheet', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('tab', { name: 'Routes' }));
  expect(app.getPathname()).toBe('/routes');
  expect(screen.getByRole('heading', { name: 'Routes' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '+' }));
  expect(app.getPathname()).toBe('/new');
});

test('choosing from the plus sheet replaces it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText('+'));
  await fireEvent.press(screen.getByText('Plan a crawl'));
  expect(app.getPathname()).toBe('/crawl/plan');
});

test('Crawls links: profile', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText('Profile'));
  expect(app.getPathname()).toBe('/profile');
});

test('the Profile screen links to the dev list', async () => {
  const app = await renderApp('/profile');
  await fireEvent.press(screen.getByText('Dev'));
  expect(app.getPathname()).toBe('/dev');
});

test('Crawls link: Back to crawl opens the active crawl', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText('Back to crawl'));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/map`);
});

test('Crawls link: a past crawl opens its page', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText(findCrawl(PAST_CRAWL_ID)!.name));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/past`);
});

test('Crawls link: a planned crawl opens its page', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText(findCrawl(PLANNED_CRAWL_ID)!.name));
  expect(app.getPathname()).toBe(`/crawl/${PLANNED_CRAWL_ID}/planned`);
});
