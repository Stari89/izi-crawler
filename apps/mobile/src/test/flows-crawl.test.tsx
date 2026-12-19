import { fireEvent, screen, testRouter, within } from 'expo-router/testing-library';

import {
  ACTIVE_CRAWL_ID,
  CURRENT_STOP_ID,
  findCrawl,
  NEXT_STOP_ID,
  nearbyVenues,
  PAST_CRAWL_ID,
  PLANNED_CRAWL_ID,
  resetSampleSos,
} from '@/sample';

import { renderApp } from './render-app';

afterEach(resetSampleSos);

const base = `/crawl/${ACTIVE_CRAWL_ID}`;
const map = `${base}/map`;

const nextStop = findCrawl(ACTIVE_CRAWL_ID)!.stops.find((stop) => stop.id === NEXT_STOP_ID)!;

const tab = (name: string) => screen.getByRole('tab', { name });
const button = (name: string) => screen.getByRole('button', { name });

test('the crawl bar switches between the four tabs', async () => {
  const app = await renderApp(map);
  await fireEvent.press(tab('Stops'));
  expect(app.getPathname()).toBe(`${base}/stops`);
  await fireEvent.press(tab('Chat'));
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

test('the back button lands on Crawls with nothing behind the crawl', async () => {
  const app = await renderApp(map);
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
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

test('SOS receiver: On my way becomes Mark as resolved', async () => {
  const app = await renderApp(`${base}/sos/respond`);
  await fireEvent.press(screen.getByText('On my way'));
  await fireEvent.press(screen.getByText('Mark as resolved'));
  expect(app.getPathname()).toBe(map);
});

test('Stops → a stop → Stop screen', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByText('Lajbah'));
  expect(app.getPathname()).toBe(`${base}/stop/${CURRENT_STOP_ID}`);
  expect(screen.getByText('Change venue')).toBeTruthy();
  expect(screen.getByText('Undo check-in')).toBeTruthy();
});

test('Stops: the next stop has its own Check in', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(screen.getByLabelText(`Check in at ${nextStop.name}`));
  // One tap that changes data: it does nothing here, and no screen opens.
  expect(app.getPathname()).toBe(`${base}/stops`);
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
])('Crew → %s', async (label, path) => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getByText(label));
  expect(app.getPathname()).toBe(`${base}/${path}`);
});

