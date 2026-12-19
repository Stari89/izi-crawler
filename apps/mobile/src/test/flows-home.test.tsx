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

test('Create an account on Welcome opens Sign in with the name field, and the toggle hides it', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Create an account'));
  expect(app.getPathname()).toBe('/sign-in');
  expect(screen.getByPlaceholderText('Name')).toBeTruthy();
  await fireEvent.press(screen.getByRole('link', { name: 'Sign in' }));
  expect(screen.queryByPlaceholderText('Name')).toBeNull();
});

test('Sign in shows Forgot password, Create account does not', async () => {
  await renderApp('/');
  await fireEvent.press(screen.getByText('Sign in'));
  expect(screen.getByText('Forgot password?')).toBeTruthy();
  await fireEvent.press(screen.getByRole('link', { name: 'Create an account' }));
  expect(screen.queryByText('Forgot password?')).toBeNull();
});

test('Sign in on Welcome opens Sign in without the name field', async () => {
  await renderApp('/');
  await fireEvent.press(screen.getByText('Sign in'));
  expect(screen.queryByPlaceholderText('Name')).toBeNull();
  await fireEvent.press(screen.getByText('Create an account'));
  expect(screen.getByPlaceholderText('Name')).toBeTruthy();
});

test('the Welcome screen links to the dev list', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Dev'));
  expect(app.getPathname()).toBe('/dev');
});

test('Continue without an account opens Home with nothing behind it', async () => {
  const app = await renderApp('/');
  await fireEvent.press(screen.getByText('Continue without an account'));
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Welcome shows the name and the tagline', async () => {
  await renderApp('/');
  expect(screen.getByText(/Izi\s*Crawler/)).toBeTruthy();
  expect(screen.getByText('One night, many bars, nobody lost.')).toBeTruthy();
  expect(screen.getByTestId('welcome-glow')).toBeTruthy();
});

test('Sign out goes to Welcome with nothing behind it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByLabelText('Profile'));
  await fireEvent.press(screen.getByText('Sign out'));
  expect(app.getPathname()).toBe('/');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Start the crawl on a planned crawl opens the crawl with only Crawls behind it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText(findCrawl(PLANNED_CRAWL_ID)!.name));
  await fireEvent.press(screen.getByText('Start the crawl'));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/location`);
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/map`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('the Home bar switches tabs and the plus opens the sheet', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('tab', { name: 'Routes' }));
  expect(app.getPathname()).toBe('/routes');
  expect(screen.getByRole('heading', { name: 'Routes' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  expect(app.getPathname()).toBe('/new');
  expect(screen.getByTestId('sheet-handle')).toBeTruthy();
  for (const title of ['Start a crawl', 'Plan a crawl', 'Join a crawl'])
    expect(screen.getByText(title)).toBeTruthy();
});

test('choosing from the plus sheet replaces it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Plan a crawl'));
  expect(app.getPathname()).toBe('/crawl/plan');
});

test('Crawls links: profile', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByLabelText('Profile'));
  expect(app.getPathname()).toBe('/profile');
});

test('the Profile screen links to the dev list', async () => {
  const app = await renderApp('/profile');
  await fireEvent.press(screen.getByRole('link', { name: 'Dev' }));
  expect(app.getPathname()).toBe('/dev');
});

test('the Profile screen shows the sign-in methods and the name hint', async () => {
  await renderApp('/profile');
  expect(screen.getByText('Sign-in methods')).toBeTruthy();
  expect(screen.getByText('Linked')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Link Google' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Link Apple' })).toBeTruthy();
  expect(screen.getByText('The name your crew sees.')).toBeTruthy();
});

test('Profile: the name field takes typed text and the account buttons render', async () => {
  await renderApp('/profile');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Dani');
  expect(screen.getByLabelText('Name').props.value).toBe('Dani');
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Delete account' })).toBeTruthy();
});

test('the dev list links are found by role and name', async () => {
  await renderApp('/dev');
  expect(screen.getByRole('link', { name: 'Who are you?' })).toBeTruthy();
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
