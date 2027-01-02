import { act, cleanup, waitFor, within } from '@testing-library/react-native';
import { fireEvent, screen } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { resetClock, setClock } from '@/data/clock';
import { resetOnline, setSystemOnline } from '@/data/online';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';

import { locationAsks, mockLocation, mockLocationRefused } from './location';
import { renderApp } from './render-app';

// Checking in, through the routes, against the fake server: Check in, Pick a place and the Stops
// tab of a crawl from the device's database, with and without a connection.

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

const envUrl = process.env.EXPO_PUBLIC_API_URL;
let server: FakeServer;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'http://sync.test';
  server = createFakeServer();
  jest.mocked(createHttpApi).mockReturnValue(server);
});

afterEach(async () => {
  if (envUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = envUrl;
  resetOnline();
  resetClock();
  await closeSharedAppData();
});

// A minute passes, for the device and the server both. Without it two check-ins of a test can
// fall into one millisecond, and their order is then that of their IDs.
let passed = 0;
function aMinuteLater() {
  passed += 60_000;
  const ahead = passed;
  setClock(() => new Date(Date.now() + ahead));
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const isOff = (name: string | RegExp) => button(name).props.accessibilityState.disabled === true;
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const HERE = { lat: 46.0511, lng: 14.5051, accuracyM: 9 };
const LIPA = {
  id: '00000000-0000-7000-8000-0000000d0001',
  name: 'Gostilna Lipa',
  lat: 46.05,
  lng: 14.5,
};
const WAITING = 'Waiting to send';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const db = () => appData().database;
const sync = () => act(async () => appData().requestSync());
const myId = async () =>
  (await db().get<{ person_id: string }>('SELECT person_id FROM identity'))!.person_id;
const outbox = () => db().all<{ type: string; status: string }>('SELECT type, status FROM outbox');
const heldCheckIns = () =>
  db().all<{ place_id: string; pending_action_id: string | null }>(
    'SELECT place_id, pending_action_id FROM check_ins ORDER BY happened_at',
  );

// For what is read from the database: waitFor's own callback cannot await.
async function eventually(check: () => Promise<void> | void) {
  for (let tries = 0; tries < 500; tries++) {
    try {
      await check();
      return;
    } catch {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }
  await check();
}

async function quietMoment() {
  for (let turn = 0; turn < 200; turn++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

type App = Awaited<ReturnType<typeof renderApp>>;

// Ana's own crawl, sent and back on the device. Its map is open.
async function asAdmin(): Promise<{ app: App; crawlId: string }> {
  const app = await renderApp('/crawls');
  await fireEvent.press(await screen.findByText('Start a crawl'));
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  await fireEvent.press(button('Continue'));
  await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  const crawlId = CRAWL_MAP.exec(app.getPathname())![1]!;
  await eventually(async () =>
    expect(
      await db().get('SELECT 1 AS here FROM crawl_details WHERE crawl_id = ?', [crawlId]),
    ).toEqual({ here: 1 }),
  );
  return { app, crawlId };
}

// Ana is a plain member of Bor's crawl: she asked by its link and was let in. Its map is open.
async function asMember(): Promise<{ app: App; crawlId: string; me: string }> {
  const { code, crawlId } = server.crawlOf('Bor');
  const app = await renderApp(`/join/${code}`);
  await fireEvent.press(await screen.findByText('Show the crawl'));
  await fireEvent.changeText(await screen.findByLabelText('Your name'), 'Ana');
  await fireEvent.press(button('Ask to join'));
  await waitFor(() => expect(app.getPathname()).toBe('/join/waiting'));
  const request = [...server.requests.values()].find(({ status }) => status === 'waiting')!;
  server.answerRequest(request.id, 'let-in');
  await sync();
  await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
  return { app, crawlId, me: await myId() };
}

// "Check in" in the bar, a name typed, "Check in here": the crawl's Stops tab follows.
async function checkInAt(app: App, crawlId: string, name: string) {
  aMinuteLater();
  await fireEvent.press(button('Check in'));
  await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`));
  if (screen.queryByLabelText('Name of the place') === null) {
    await fireEvent.press(screen.getByRole('link', { name: 'Somewhere else' }));
    await waitFor(() => expect(app.getPathname()).toBe('/pick-place'));
  }
  await fireEvent.changeText(screen.getByLabelText('Name of the place'), name);
  await fireEvent.press(button('Check in here'));
  await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
}

const goOffline = () => act(async () => setSystemOnline(false));
const goOnline = () => act(async () => setSystemOnline(true));

describe('the first check-in of a crawl', () => {
  it('asks for a name at once, reads the location only after the press, and shows the stop', async () => {
    const { app, crawlId } = await asAdmin();
    mockLocation(HERE);
    await fireEvent.press(button('Check in'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`));
    expect(screen.getByText('Where is the crew?')).toBeTruthy();
    expect(screen.getByText('Checking in moves the whole crew.')).toBeTruthy();
    expect(screen.getByText('The pin goes where you are standing.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Somewhere else' })).toBeNull();
    // Nothing of the sample's venues.
    expect(screen.queryByText(/Nearby/)).toBeNull();
    expect(isOff('Check in here')).toBe(true);
    await quietMoment();
    expect(locationAsks()).toBe(0);

    await fireEvent.changeText(screen.getByLabelText('Name of the place'), '  Gostilna Lipa ');
    expect(isOff('Check in here')).toBe(false);
    await fireEvent.press(button('Check in here'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    expect(locationAsks()).toBe(1);

    expect(await screen.findByText('Gostilna Lipa')).toBeTruthy();
    expect(screen.getByText('Stops · 1')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    expect(
      within(screen.getByTestId('stop-current')).getByText(/^Arrived .* · So far 0 min$/),
    ).toBeTruthy();

    // The server gets it, with the position, and the stop stops waiting.
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    expect(server.placesOf(crawlId)).toMatchObject([
      { name: 'Gostilna Lipa', lat: HERE.lat, lng: HERE.lng },
    ]);
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    expect(screen.queryByText('Discard')).toBeNull();
    await eventually(async () =>
      expect(await heldCheckIns()).toMatchObject([{ pending_action_id: null }]),
    );
    expect(await outbox()).toEqual([]);
    // The screens beneath: back from Stops leaves the crawl, not Check in.
    expect(screen.queryByText('Where is the crew?')).toBeNull();
    // Home's card, beneath the crawl, names the crew's stop.
    await fireEvent.press(button('Back'));
    expect(await screen.findByText('Crew is at Gostilna Lipa')).toBeTruthy();
    expect(screen.queryByText('No stops yet')).toBeNull();
  });

  it('saves the place without a pin when the location is refused', async () => {
    const { app, crawlId } = await asAdmin();
    mockLocationRefused();
    await checkInAt(app, crawlId, 'Pet klobukov');
    expect(locationAsks()).toBe(1);
    await waitFor(() => expect(server.placesOf(crawlId)).toHaveLength(1));
    expect(server.placesOf(crawlId)).toMatchObject([
      { name: 'Pet klobukov', lat: null, lng: null },
    ]);
    // Once refused, the screen says so before the next press, and asks for nothing by itself.
    await fireEvent.press(button('Check in'));
    await fireEvent.press(await screen.findByRole('link', { name: 'Somewhere else' }));
    expect(
      await screen.findByText(
        'The app may not read your location, so the place is saved without a pin.',
      ),
    ).toBeTruthy();
    expect(locationAsks()).toBe(1);
  });
});

describe('checking in with no connection', () => {
  it('shows the stop at once as waiting, and sends it when the connection is back', async () => {
    const { app, crawlId } = await asAdmin();
    mockLocation(HERE);
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');

    const stop = await screen.findByTestId('stop-current');
    expect(within(stop).getByText('Gostilna Lipa')).toBeTruthy();
    expect(within(stop).getByText(WAITING)).toBeTruthy();
    expect(isOff('Discard the check-in at Gostilna Lipa')).toBe(false);
    await quietMoment();
    expect(server.checkInsOf(crawlId)).toEqual([]);
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);

    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    expect(screen.getByText('Gostilna Lipa')).toBeTruthy();
    expect(await outbox()).toEqual([]);
  });

  it('"Discard" takes a waiting check-in back: no stop, and nothing is sent later', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await fireEvent.press(await screen.findByRole('button', { name: /^Discard the check-in/ }));
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    expect(screen.queryByText('Gostilna Lipa')).toBeNull();
    expect(await outbox()).toEqual([]);
    expect(await db().all('SELECT id FROM crawl_places')).toEqual([]);
    await goOnline();
    await sync();
    await quietMoment();
    expect(server.checkInsOf(crawlId)).toEqual([]);
  });

  it('works in a crawl that was itself started with no connection, and both are sent in order', async () => {
    const app = await renderApp('/crawls');
    server.offline(true);
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
    await fireEvent.press(button('Continue'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    const crawlId = CRAWL_MAP.exec(app.getPathname())![1]!;
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect((await outbox()).map((entry) => entry.type)).toEqual([
      'set-name',
      'start-crawl',
      'check-in',
    ]);
    server.offline(false);
    await goOffline();
    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    expect(await outbox()).toEqual([]);
  });
});

describe("another member's check-in", () => {
  it('arrives on the Stops tab, and "I\'m here too" adds this person to the stop with no location read', async () => {
    const { app, crawlId } = await asMember();
    mockLocation(HERE);
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await fireEvent.press(screen.getByRole('tab', { name: 'Stops' }));
    expect(await screen.findByText('Gostilna Lipa')).toBeTruthy();
    expect(screen.getByText('Bor')).toBeTruthy();

    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`));
    const row = await screen.findByRole('radio', { name: 'Gostilna Lipa, crew is here' });
    expect(row.props.accessibilityState.checked).toBe(true);
    expect(screen.queryByLabelText('Name of the place')).toBeNull();
    await fireEvent.press(button("I'm here too"));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    expect(locationAsks()).toBe(0);

    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    expect(server.placesOf(crawlId)).toHaveLength(1);
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(screen.getByText('Stops · 1')).toBeTruthy();

    // Here already: nothing to check in at this place, and no other is chosen.
    await fireEvent.press(button('Check in'));
    const here = await screen.findByRole('radio', { name: 'Gostilna Lipa, You are here' });
    expect(here.props.accessibilityState.disabled).toBe(true);
    expect(isOff('Check in')).toBe(true);
  });

  it('"Somewhere else" names a new place, which becomes the stop the crew is at', async () => {
    const { app, crawlId } = await asMember();
    mockLocation(HERE);
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await checkInAt(app, crawlId, 'Pet klobukov');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    expect(await screen.findByText('Stops · 2')).toBeTruthy();
    expect(within(screen.getByTestId('stop-current')).getByText('Pet klobukov')).toBeTruthy();
    expect(within(screen.getByTestId('stop')).getByText(/^Arrived .* · Stayed /)).toBeTruthy();

    // An earlier place is offered again, and checking in there moves the crew back.
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await fireEvent.press(await screen.findByRole('radio', { name: 'Gostilna Lipa' }));
    await fireEvent.press(button('Check in'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    expect(await screen.findByText('Stops · 3')).toBeTruthy();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(3));
    expect(server.placesOf(crawlId)).toHaveLength(2);
  });

  it('a name the crawl already has a place for makes no second place and reads no location', async () => {
    const { app, crawlId } = await asMember();
    mockLocation(HERE);
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await fireEvent.press(screen.getByRole('tab', { name: 'Stops' }));
    await screen.findByText('Gostilna Lipa');
    await checkInAt(app, crawlId, 'gostilna lipa');
    expect(locationAsks()).toBe(0);
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    expect(server.placesOf(crawlId)).toHaveLength(1);
    expect(await screen.findByText('Stops · 1')).toBeTruthy();
  });

  it('of someone who has deleted their data is drawn as "Someone"', async () => {
    const { crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    server.deliverRaw(crawlId, {
      kind: 'check-in',
      id: '00000000-0000-7000-8000-0000000f0001',
      record: {
        id: '00000000-0000-7000-8000-0000000f0001',
        crawlId,
        placeId: LIPA.id,
        personId: null,
        name: null,
        happenedAt: new Date().toISOString(),
      },
    });
    await sync();
    await fireEvent.press(screen.getByRole('tab', { name: 'Stops' }));
    expect(await screen.findByText(/^(Bor and Someone|Someone and Bor)$/)).toBeTruthy();
  });
});

describe('a check-in the server does not take', () => {
  it('stays with the reason until it is discarded, and is no stop', async () => {
    const { app, crawlId } = await asAdmin();
    server.refuseNext('check-in', 'crawl_full');
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    expect(await screen.findByText('Not sent: This crawl has too many check-ins')).toBeTruthy();
    expect(screen.getByText('No stops yet')).toBeTruthy();
    expect(screen.queryByTestId('stop-current')).toBeNull();
    // The place is not offered as one the crawl has been at.
    await fireEvent.press(button('Check in'));
    expect(await screen.findByLabelText('Name of the place')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('"Discard" removes it from the device', async () => {
    const { app, crawlId } = await asAdmin();
    server.refuseNext('check-in', 'crawl_full');
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await screen.findByText(/^Not sent:/);
    await fireEvent.press(button('Discard the check-in at Gostilna Lipa'));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());
    expect(screen.getByText('No stops yet')).toBeTruthy();
    expect(await outbox()).toEqual([]);
    expect(await heldCheckIns()).toEqual([]);
  });
});

describe('a member who is removed while a check-in waits', () => {
  it('loses the check-in with the crawl: nothing waits, and nothing is sent', async () => {
    const { app, crawlId, me } = await asMember();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);

    server.memberRemoved(crawlId, me);
    await goOnline();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('You were removed from this crawl')).toBeTruthy();
    await eventually(async () => expect(await outbox()).toEqual([]));
    expect(await heldCheckIns()).toEqual([]);
    expect(await db().all('SELECT id FROM crawl_places')).toEqual([]);
    expect(server.checkInsOf(crawlId)).toEqual([]);
  });
});

describe('the check-in screens of a crawl the person is not in', () => {
  it('Check in of an ended crawl leads to its Past crawl', async () => {
    const { crawlId } = await asAdmin();
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Check in' })).toBeNull());
    await cleanup();
    await closeSharedAppData();
    const app = await renderApp(`/crawl/${crawlId}/check-in`);
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/past`));
  });

  it('a check-in made after an end the device had not heard of is refused, and its Past crawl has the "Discard"', async () => {
    const { app, crawlId } = await asAdmin();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    await goOffline();
    server.crawlEnds(crawlId);
    aMinuteLater();
    await checkInAt(app, crawlId, 'Pet klobukov');
    expect(await screen.findAllByText(WAITING)).toHaveLength(1);

    await goOnline();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await eventually(async () =>
      expect(await outbox()).toEqual([{ type: 'check-in', status: 'refused' }]),
    );
    await cleanup();
    await closeSharedAppData();
    await renderApp(`/crawl/${crawlId}/past`);
    // The one stop the crawl had, and the check-in that never got into it.
    expect(await screen.findByText('1 member · 1 stop')).toBeTruthy();
    expect(screen.getByText(/^Not sent: /)).toBeTruthy();
    await fireEvent.press(button('Discard the check-in at Pet klobukov'));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());
    expect(await outbox()).toEqual([]);
    expect(screen.getByText('1 member · 1 stop')).toBeTruthy();
    expect(server.checkInsOf(crawlId)).toHaveLength(1);
  });

  it('Pick a place of a crawl the device does not hold says so', async () => {
    await renderApp('/pick-place?crawlId=00000000-0000-7000-8000-00000000aaaa');
    expect(await screen.findByText(/not found/i)).toBeTruthy();
    expect(screen.queryByLabelText('Name of the place')).toBeNull();
  });
});
