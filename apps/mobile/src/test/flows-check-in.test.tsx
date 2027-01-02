import { act, cleanup, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { DatabaseChangingError } from '@/data/app/switching-database';
import { checkIn } from '@/data/check-ins';
import { resetClock, setClock } from '@/data/clock';
import { resetOnline, setSystemOnline } from '@/data/online';
import { CannotDiscardError, discard } from '@/data/outbox/outbox';
import { ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';

import {
  locationAsks,
  locationReads,
  mockLocation,
  mockLocationRead,
  mockLocationRefused,
} from './location';
import { renderApp } from './render-app';

// Checking in, through the routes, against the fake server: Check in, Pick a place and the Stops
// tab of a crawl from the device's database, with and without a connection.

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

// The real ones, which a test can make fail once: nothing else makes a write on the device fail.
jest.mock('@/data/check-ins', () => {
  const actual = jest.requireActual<typeof import('@/data/check-ins')>('@/data/check-ins');
  return { ...actual, checkIn: jest.fn(actual.checkIn) };
});
jest.mock('@/data/outbox/outbox', () => {
  const actual = jest.requireActual<typeof import('@/data/outbox/outbox')>('@/data/outbox/outbox');
  return { ...actual, discard: jest.fn(actual.discard) };
});

const envUrl = process.env.EXPO_PUBLIC_API_URL;
let server: FakeServer;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'http://sync.test';
  server = createFakeServer();
  jest.mocked(createHttpApi).mockReturnValue(server);
  passed = 0;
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
const KLOBUKI = {
  id: '00000000-0000-7000-8000-0000000d0002',
  name: 'Pet klobukov',
  lat: null,
  lng: null,
};
const WAITING = 'Waiting to send';
const MY_WAITING = 'Your check-in is waiting to send';
const ON_ITS_WAY =
  'A try to send it has gone out. It can be discarded only once the server has answered.';
const DISCARD_LIPA = 'Discard the check-in at Gostilna Lipa';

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
// The places of the stops on the screen, from the top.
const STOP_ROW = /^stop(-current)?$/;
const shownStops = (names: string[]) =>
  screen
    .getAllByTestId(STOP_ROW)
    .map((row) => names.find((name) => within(row).queryByText(name) !== null));
// The screens of the root stack, from the bottom.
const rootRoutes = (app: App) =>
  app.getRouterState()?.routes[0]?.state?.routes.map((route) => route.name);
// Two presses before anything is drawn again, as two taps in a row are on a phone. They come
// in as the system's own clicks do (a screen reader's), straight to the pressable: two
// `fireEvent.press` would each draw the screen before the next.
const pressTwice = (name: string) =>
  act(() => {
    const { onClick } = button(name).props as { onClick: (event: object) => void };
    onClick({});
    onClick({});
  });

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

// The crawl's tabs are on top with only Crawls beneath them: the screens that checked in are
// gone from the stack. Stepping back shows it: within the tabs first, then out to Crawls. (The
// tabs' own "Back" says nothing here: it leaves for Crawls whatever is beneath.)
async function expectOnlyCrawlsBeneath(app: App, crawlId: string) {
  expect(rootRoutes(app)).toEqual(['(home)', 'crawl/[crawlId]/(tabs)']);
  await act(async () => router.back());
  await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
  await act(async () => router.back());
  await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  expect(router.canGoBack()).toBe(false);
}

const goOffline = () => act(async () => setSystemOnline(false));
const goOnline = () => act(async () => setSystemOnline(true));

// A stop's row, on the Stops tab or on the Past crawl, opens its Stop screen: a waiting
// check-in's "Discard" is there, not on the row.
const STOP_SCREEN = /^\/crawl\/[^/]+\/stop\/[^/]+$/;
const noDiscard = () => screen.queryByRole('button', { name: /^Discard/ }) === null;
async function openStop(app: App, place: string) {
  await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${place}, `) }));
  await waitFor(() => expect(app.getPathname()).toMatch(STOP_SCREEN));
  await screen.findByText(/^Checked in · \d+$/);
}
const backFromStop = async (app: App) => {
  await act(async () => router.back());
  await waitFor(() => expect(app.getPathname()).not.toMatch(STOP_SCREEN));
};
// The stop went with its only check-in: the Stop screen says so, and its "Back" leaves it. The
// screen's header has a "Back" of its own, drawn before this one.
async function backFromGoneStop(app: App) {
  expect(await screen.findByTestId('stop-gone')).toHaveTextContent('This stop is no longer there.');
  await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
  await waitFor(() => expect(app.getPathname()).not.toMatch(STOP_SCREEN));
}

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
    expect(rootRoutes(app)).toEqual(['(home)', 'crawl/[crawlId]/(tabs)']);
    // Home's card, beneath the crawl, names the crew's stop.
    await fireEvent.press(button('Back'));
    expect(await screen.findByText('Crew is at Gostilna Lipa')).toBeTruthy();
    expect(screen.queryByText('No stops yet')).toBeNull();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    // The file's first test loads every route for the first time, and then waits two hundred
    // turns: more than the default five seconds on CI's runner (it timed out there twice).
  }, 30_000);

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
    // Its "Discard" is on the Stop screen, which the row opens.
    expect(noDiscard()).toBe(true);
    await openStop(app, 'Gostilna Lipa');
    expect(isOff(DISCARD_LIPA)).toBe(false);
    await backFromStop(app);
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
    await openStop(app, 'Gostilna Lipa');
    await fireEvent.press(button(DISCARD_LIPA));
    await backFromGoneStop(app);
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
    const made = new Date().toISOString();
    server.someoneChecksIn(crawlId, 'Bor', LIPA, made);
    server.deliverRaw(crawlId, {
      kind: 'check-in',
      id: '00000000-0000-7000-8000-0000000f0001',
      record: {
        id: '00000000-0000-7000-8000-0000000f0001',
        crawlId,
        placeId: LIPA.id,
        personId: null,
        name: null,
        // A minute after Bor's: the two never fall into one millisecond.
        happenedAt: new Date(Date.parse(made) + 60_000).toISOString(),
      },
    });
    await sync();
    await fireEvent.press(screen.getByRole('tab', { name: 'Stops' }));
    expect(await screen.findByText('Bor and Someone')).toBeTruthy();
    expect(server.checkInsOf(crawlId)).toMatchObject([{ happenedAt: made }]);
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

describe('the Stops tab', () => {
  it('lists the stops newest first', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/stops?fixture=stops`);
    expect(await screen.findByText('Stops · 3')).toBeTruthy();
    expect(shownStops(['Gostilna Lipa', 'Pet klobukov', 'Zlata riba'])).toEqual([
      'Zlata riba',
      'Pet klobukov',
      'Gostilna Lipa',
    ]);
    // Only the newest is where the crew is.
    expect(within(screen.getByTestId('stop-current')).getByText('Zlata riba')).toBeTruthy();
    expect(screen.getAllByTestId('stop')).toHaveLength(2);
  });

  it('"Discard", on the Stop screen, is off, and says why, while a try to send the check-in is out', async () => {
    const { app, crawlId } = await asAdmin();
    // The push leaves and gets no answer, twice: the retries come after 2 and 5 seconds.
    server.failNext('push', new ApiUnreachableError('no answer'));
    server.failNext('push', new ApiUnreachableError('no answer'));
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    // The tab says only that it waits.
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(screen.queryByText(ON_ITS_WAY)).toBeNull();
    expect(noDiscard()).toBe(true);
    await openStop(app, 'Gostilna Lipa');
    expect(await screen.findByText(ON_ITS_WAY)).toBeTruthy();
    expect(isOff(DISCARD_LIPA)).toBe(true);
    await fireEvent.press(button(DISCARD_LIPA));
    await quietMoment();
    expect(discard).not.toHaveBeenCalled();
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);
    expect(await heldCheckIns()).toHaveLength(1);
    expect(server.checkInsOf(crawlId)).toEqual([]);
  });

  it('a check-in that was never sent has "Discard" on, on the Stop screen, and no word of a try', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(noDiscard()).toBe(true);
    await openStop(app, 'Gostilna Lipa');
    expect(screen.queryByText(ON_ITS_WAY)).toBeNull();
    expect(isOff(DISCARD_LIPA)).toBe(false);
  });

  it('says "Your check-in is waiting to send" on a stop someone else made, which itself does not wait', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await goOffline();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await fireEvent.press(await screen.findByRole('button', { name: "I'm here too" }));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));

    const stop = await screen.findByTestId('stop-current');
    expect(await within(stop).findByText(MY_WAITING)).toBeTruthy();
    expect(within(stop).getByText('Bor and You')).toBeTruthy();
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(noDiscard()).toBe(true);

    // Discarding it, on the Stop screen, takes this person out of the stop, and the stop stays.
    await openStop(app, 'Gostilna Lipa');
    expect(isOff(DISCARD_LIPA)).toBe(false);
    await fireEvent.press(button(DISCARD_LIPA));
    await waitFor(() => expect(screen.queryByText(MY_WAITING)).toBeNull());
    expect(screen.getByText('Checked in · 1')).toBeTruthy();
    expect(screen.queryByTestId('stop-gone')).toBeNull();
    await backFromStop(app);
    expect(within(screen.getByTestId('stop-current')).getByText('Bor')).toBeTruthy();
    expect(screen.getByText('Stops · 1')).toBeTruthy();
  });

  it('says "Waiting to send", and not the other line, on a stop this person made', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await goOffline();
    await checkInAt(app, crawlId, 'Pet klobukov');
    const stop = await screen.findByTestId('stop-current');
    expect(within(stop).getByText(WAITING)).toBeTruthy();
    expect(screen.queryByText(MY_WAITING)).toBeNull();
  });

  it('a discard that fails says so, and the check-in stays to be discarded again', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await screen.findByText(WAITING);
    await openStop(app, 'Gostilna Lipa');
    expect(screen.queryByTestId('stop-said')).toBeNull();

    jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button(DISCARD_LIPA));
    expect(await screen.findByTestId('stop-said')).toHaveTextContent(
      'Could not discard the check-in: the disk is full',
    );
    expect(screen.getByText('Checked in · 1')).toBeTruthy();
    expect(isOff(DISCARD_LIPA)).toBe(false);
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);

    // It went out between the drawing and the press.
    jest.mocked(discard).mockRejectedValueOnce(new CannotDiscardError());
    await fireEvent.press(button(DISCARD_LIPA));
    await waitFor(() =>
      expect(screen.getByTestId('stop-said')).toHaveTextContent(
        'The check-in is already on its way to the server and cannot be discarded.',
      ),
    );

    // The next press, which works, takes the line away with the stop.
    await fireEvent.press(button(DISCARD_LIPA));
    await backFromGoneStop(app);
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    expect(screen.queryByTestId('stop-said')).toBeNull();
    expect(screen.queryByTestId('stops-said')).toBeNull();
    expect(await outbox()).toEqual([]);
  });
});

