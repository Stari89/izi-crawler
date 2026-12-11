import { fireEvent, screen } from 'expo-router/testing-library';

import { ACTIVE_CRAWL_ID, CURRENT_STOP_ID, findCrawl, NEXT_STOP_ID, PAST_CRAWL_ID } from '@/sample';

import { renderApp } from './render-app';

const base = `/crawl/${ACTIVE_CRAWL_ID}`;
const map = `${base}/map`;

const nextStop = findCrawl(ACTIVE_CRAWL_ID)!.stops.find((stop) => stop.id === NEXT_STOP_ID)!;

const tab = (name: string) => screen.getByRole('tab', { name });
const button = (name: string) => screen.getByRole('button', { name });

test('the crawl bar switches between the four tabs', async () => {
  const app = await renderApp(map);
  await fireEvent.press(tab('Stops'));
  expect(app.getPathname()).toBe(`${base}/stops`);
  await fireEvent.press(tab('Chat • 3'));
  expect(app.getPathname()).toBe(`${base}/chat`);
  await fireEvent.press(tab('Crew'));
  expect(app.getPathname()).toBe(`${base}/crew`);
  await fireEvent.press(tab('Map'));
  expect(app.getPathname()).toBe(map);
});

test('Check in opens from the bar, and "Somewhere else" opens Pick a place', async () => {
  const app = await renderApp(map);
  await fireEvent.press(button('Check in'));
  expect(app.getPathname()).toBe(`${base}/check-in`);
  await fireEvent.press(screen.getByText('Somewhere else'));
  expect(app.getPathname()).toBe('/pick-place');
});

test('Check in on the Check in screen goes back to the crawl', async () => {
  const app = await renderApp(`${base}/check-in`);
  await fireEvent.press(button('Check in'));
  expect(app.getPathname()).toBe(map);
});

test('the back button lands on Crawls with nothing behind the crawl', async () => {
  const app = await renderApp(map);
  await fireEvent.press(screen.getByText(/← Friday night/));
  expect(app.getPathname()).toBe('/crawls');
});

test('SOS: pill → hold to send → SOS sent → end SOS', async () => {
  const app = await renderApp(map);
  await fireEvent.press(button('SOS'));
  expect(app.getPathname()).toBe(`${base}/sos`);
  await fireEvent(screen.getByText('Hold to send SOS'), 'longPress');
  expect(app.getPathname()).toBe(`${base}/sos/sent`);
  await fireEvent.press(screen.getByText("I'm fine, end SOS"));
  expect(app.getPathname()).toBe(map);
});

test('SOS sent shows what the others get', async () => {
  const app = await renderApp(`${base}/sos/sent`);
  await fireEvent.press(screen.getByText('See what the others get'));
  expect(app.getPathname()).toBe(`${base}/sos/respond`);
});

test('SOS receiver: On my way becomes Mark as resolved', async () => {
  const app = await renderApp(`${base}/sos/respond`);
  await fireEvent.press(screen.getByText('On my way'));
  await fireEvent.press(screen.getByText('Mark as resolved'));
  expect(app.getPathname()).toBe(map);
});

test('Stops → a stop → Stop screen', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByText(/2\. Lajbah/));
  expect(app.getPathname()).toBe(`${base}/stop/${CURRENT_STOP_ID}`);
  expect(screen.getByText('Change venue')).toBeTruthy();
  expect(screen.getByText('Undo check-in')).toBeTruthy();
});

test('Stops: the next stop has its own Check in', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByLabelText(`Check in at ${nextStop.name}`));
  expect(app.getPathname()).toBe(`${base}/chat`);
});

test('Stops: Add a stop opens Pick a place', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByText('Add a stop'));
  expect(app.getPathname()).toBe('/pick-place');
});