test('Crew → the gear opens Crawl settings', async () => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl settings' }));
  expect(app.getPathname()).toBe(`${base}/settings`);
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
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl settings' }));
  await fireEvent.press(screen.getByText('End the crawl'));
  expect(app.getPathname()).toBe(`${base}/montage`);
  const cards = findCrawl(ACTIVE_CRAWL_ID)?.montage ?? [];
  expect(screen.getByText(cards[0]!.title)).toBeTruthy();
  expect(screen.getByText(`1 of ${cards.length}`)).toBeTruthy();
  expect(screen.getByText('Tap for the next card')).toBeTruthy();
  for (let i = 1; i < cards.length; i++) {
    await fireEvent.press(screen.getByLabelText('Next card'));
  }
  expect(screen.queryByText('Tap for the next card')).toBeNull();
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

test('Past crawl: a stop opens Stop', async () => {
  const app = await renderApp(`/crawl/${PAST_CRAWL_ID}/past`);
  const stops = findCrawl(PAST_CRAWL_ID)?.stops ?? [];
  expect(screen.getByText('Ended')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${stops[1]!.name}`) }));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/stop/${stops[1]!.id}`);
  expect(screen.queryByText('Change venue')).toBeNull();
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

test('Invite: back from the Crew tab lands on the Crew tab', async () => {
  const app = await renderApp(`${base}/crew`);
  await fireEvent.press(screen.getByText('Invite'));
  expect(app.getPathname()).toBe(`${base}/invite`);
  await testRouter.back();
  expect(app.getPathname()).toBe(`${base}/crew`);
});

test('Invite: back from a planned crawl lands on the planned crawl, with Crawls behind it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText(findCrawl(PLANNED_CRAWL_ID)!.name));
  await fireEvent.press(screen.getByText('Invite'));
  expect(app.getPathname()).toBe(`/crawl/${PLANNED_CRAWL_ID}/invite`);
  await testRouter.back();
  expect(app.getPathname()).toBe(`/crawl/${PLANNED_CRAWL_ID}/planned`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Past crawl → montage → Close lands on the Past crawl, and back goes to Crawls', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText(findCrawl(PAST_CRAWL_ID)!.name));
  await fireEvent.press(screen.getByText('Watch the montage'));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/montage`);
  await fireEvent.press(button('Close'));
  expect(app.getPathname()).toBe(`/crawl/${PAST_CRAWL_ID}/past`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('End the crawl → montage → Close lands on Past, and back never returns into the crawl', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText('Back to crawl'));
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl settings' }));
  await fireEvent.press(screen.getByText('End the crawl'));
  expect(app.getPathname()).toBe(`${base}/montage`);
  await fireEvent.press(button('Close'));
  expect(app.getPathname()).toBe(`${base}/past`);
  await testRouter.back('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Leave the crawl goes to Crawls with nothing behind it', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByText('Back to crawl'));
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl settings' }));
  await fireEvent.press(screen.getByText('Leave the crawl'));
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('Check in on the Check in screen goes back to where the screen was opened from', async () => {
  const app = await renderApp(`${base}/stops`);
  await fireEvent.press(button('Check in'));
  await fireEvent.press(button('Check in'));
  expect(app.getPathname()).toBe(`${base}/stops`);
});

test('the not-found link leaves nothing behind', async () => {
  const app = await renderApp('/crawl/nope/map');
  await fireEvent.press(screen.getByText('Back to Crawls'));
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
});

test('SOS sent for a crawl without an SOS does not print "undefined"', async () => {
  await renderApp(`/crawl/${PLANNED_CRAWL_ID}/sos/sent`);
  expect(screen.queryByText(/undefined/)).toBeNull();
});

test('SOS sent has no link to the receiver screen', async () => {
  await renderApp(`${base}/sos/sent`);
  expect(screen.queryByText('See what the others get')).toBeNull();
});

test.each([
  ['Can see', 'Route'],
  ['Can do', 'Write in the chat'],
  ['Me', 'Mute notifications'],
])('Crawl settings: the "%s" switch %s moves', async (group, label) => {
  await renderApp(`${base}/settings`);
  if (group !== 'Me')
    await fireEvent.press(screen.getByRole('button', { name: 'Observer permissions' }));
  const before = screen.getByRole('switch', { name: label }).props.accessibilityState.checked;
  await fireEvent.press(screen.getByRole('switch', { name: label }));
  expect(screen.getByRole('switch', { name: label }).props.accessibilityState.checked).toBe(
    !before,
  );
});

test('Crawl settings: the actions are buttons and the name field holds the crawl name', async () => {
  await renderApp(`${base}/settings`);
  expect(screen.getByRole('button', { name: 'Save as a route' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Leave the crawl' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'End the crawl' })).toBeTruthy();
  expect(screen.getByLabelText('Name').props.defaultValue).toBe(findCrawl(ACTIVE_CRAWL_ID)!.name);
});

test('Crew: the "Share my location" switch moves', async () => {
  await renderApp(`${base}/crew`);
  const name = 'Share my location';
  const before = screen.getByRole('switch', { name }).props.accessibilityState.checked;
  await fireEvent.press(screen.getByRole('switch', { name }));
  expect(screen.getByRole('switch', { name }).props.accessibilityState.checked).toBe(!before);
});

test('Location: the "Share my location" switch moves', async () => {
  await renderApp(`${base}/location`);
  await fireEvent.press(screen.getByRole('switch', { name: 'Share my location' }));
  expect(screen.getByRole('switch', { name: 'Share my location' })).toBeChecked();
});

test('Crew: the observers line follows the sample permissions', async () => {
  await renderApp(`${base}/crew`);
  expect(screen.getByText("Crew only. Observers can't see locations right now.")).toBeTruthy();
});

// A tab reached through the bar has no crawlId of its own: its content must still show.
test.each([
  ['from a direct link', map, null],
  ['after opening the crawl from Home', '/crawls', 'Back to crawl'],
])('each bar tab shows its content, %s', async (_name, url, firstPress) => {
  await renderApp(url);
  if (firstPress) await fireEvent.press(screen.getByText(firstPress));
  await fireEvent.press(tab('Stops'));
  expect(screen.getByText('Add a stop')).toBeTruthy();
  await fireEvent.press(tab('Chat'));
  expect(screen.getByText(findCrawl(ACTIVE_CRAWL_ID)!.chat[0].text)).toBeTruthy();
  await fireEvent.press(tab('Crew'));
  expect(screen.getByText("I'm heading home")).toBeTruthy();
});

test('Check in: the first venue is selected and pressing another moves the selection', async () => {
  await renderApp(`${base}/check-in`);
  const rog = screen.getByRole('radio', { name: /Kavarna Rog/ });
  const union = screen.getByRole('radio', { name: /Pivnica Union/ });
  expect(rog).toBeSelected();
  expect(union).not.toBeSelected();
  await fireEvent.press(union);
  expect(screen.getByRole('radio', { name: /Pivnica Union/ })).toBeSelected();
  expect(screen.getByRole('radio', { name: /Kavarna Rog/ })).not.toBeSelected();
});

test('Check in: a venue row is read with its note and its distance', async () => {
  await renderApp(`${base}/check-in`);
  const venue = nearbyVenues.find((v) => v.name === nextStop.name)!;
  const radio = screen.getByRole('radio', { name: new RegExp(venue.name) });
  const name: string = radio.props.accessibilityLabel;
  expect(name).toContain(venue.name);
  expect(name).toContain('next on the route');
  expect(name).toContain(venue.distance);
});

test('Check in: the next stop and the current stop are marked', async () => {
  await renderApp(`${base}/check-in`);
  const rog = within(screen.getByRole('radio', { name: /Kavarna Rog/ }));
  const lajbah = within(screen.getByRole('radio', { name: /Lajbah/ }));
  expect(rog.getByText('next on the route')).toBeTruthy();
  expect(lajbah.getByText('current stop')).toBeTruthy();
});

test('Pick a place: pressing a venue goes back', async () => {
  const app = await renderApp(`${base}/check-in`);
  await fireEvent.press(screen.getByText('Somewhere else'));
  expect(app.getPathname()).toBe('/pick-place');
  await fireEvent.press(screen.getByRole('button', { name: 'Pivnica Union' }));
  expect(app.getPathname()).toBe(`${base}/check-in`);
});

test('a stop nobody has visited yet has no "Change venue" or "Undo check-in"', async () => {
  await renderApp(`${base}/stop/${NEXT_STOP_ID}`);
  expect(screen.getByText('Not visited yet')).toBeTruthy();
  expect(screen.queryByText('Change venue')).toBeNull();
  expect(screen.queryByText('Undo check-in')).toBeNull();
});
