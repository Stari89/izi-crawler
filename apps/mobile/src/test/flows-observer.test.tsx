import { fireEvent, screen } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, CURRENT_STOP_ID, findCrawl } from '@/sample';

import { renderApp } from './render-app';

const base = `/observe/${ACTIVE_CRAWL_ID}`;
const tabs = ['map', 'stops', 'chat', 'crew'] as const;

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

// The default tab bar labels its buttons like "Stops, tab, 2 of 4".
const tabButton = (label: string) => screen.getByLabelText(label);

test.each(tabs)('the %s tab has nothing that changes the crawl', async (name) => {
  await renderApp(`${base}/${name}`);
  for (const label of [
    'Check in',
    'SOS',
    'Add a stop',
    'Invite',
    'Crawl settings',
    "I'm heading home",
    'Share my location',
  ]) {
    expect(screen.queryByText(label)).toBeNull();
  }
  expect(screen.getByText('observing')).toBeTruthy();
  expect(screen.getByText(crawl.name)).toBeTruthy();
});

test('the observer bar has the four tabs and no middle button', async () => {
  const app = await renderApp(`${base}/map`);
  expect(screen.queryByRole('button', { name: 'Check in' })).toBeNull();
  await fireEvent.press(tabButton('Stops, tab, 2 of 4'));
  expect(app.getPathname()).toBe(`${base}/stops`);
  await fireEvent.press(tabButton('Chat • 3, tab, 3 of 4'));
  expect(app.getPathname()).toBe(`${base}/chat`);
  await fireEvent.press(tabButton('Crew, tab, 4 of 4'));
  expect(app.getPathname()).toBe(`${base}/crew`);
  await fireEvent.press(tabButton('Map, tab, 1 of 4'));
  expect(app.getPathname()).toBe(`${base}/map`);
});

test('the Crew tab has no distance from the observer and no Directions', async () => {
  await renderApp(`${base}/crew`);
  expect(screen.getByText(crawl.crewLine)).toBeTruthy();
  expect(screen.queryByText(crawl.fromYouLine!)).toBeNull();
  expect(screen.queryByText('Directions')).toBeNull();
  expect(screen.getByText(`Members (${crawl.members.length})`)).toBeTruthy();
});

test('the chat shows "Only members can write."', async () => {
  await renderApp(`${base}/chat`);
  expect(screen.getByText('Only members can write.')).toBeTruthy();
  expect(screen.queryByPlaceholderText('Message')).toBeNull();
});

test('a stop opens under /observe and has no "Change venue" or "Undo check-in"', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByText(/2\. Lajbah/));
  expect(app.getPathname()).toBe(`${base}/stop/${CURRENT_STOP_ID}`);
  expect(screen.getByText('Checked in')).toBeTruthy();
  expect(screen.queryByText('Change venue')).toBeNull();
  expect(screen.queryByText('Undo check-in')).toBeNull();
});

test('a check-in line in the chat opens that stop under /observe', async () => {
  const app = await renderApp(`${base}/chat`);
  await fireEvent.press(screen.getByText(/Ana checked the crew in at Lajbah/));
  expect(app.getPathname()).toBe(`${base}/stop/${CURRENT_STOP_ID}`);
});

test.each(['map', 'chat'] as const)(
  'the crew strip on %s opens the observer Stops tab',
  async (name) => {
    const app = await renderApp(`${base}/${name}`);
    await fireEvent.press(screen.getByText(crawl.crewLine));
    expect(app.getPathname()).toBe(`${base}/stops`);
  },
);

test.each(tabs)('no press on the %s tab leads under /crawl', async (name) => {
  const url = `${base}/${name}`;
  await renderApp(url);
  const count = screen.getAllByRole('button').length;
  for (let index = 0; index < count; index++) {
    const app = await renderApp(url);
    await fireEvent.press(screen.getAllByRole('button')[index]!);
    expect(app.getPathname().startsWith('/observe/')).toBe(true);
  }
});

test('/observe/<id> redirects to the Map tab', async () => {
  const app = await renderApp(base);
  expect(app.getPathname()).toBe(`${base}/map`);
});

test('an unknown crawl shows not found, with no way into the member screens', async () => {
  await renderApp('/observe/nope/map');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
  expect(screen.queryByText('Back to Crawls')).toBeNull();
});

test('an unknown stop under /observe shows not found, with no way into the member screens', async () => {
  await renderApp(`${base}/stop/nope`);
  expect(screen.getByText('Stop not found')).toBeTruthy();
  expect(screen.queryByText('Back to Crawls')).toBeNull();
});

// A tab reached through the bar has no crawlId of its own: its content must still show.
test('each observer bar tab shows its content', async () => {
  await renderApp(`${base}/map`);
  await fireEvent.press(tabButton('Stops, tab, 2 of 4'));
  expect(screen.getByText(new RegExp(crawl.stops[0].name))).toBeTruthy();
  await fireEvent.press(tabButton('Chat • 3, tab, 3 of 4'));
  expect(screen.getByText('Only members can write.')).toBeTruthy();
  await fireEvent.press(tabButton('Crew, tab, 4 of 4'));
  expect(screen.getByText(new RegExp(crawl.members[1].name))).toBeTruthy();
});