describe('the press that checks in', () => {
  it('twice in a row on "Check in here" writes one check-in and reads the location once', async () => {
    const { app, crawlId } = await asAdmin();
    mockLocation(HERE);
    await fireEvent.press(button('Check in'));
    await fireEvent.changeText(await screen.findByLabelText('Name of the place'), 'Gostilna Lipa');
    await pressTwice('Check in here');
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    await quietMoment();
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(locationAsks()).toBe(1);
    expect(locationReads()).toHaveLength(1);
    expect(await heldCheckIns()).toHaveLength(1);
    expect(server.checkInsOf(crawlId)).toHaveLength(1);
    expect(server.placesOf(crawlId)).toHaveLength(1);
    expect(screen.getByText('Stops · 1')).toBeTruthy();
  });

  it('twice in a row on "I\'m here too" writes one check-in', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await screen.findByRole('button', { name: "I'm here too" });
    await pressTwice("I'm here too");
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    await quietMoment();
    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(await heldCheckIns()).toHaveLength(2);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
  });

  it('says "Finding where you are..." with the field locked while the location is read, and writes nothing if the person goes back meanwhile', async () => {
    const { app, crawlId } = await asAdmin();
    let found!: (position: typeof HERE) => void;
    mockLocationRead(
      'balanced',
      new Promise<typeof HERE>((resolve) => {
        found = resolve;
      }),
    );
    await fireEvent.press(button('Check in'));
    const field = await screen.findByLabelText('Name of the place');
    expect(field.props.editable).not.toBe(false);
    await fireEvent.changeText(field, 'Gostilna Lipa');
    await fireEvent.press(button('Check in here'));

    expect(await screen.findByRole('button', { name: 'Finding where you are...' })).toBeTruthy();
    expect(isOff('Finding where you are...')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Check in here' })).toBeNull();
    expect(screen.getByLabelText('Name of the place').props.editable).toBe(false);
    expect(locationReads()).toHaveLength(1);
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`);

    await act(async () => router.back());
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
    await act(async () => found(HERE));
    await quietMoment();
    expect(checkIn).not.toHaveBeenCalled();
    expect(await heldCheckIns()).toEqual([]);
    expect(await outbox()).toEqual([]);
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`);
    expect(server.checkInsOf(crawlId)).toEqual([]);
  });

  it('checks in with the position once the read in flight answers, if the person stayed', async () => {
    const { app, crawlId } = await asAdmin();
    let found!: (position: typeof HERE) => void;
    mockLocationRead(
      'balanced',
      new Promise<typeof HERE>((resolve) => {
        found = resolve;
      }),
    );
    await fireEvent.press(button('Check in'));
    await fireEvent.changeText(await screen.findByLabelText('Name of the place'), 'Gostilna Lipa');
    await fireEvent.press(button('Check in here'));
    await screen.findByRole('button', { name: 'Finding where you are...' });
    await act(async () => found(HERE));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    await waitFor(() => expect(server.placesOf(crawlId)).toHaveLength(1));
    expect(server.placesOf(crawlId)).toMatchObject([{ lat: HERE.lat, lng: HERE.lng }]);
  });

  it('says "Could not check in" when the device cannot write it, and works on the next press', async () => {
    const { app, crawlId } = await asAdmin();
    await fireEvent.press(button('Check in'));
    await fireEvent.changeText(await screen.findByLabelText('Name of the place'), 'Gostilna Lipa');
    expect(screen.queryByTestId('check-in-said')).toBeNull();

    jest.mocked(checkIn).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button('Check in here'));
    expect(await screen.findByTestId('check-in-said')).toHaveTextContent(
      'Could not check in: the disk is full',
    );
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`);
    expect(isOff('Check in here')).toBe(false);
    expect(screen.getByLabelText('Name of the place').props.editable).not.toBe(false);
    expect(await heldCheckIns()).toEqual([]);

    // The database was changing for another at that moment.
    jest.mocked(checkIn).mockRejectedValueOnce(new DatabaseChangingError());
    await fireEvent.press(button('Check in here'));
    await waitFor(() =>
      expect(screen.getByTestId('check-in-said')).toHaveTextContent(
        'Could not check in just now. Try again.',
      ),
    );
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`);

    await fireEvent.press(button('Check in here'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    expect(await heldCheckIns()).toHaveLength(1);
  });

  it('says "Could not check in" on the list of places too', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await screen.findByRole('button', { name: "I'm here too" });
    jest.mocked(checkIn).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button("I'm here too"));
    expect(await screen.findByTestId('check-in-said')).toHaveTextContent(
      'Could not check in: the disk is full',
    );
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/check-in`);
    expect(isOff("I'm here too")).toBe(false);
  });
});

describe('after a check-in', () => {
  it('from Pick a place, neither it nor Check in is beneath the Stops tab: one step back is Crawls', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await fireEvent.press(await screen.findByRole('link', { name: 'Somewhere else' }));
    await waitFor(() => expect(app.getPathname()).toBe('/pick-place'));
    await fireEvent.changeText(screen.getByLabelText('Name of the place'), 'Pet klobukov');
    await fireEvent.press(button('Check in here'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    expect(await screen.findByText('Stops · 2')).toBeTruthy();

    await expectOnlyCrawlsBeneath(app, crawlId);
  });

  it('from the list of places, Check in is not beneath the Stops tab either', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await fireEvent.press(await screen.findByRole('button', { name: "I'm here too" }));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    await expectOnlyCrawlsBeneath(app, crawlId);
  });
});

describe("Home's card", () => {
  it('names the stop the crew is at now, not an earlier one', async () => {
    await renderApp('/crawls?fixture=stops');
    expect(await screen.findByText('Crew is at Zlata riba')).toBeTruthy();
    expect(screen.queryByText(/Gostilna Lipa|Pet klobukov/)).toBeNull();
  });

  it('follows the crew from one stop to the next', async () => {
    const { app, crawlId } = await asAdmin();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await checkInAt(app, crawlId, 'Pet klobukov');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    await fireEvent.press(button('Back'));
    expect(await screen.findByText('Crew is at Pet klobukov')).toBeTruthy();
    expect(screen.queryByText('Crew is at Gostilna Lipa')).toBeNull();
  });
});

describe('the Past crawl', () => {
  // The crawl as the device holds it now, opened by its address in an app started again.
  async function openPast(crawlId: string) {
    await cleanup();
    await closeSharedAppData();
    return renderApp(`/crawl/${crawlId}/past`);
  }

  it('counts several members and several stops, and the stops alone once nobody is left to count', async () => {
    const { app, crawlId } = await asMember();
    for (const place of [LIPA, KLOBUKI, LIPA]) {
      aMinuteLater();
      server.someoneChecksIn(crawlId, 'Bor', place);
    }
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await openPast(crawlId);
    expect(await screen.findByText('2 members · 3 stops')).toBeTruthy();
    // The stops are listed, and nothing of this person's waits.
    expect(screen.getAllByTestId('numbered-stop')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /^Discard/ })).toBeNull();

    // The crawl's feed has taken everyone out, as when the last member leaves.
    await act(async () => db().run('DELETE FROM crawl_members WHERE crawl_id = ?', [crawlId]));
    expect(await screen.findByText('3 stops')).toBeTruthy();
    expect(screen.queryByText(/member/)).toBeNull();
  });

  it.each([
    ['ended', 'ended_at', 'Ended'],
    ['the person left', 'left_at', 'You left this crawl'],
  ])(
    'of a crawl that %s while a check-in waited shows its stop, waiting, and "Discard" on its Stop screen takes it back',
    async (_what, column, label) => {
      const { app, crawlId } = await asAdmin();
      await goOffline();
      server.offline(true);
      await checkInAt(app, crawlId, 'Gostilna Lipa');
      await screen.findByText(WAITING);
      aMinuteLater();
      await act(async () =>
        db().run(`UPDATE crawls SET ${column} = ? WHERE id = ?`, [
          new Date(Date.now() + 120_000).toISOString(),
          crawlId,
        ]),
      );
      await waitFor(() => expect(app.getPathname()).toBe('/crawls'));

      const past = await openPast(crawlId);
      expect(await screen.findByText(label)).toBeTruthy();
      expect(screen.getByText('1 member · 1 stop')).toBeTruthy();
      const stop = screen.getByTestId('numbered-stop');
      expect(within(stop).getByText('Gostilna Lipa')).toBeTruthy();
      expect(within(stop).getByText(WAITING)).toBeTruthy();
      // The Past crawl has no stop the crew is at, and nothing to check in at.
      expect(screen.queryByTestId(STOP_ROW)).toBeNull();
      expect(screen.queryByRole('button', { name: /here too/ })).toBeNull();
      // The row opens the Stop screen, which has the "Discard" and nothing else to press.
      expect(noDiscard()).toBe(true);
      await openStop(past, 'Gostilna Lipa');
      expect(isOff(DISCARD_LIPA)).toBe(false);
      expect(screen.queryByRole('button', { name: /^Undo|^Change venue$/ })).toBeNull();
      expect(screen.queryByTestId('stop-said')).toBeNull();

      jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
      await fireEvent.press(button(DISCARD_LIPA));
      expect(await screen.findByTestId('stop-said')).toHaveTextContent(
        'Could not discard the check-in: the disk is full',
      );
      expect(screen.getByText('Checked in · 1')).toBeTruthy();
      expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);

      await fireEvent.press(button(DISCARD_LIPA));
      // Its "Back" leads to the Past crawl, which has lost the stop.
      await backFromGoneStop(past);
      expect(past.getPathname()).toBe(`/crawl/${crawlId}/past`);
      expect(await screen.findByText('1 member · No stops')).toBeTruthy();
      expect(screen.queryByTestId('past-stops')).toBeNull();
      expect(screen.queryByTestId('past-said')).toBeNull();
      expect(screen.queryByText(WAITING)).toBeNull();
      expect(await outbox()).toEqual([]);
      expect(await heldCheckIns()).toEqual([]);
      expect(server.checkInsOf(crawlId)).toEqual([]);
    },
  );

  it('a "Discard" of a refused check-in that fails says so on the Past crawl, and the check-in stays to be discarded again', async () => {
    const { app, crawlId } = await asAdmin();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    // The crawl ends, and the device has not heard: the check-in made then is refused.
    await goOffline();
    server.crawlEnds(crawlId);
    aMinuteLater();
    await checkInAt(app, crawlId, 'Pet klobukov');
    await goOnline();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await eventually(async () =>
      expect(await outbox()).toEqual([{ type: 'check-in', status: 'refused' }]),
    );

    await openPast(crawlId);
    expect(await screen.findByText(/^Not sent: /)).toBeTruthy();
    const DISCARD_KLOBUKI = 'Discard the check-in at Pet klobukov';
    expect(isOff(DISCARD_KLOBUKI)).toBe(false);
    expect(screen.queryByTestId('past-said')).toBeNull();

    jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button(DISCARD_KLOBUKI));
    expect(await screen.findByTestId('past-said')).toHaveTextContent(
      'Could not discard the check-in: the disk is full',
    );
    // It is still there, with its reason and a button that is on again.
    expect(screen.getByText(/^Not sent: /)).toBeTruthy();
    expect(isOff(DISCARD_KLOBUKI)).toBe(false);
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'refused' }]);
    expect(screen.getByText('1 member · 1 stop')).toBeTruthy();

    // It went out between the drawing and the press: the other line.
    jest.mocked(discard).mockRejectedValueOnce(new CannotDiscardError());
    await fireEvent.press(button(DISCARD_KLOBUKI));
    await waitFor(() =>
      expect(screen.getByTestId('past-said')).toHaveTextContent(
        'The check-in is already on its way to the server and cannot be discarded.',
      ),
    );

    // The press that works takes the line away with the check-in.
    await fireEvent.press(button(DISCARD_KLOBUKI));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());
    expect(screen.queryByTestId('past-said')).toBeNull();
    expect(noDiscard()).toBe(true);
    expect(await outbox()).toEqual([]);
    expect(screen.getByText('1 member · 1 stop')).toBeTruthy();
    expect(server.checkInsOf(crawlId)).toHaveLength(1);
  });

  it('lists every stop, and says "Waiting to send" only on the one the server does not have, whose Stop screen has the "Discard"', async () => {
    const { app, crawlId } = await asAdmin();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    await goOffline();
    server.offline(true);
    await checkInAt(app, crawlId, 'Pet klobukov');
    await screen.findByText(WAITING);
    await act(async () =>
      db().run('UPDATE crawls SET ended_at = ? WHERE id = ?', [
        new Date(Date.now() + 300_000).toISOString(),
        crawlId,
      ]),
    );
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    const past = await openPast(crawlId);
    expect(await screen.findByText('1 member · 2 stops')).toBeTruthy();
    const [sent, waiting] = screen.getAllByTestId('numbered-stop');
    expect(within(sent!).getByText('Gostilna Lipa')).toBeTruthy();
    expect(within(sent!).queryByText(WAITING)).toBeNull();
    expect(within(waiting!).getByText('Pet klobukov')).toBeTruthy();
    expect(within(waiting!).getByText(WAITING)).toBeTruthy();
    // Neither row has a "Discard": each opens its Stop screen, and only the waiting one's has it.
    expect(noDiscard()).toBe(true);
    await openStop(past, 'Gostilna Lipa');
    expect(noDiscard()).toBe(true);
    await backFromStop(past);
    await openStop(past, 'Pet klobukov');
    expect(isOff('Discard the check-in at Pet klobukov')).toBe(false);
  });
});

describe('a crawl from a fixture', () => {
  it('the Check in screen opened again by its address for another fixture shows that one, both ways', async () => {
    const checkInOf = (fixture: string) =>
      act(async () =>
        router.navigate({
          pathname: '/crawl/[crawlId]/check-in',
          params: { crawlId: FIXTURE_CRAWL_ID, fixture },
        }),
      );
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/check-in?fixture=stops`);
    expect(await screen.findByRole('radio', { name: 'Zlata riba, crew is here' })).toBeTruthy();
    // A crawl with no stop: the name field, not an empty list.
    await checkInOf('in-a-crawl');
    expect(await screen.findByLabelText('Name of the place')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    // And back: the list, not the name field the screen had.
    await checkInOf('stops');
    expect(await screen.findByRole('radio', { name: 'Zlata riba, crew is here' })).toBeTruthy();
    expect(screen.queryByLabelText('Name of the place')).toBeNull();
  });

  it('stays on the fixture from the Stops tab through "Check in" and "Somewhere else" to the new stop', async () => {
    const stopsTab = `/crawl/${FIXTURE_CRAWL_ID}/stops`;
    const app = await renderApp(`${stopsTab}?fixture=stops`);
    expect(await screen.findByText('Stops · 3')).toBeTruthy();

    await fireEvent.press(button('Check in'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/check-in`));
    // The fixture's places: the device's own database holds no such crawl.
    expect(await screen.findByRole('radio', { name: 'Zlata riba, crew is here' })).toBeTruthy();
    expect(screen.queryByText(/not found/i)).toBeNull();

    await fireEvent.press(screen.getByRole('link', { name: 'Somewhere else' }));
    await waitFor(() => expect(app.getPathname()).toBe('/pick-place'));
    const field = await screen.findByLabelText('Name of the place');
    expect(screen.queryByText(/not found/i)).toBeNull();

    await fireEvent.changeText(field, 'Kavarna Rog');
    await fireEvent.press(button('Check in here'));
    await waitFor(() => expect(app.getPathname()).toBe(stopsTab));
    expect(await screen.findByText('Stops · 4')).toBeTruthy();
    expect(within(screen.getByTestId('stop-current')).getByText('Kavarna Rog')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });
});

describe('what is selected on Check in', () => {
  it('does not follow the crew while the screen is open: the press checks in where it was', async () => {
    const { app, crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    aMinuteLater();
    await fireEvent.press(button('Check in'));
    const lipa = await screen.findByRole('radio', { name: 'Gostilna Lipa, crew is here' });
    expect(lipa.props.accessibilityState.checked).toBe(true);
    expect(button("I'm here too")).toBeTruthy();

    // Bor moves the crew on while the list is open.
    aMinuteLater();
    server.someoneChecksIn(crawlId, 'Bor', KLOBUKI);
    await sync();
    const klobuki = await screen.findByRole('radio', { name: 'Pet klobukov, crew is here' });
    expect(klobuki.props.accessibilityState.checked).toBe(false);
    expect(
      screen.getByRole('radio', { name: 'Gostilna Lipa' }).props.accessibilityState.checked,
    ).toBe(true);
    // Lipa is no longer where the crew is: checking in there moves it back.
    expect(screen.queryByRole('button', { name: "I'm here too" })).toBeNull();

    aMinuteLater();
    await fireEvent.press(button('Check in'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(3));
    expect(server.checkInsOf(crawlId).map(({ placeId }) => placeId)).toEqual([
      LIPA.id,
      KLOBUKI.id,
      LIPA.id,
    ]);
    expect(
      within(await screen.findByTestId('stop-current')).getByText('Gostilna Lipa'),
    ).toBeTruthy();
    expect(screen.getByText('Stops · 3')).toBeTruthy();
  });

  it("is the crew's stop as it is when the screen opens", async () => {
    const { crawlId } = await asMember();
    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    aMinuteLater();
    server.someoneChecksIn(crawlId, 'Bor', KLOBUKI);
    await sync();
    await fireEvent.press(button('Check in'));
    const klobuki = await screen.findByRole('radio', { name: 'Pet klobukov, crew is here' });
    expect(klobuki.props.accessibilityState.checked).toBe(true);
    expect(
      screen.getByRole('radio', { name: 'Gostilna Lipa' }).props.accessibilityState.checked,
    ).toBe(false);
  });
});

describe('the first stop being named when someone else checks in first', () => {
  it('keeps the name field and what was typed, and the press checks in at the typed place', async () => {
    const { crawlId } = await asMember();
    mockLocation(HERE);
    await fireEvent.press(button('Check in'));
    await fireEvent.changeText(await screen.findByLabelText('Name of the place'), 'Zlata riba');

    server.someoneChecksIn(crawlId, 'Bor', LIPA);
    await sync();
    await eventually(async () => expect(await heldCheckIns()).toHaveLength(1));
    // No list took the field's place, and the button is the one that was there.
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByLabelText('Name of the place').props.value).toBe('Zlata riba');
    aMinuteLater();
    await fireEvent.press(button('Check in here'));
    const stop = await screen.findByTestId('stop-current');
    expect(within(stop).getByText('Zlata riba')).toBeTruthy();
    expect(screen.getByText('Stops · 2')).toBeTruthy();
  });
});

describe('a typed name of a place the crawl holds but has no stop at', () => {
  it('reads no location: the place of a refused check-in is used as it is', async () => {
    const { app, crawlId } = await asAdmin();
    mockLocation(HERE);
    server.refuseNext('check-in', 'crawl_full');
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await screen.findByText(/^Not sent:/);
    expect(locationAsks()).toBe(1);
    expect(locationReads()).toHaveLength(1);

    // No stop, so no list: the name is typed again, in other capitals.
    await checkInAt(app, crawlId, 'gostilna LIPA');
    expect(locationAsks()).toBe(1);
    expect(locationReads()).toHaveLength(1);
    expect(await db().all('SELECT id FROM crawl_places')).toHaveLength(1);
  });
});