test('Chat: a check-in line opens that stop', async () => {
  const app = await renderApp(`${base}/chat`);
  await fireEvent.press(screen.getByText(/Ana checked the crew in at Lajbah/));
  expect(app.getPathname()).toBe(`${base}/stop/${CURRENT_STOP_ID}`);
});

test.each([
  ['Invite', 'invite'],
  ["I'm heading home", 'heading-home'],
  ['Crawl settings', 'settings'],
])('Crew → %s', async (label, path) => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getByText(label));
  expect(app.getPathname()).toBe(`${base}/${path}`);
});

test('Crew: a member who shares a location can be shown on the Map tab', async () => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getAllByLabelText(/^Show .* on the map$/)[0]!);
  expect(app.getPathname()).toBe(map);
});

test("Heading home: I'm heading home returns to the Crew tab", async () => {
  const app = await renderApp(`${base}/heading-home`);
  await fireEvent.press(screen.getByText("I'm heading home"));
  expect(app.getPathname()).toBe(`${base}/crew`);
});

test('Crew → Settings → End the crawl → Montage → last card → Past crawl', async () => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getByText('Crawl settings'));
  await fireEvent.press(screen.getByText('End the crawl'));
  expect(app.getPathname()).toBe(`${base}/montage`);
  const cards = findCrawl(ACTIVE_CRAWL_ID)?.montage ?? [];
  expect(screen.getByText(cards[0]!.title)).toBeTruthy();
  for (let i = 1; i < cards.length; i++) {
    await fireEvent.press(screen.getByLabelText('Next card'));
  }
  expect(screen.getByText('Share the montage')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Previous card'));
  expect(screen.queryByText('Share the montage')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Next card'));
  await fireEvent.press(screen.getByText('Watch again'));
  expect(screen.getByText(cards[0]!.title)).toBeTruthy();
  for (let i = 1; i < cards.length; i++) {
    await fireEvent.press(screen.getByLabelText('Next card'));
  }
  await fireEvent.press(button('Close'));
  expect(app.getPathname()).toBe(`${base}/past`);
});

test('Past crawl: Watch the montage, and a stop opens Stop', async () => {
  const app = await renderApp(`/crawl/${PAST_CRAWL_ID}/past`);
  const stops = findCrawl(PAST_CRAWL_ID)?.stops ?? [];
  await fireEvent.press(screen.getByText(new RegExp(`2\\. ${stops[1]!.name}`)));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/stop/${stops[1]!.id}`);
  expect(screen.queryByText('Undo check-in')).toBeNull();
});

test('Past crawl: Watch the montage opens the montage', async () => {
  const app = await renderApp(`/crawl/${PAST_CRAWL_ID}/past`);
  await fireEvent.press(screen.getByText('Watch the montage'));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/montage`);
});

test('the crew strip opens the Stops tab', async () => {
  const app = await renderApp(map);
  await fireEvent.press(screen.getByText('Crew is at Lajbah'));
  expect(app.getPathname()).toBe(`${base}/stops`);
});

test('/crawl/<id> redirects to the Map tab', async () => {
  const app = await renderApp(base);
  expect(app.getPathname()).toBe(map);
});

test('Pick a place: choosing goes back', async () => {
  const app = await renderApp(map);
  await fireEvent.press(button('Check in'));
  await fireEvent.press(screen.getByText('Somewhere else'));
  await fireEvent.press(screen.getByText('Use this place'));
  expect(app.getPathname()).toBe(`${base}/check-in`);
});

test.each([
  '/crawl/nope/map',
  '/crawl/nope/check-in',
  `${base}/stop/nope`,
  '/crawl/nope/montage',
  '/crawl/nope/past',
  '/crawl/nope/settings',
  '/crawl/nope/sos',
  '/crawl/nope/sos/sent',
  '/crawl/nope/sos/respond',
  '/crawl/nope/invite',
  '/crawl/nope/heading-home',
])('%s shows not found', async (url) => {
  await renderApp(url);
  expect(screen.getByText(/not found/i)).toBeTruthy();
});
