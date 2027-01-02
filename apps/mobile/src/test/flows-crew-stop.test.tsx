import { act, cleanup, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { DatabaseChangingError } from '@/data/app/switching-database';
import { NotInCrawlError } from '@/data/check-ins';
import { resetClock, setClock } from '@/data/clock';
import { resetOnline, setSystemOnline } from '@/data/online';
import { discard } from '@/data/outbox/outbox';
import { imHereToo } from '@/data/stops';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';
import { formatTime } from '@/lib/dates';

import { locationAsks } from './location';
import { renderApp } from './render-app';

// Where the crew is, on every screen that says it, through the routes and against the fake
// server: "I'm here too" on the Stops tab, the crew strip on the Map and Chat tabs, Home's card,
// "With the crew" on the Crew tab and the stops of the Past crawl.

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

// The real one, which a test can make fail once: nothing else makes a write on the device fail.
jest.mock('@/data/outbox/outbox', () => {
  const actual = jest.requireActual<typeof import('@/data/outbox/outbox')>('@/data/outbox/outbox');
  return { ...actual, discard: jest.fn(actual.discard) };
});
jest.mock('@/data/stops', () => {
  const actual = jest.requireActual<typeof import('@/data/stops')>('@/data/stops');
  return { ...actual, imHereToo: jest.fn(actual.imHereToo) };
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
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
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
const HERE_TOO_LIPA = "I'm here too, at Gostilna Lipa";
const MY_WAITING = 'Your check-in is waiting to send';
const WITH_THE_CREW = 'With the crew';
const AT_LIPA = 'Crew is at Gostilna Lipa';
const AT_KLOBUKI = 'Crew is at Pet klobukov';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const db = () => appData().database;
const sync = () =>
  act(async () => {
    await appData().syncNow();
  });
const myId = async () =>
  (await db().get<{ person_id: string }>('SELECT person_id FROM identity'))!.person_id;
const lastSyncAt = async () =>
  (await db().get<{ value: string }>("SELECT value FROM meta WHERE key = 'sync.last_ok_at'"))!
    .value;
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

// Bor checks the crew in, a minute on, and this device hears of it.
async function borChecksIn(crawlId: string, place: typeof LIPA | typeof KLOBUKI) {
  aMinuteLater();
  server.someoneChecksIn(crawlId, 'Bor', place);
  await sync();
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

async function goOffline() {
  await act(async () => setSystemOnline(false));
  server.offline(true);
}
async function goOnline() {
  server.offline(false);
  await act(async () => setSystemOnline(true));
}

// A stop's row opens its Stop screen: a waiting check-in's "Discard" is there, not on the row.
const STOP_SCREEN = /^\/crawl\/[^/]+\/stop\/[^/]+$/;
async function openStop(app: App, place: string) {
  await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${place}, `) }));
  await waitFor(() => expect(app.getPathname()).toMatch(STOP_SCREEN));
  await screen.findByText(/^Checked in · \d+$/);
}
async function backFromStop(app: App) {
  await act(async () => router.back());
  await waitFor(() => expect(app.getPathname()).not.toMatch(STOP_SCREEN));
}

// The crawl as the device holds it now, opened by its address in an app started again.
async function openPast(crawlId: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(`/crawl/${crawlId}/past`);
}

// The rows of the Past crawl's list, from the top: each row's texts.
const pastRows = () =>
  screen.getAllByTestId('numbered-stop').map((row) =>
    within(row)
      .getAllByText(/./)
      .map((node) => node.props.children as string),
  );
const TIME = '\\d\\d:\\d\\d';

describe('"I\'m here too" on the Stops tab', () => {
  it("adds this person to the crew's stop in one tap: no screen between, no second stop, no location", async () => {
    const { app, crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    const row = await screen.findByTestId('stop-current');
    expect(within(row).getByText('Bor')).toBeTruthy();

    aMinuteLater();
    await fireEvent.press(within(row).getByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`);
    expect(screen.queryByRole('button', { name: /here too/ })).toBeNull();
    expect(screen.getByText('Stops · 1')).toBeTruthy();
    expect(locationAsks()).toBe(0);

    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    expect(server.placesOf(crawlId)).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(MY_WAITING)).toBeNull());
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });

  it('works with no connection: the check-in waits, can be discarded on the Stop screen, and is sent later', async () => {
    const { app, crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    await goOffline();

    aMinuteLater();
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByText(MY_WAITING)).toBeTruthy();
    expect(screen.getByText('Bor and You')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /here too/ })).toBeNull();
    expect(server.checkInsOf(crawlId)).toHaveLength(1);

    // Discarded, on the Stop screen, the person is out of the stop again, and the button is back.
    expect(screen.queryByRole('button', { name: /^Discard/ })).toBeNull();
    await openStop(app, 'Gostilna Lipa');
    await fireEvent.press(button('Discard the check-in at Gostilna Lipa'));
    expect(await screen.findByText('Checked in · 1')).toBeTruthy();
    await backFromStop(app);
    expect(await screen.findByRole('button', { name: HERE_TOO_LIPA })).toBeTruthy();
    expect(screen.queryByText('Bor and You')).toBeNull();

    await fireEvent.press(button(HERE_TOO_LIPA));
    expect(await screen.findByText(MY_WAITING)).toBeTruthy();
    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(MY_WAITING)).toBeNull());
    expect(screen.getByText('Bor and You')).toBeTruthy();
  });

  it('twice in a row writes one check-in', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    const { onClick } = (await screen.findByRole('button', { name: HERE_TOO_LIPA })).props as {
      onClick: (event: object) => void;
    };
    aMinuteLater();
    // Two presses before anything is drawn again, as two taps in a row are on a phone.
    await act(() => {
      onClick({});
      onClick({});
    });
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(await heldCheckIns()).toHaveLength(2);
    expect(jest.mocked(imHereToo)).toHaveBeenCalledTimes(1);
  });

  it('is only on the stop the crew is at, and only until this person is in it', async () => {
    const { app, crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await borChecksIn(crawlId, KLOBUKI);
    await tab('Stops');
    await screen.findByTestId('stop-current');
    // Not on the stop the crew has left.
    expect(screen.getAllByRole('button', { name: /here too/ })).toHaveLength(1);
    expect(button("I'm here too, at Pet klobukov")).toBeTruthy();
    // The stop the crew has left has one button, the row itself, which opens the stop.
    expect(within(screen.getByTestId('stop')).getAllByRole('button')).toHaveLength(1);
    expect(
      within(screen.getByTestId('stop')).getByRole('button', { name: /^Gostilna Lipa, / }),
    ).toBeTruthy();

    // A stop this person made has none: they are in it.
    await checkInAt(app, crawlId, 'Zlata riba');
    await waitFor(() =>
      expect(within(screen.getByTestId('stop-current')).getByText('Zlata riba')).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: /here too/ })).toBeNull();
  });

  it('says so, and checks nobody in, when the crew moved on as the button was pressed', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    const stale = (await screen.findByRole('button', { name: HERE_TOO_LIPA })).props as {
      onClick: (event: object) => void;
    };
    // The crew moves on, and the press made on the row as it was lands after.
    aMinuteLater();
    server.someoneChecksIn(crawlId, 'Bor', KLOBUKI);
    await act(async () => {
      await appData().syncNow();
      stale.onClick({});
    });
    expect(await screen.findByTestId('stops-said')).toHaveTextContent(
      'The crew has moved on. You were not checked in.',
    );
    expect(await heldCheckIns()).toHaveLength(2);
    expect(within(screen.getByTestId('stop-current')).getByText('Pet klobukov')).toBeTruthy();

    // The line is about that press: it is gone once the person has been on another tab.
    await tab('Map');
    await tab('Stops');
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });

  it("on a device whose clock is an hour behind the server's, with no connection: in the stop at one press, and it lands when it happened", async () => {
    server.setServerClockOffset(60 * 60_000);
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    await goOffline();
    aMinuteLater();
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    // Bor's check-in has the server's time, an hour after the device's clock: she is in his stop
    // all the same, and the button is gone.
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /here too/ })).toBeNull();

    // The crew moves on before her check-in is sent.
    for (let minute = 0; minute < 10; minute++) aMinuteLater();
    server.someoneChecksIn(crawlId, 'Bor', KLOBUKI);
    for (let minute = 0; minute < 10; minute++) aMinuteLater();
    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(3));
    // Hers is between the two, where it happened: it does not move the crew back.
    const byTime = [...server.checkInsOf(crawlId)].sort((a, b) =>
      a.happenedAt.localeCompare(b.happenedAt),
    );
    expect(byTime.map((one) => one.placeId)).toEqual([LIPA.id, LIPA.id, KLOBUKI.id]);
    await waitFor(() =>
      expect(within(screen.getByTestId('stop-current')).getByText('Pet klobukov')).toBeTruthy(),
    );
    expect(screen.getByText('Stops · 2')).toBeTruthy();
  });

  // The only "Discard" the tab still has is that of a check-in the server refused: a waiting
  // one's is on the Stop screen. So the tab has a refused check-in of hers, with its "Discard",
  // and the stop the crew is at has the button.
  const DISCARD_RIBA = 'Discard the check-in at Zlata riba';
  async function aDiscardAndAButton() {
    const { app, crawlId } = await asMember();
    server.refuseNext('check-in', 'crawl_full');
    await checkInAt(app, crawlId, 'Zlata riba');
    await screen.findByText(/^Not sent:/);
    await borChecksIn(crawlId, LIPA);
    await screen.findByRole('button', { name: HERE_TOO_LIPA });
    expect(button(DISCARD_RIBA)).toBeTruthy();
    jest.mocked(imHereToo).mockClear();
  }

  it('one line for the tab: "Discard" takes away what "I\'m here too" said', async () => {
    await aDiscardAndAButton();
    jest.mocked(imHereToo).mockResolvedValueOnce('moved');
    await fireEvent.press(button(HERE_TOO_LIPA));
    expect(await screen.findByTestId('stops-said')).toHaveTextContent(/The crew has moved on/);
    await fireEvent.press(button(DISCARD_RIBA));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());
    expect(screen.queryByTestId('stops-said')).toBeNull();
    expect(button(HERE_TOO_LIPA)).toBeTruthy();
  });

  it('one line for the tab: "I\'m here too" takes away what "Discard" said', async () => {
    await aDiscardAndAButton();
    jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button(DISCARD_RIBA));
    expect(await screen.findByTestId('stops-said')).toHaveTextContent(
      /Could not discard the check-in: the disk is full/,
    );
    aMinuteLater();
    await fireEvent.press(button(HERE_TOO_LIPA));
    await waitFor(() => expect(screen.queryByRole('button', { name: /here too/ })).toBeNull());
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });

  it('what "Discard" said is gone once the person has been on another tab', async () => {
    await aDiscardAndAButton();
    jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button(DISCARD_RIBA));
    expect(await screen.findByTestId('stops-said')).toBeTruthy();
    await tab('Map');
    await tab('Stops');
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });

  it('a "Discard" and an "I\'m here too" pressed before the screen has drawn again: only the first runs', async () => {
    await aDiscardAndAButton();
    const hereToo = button(HERE_TOO_LIPA).props as { onClick: () => void };
    const discardIt = button(DISCARD_RIBA).props as { onClick: () => void };
    // Both, with no render between.
    await act(async () => {
      discardIt.onClick();
      hereToo.onClick();
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Discard/ })).toBeNull());
    expect(jest.mocked(discard)).toHaveBeenCalledTimes(1);
    expect(jest.mocked(imHereToo)).not.toHaveBeenCalled();
    // Bor's alone: the refused one is gone, and she is not in his stop.
    expect(await heldCheckIns()).toHaveLength(1);
    expect(button(HERE_TOO_LIPA)).toBeTruthy();
  });

  it('on a stop whose place was merged into another: one press, and the place as its check-in has it is sent', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await borChecksIn(crawlId, KLOBUKI);
    await tab('Stops');
    await screen.findByText('Stops · 2');
    // Someone said the second place is the first: one stop, shown as Gostilna Lipa.
    await act(async () => {
      await db().run('UPDATE crawl_places SET same_as = ? WHERE id = ?', [LIPA.id, KLOBUKI.id]);
    });
    await screen.findByText('Stops · 1');
    aMinuteLater();
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(screen.queryByTestId('stops-said')).toBeNull();
    expect((await heldCheckIns()).at(-1)).toMatchObject({ place_id: KLOBUKI.id });
  });

  it('says nothing when the person is no longer in the crawl as the button is pressed', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    jest.mocked(imHereToo).mockRejectedValueOnce(new NotInCrawlError());
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    await waitFor(() => expect(jest.mocked(imHereToo)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button(HERE_TOO_LIPA)).toBeEnabled());
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });

  it('says "Could not check in just now" while the database is changing', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    jest.mocked(imHereToo).mockRejectedValueOnce(new DatabaseChangingError());
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByTestId('stops-said')).toHaveTextContent(
      'Could not check in just now. Try again.',
    );
  });

  it('says "Could not check in" when the device cannot write it, and works on the next press', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await tab('Stops');
    aMinuteLater();
    jest.mocked(imHereToo).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByTestId('stops-said')).toHaveTextContent(
      'Could not check in: the disk is full',
    );
    await fireEvent.press(button(HERE_TOO_LIPA));
    expect(await screen.findByText('Bor and You')).toBeTruthy();
    expect(screen.queryByTestId('stops-said')).toBeNull();
  });
});

describe('the crew strip', () => {
  it('is not there before the first stop, then names the place on Map and Chat, and a tap opens the Stops tab', async () => {
    const { app, crawlId } = await asMember();
    expect(screen.queryByTestId('crew-strip')).toBeNull();
    await tab('Chat');
    expect(screen.queryByTestId('crew-strip')).toBeNull();

    await borChecksIn(crawlId, LIPA);
    // Only the tab in front is read: the strip of the Chat tab, then the Map's.
    for (const name of ['Chat', 'Map']) {
      await tab(name);
      const strip = await screen.findByTestId('crew-strip');
      expect(within(strip).getByText(AT_LIPA)).toBeTruthy();
      expect(within(strip).getByText('0 min')).toBeTruthy();
    }
    // Not on the Stops or the Crew tab.
    for (const name of ['Stops', 'Crew']) {
      await tab(name);
      expect(screen.queryByTestId('crew-strip')).toBeNull();
    }

    await tab('Chat');
    await fireEvent.press(
      within(screen.getByTestId('crew-strip')).getByRole('button', { name: `${AT_LIPA}, 0 min` }),
    );
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`));
  });

  it('follows the crew to the next stop', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    expect(await screen.findByText(AT_LIPA)).toBeTruthy();
    await borChecksIn(crawlId, KLOBUKI);
    expect(await screen.findByText(AT_KLOBUKI)).toBeTruthy();
    expect(screen.queryByText(AT_LIPA)).toBeNull();
  });

  it('says how long the crew has been there', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await screen.findByText(AT_LIPA);
    for (let minute = 0; minute < 35; minute++) aMinuteLater();
    // A tab opened now draws the strip with the time as it is now.
    await tab('Chat');
    expect(await within(screen.getByTestId('crew-strip')).findByText('35 min')).toBeTruthy();
  });

  it('with no connection says how old it is: the last sync, or the stop itself when that is newer', async () => {
    const { app, crawlId } = await asAdmin();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(1));
    // The last sync is a minute after the stop began, so the two times read differently.
    aMinuteLater();
    await act(async () => {
      await appData().syncNow();
    });
    await tab('Map');
    const strip = await screen.findByTestId('crew-strip');
    expect(within(strip).getByText(AT_LIPA)).toBeTruthy();
    expect(within(strip).queryByText(/as of/)).toBeNull();

    const heard = await lastSyncAt();
    await goOffline();
    expect(await within(strip).findByText(`as of ${formatTime(heard)}`)).toBeTruthy();
    expect(within(strip).queryByText(/min$/)).toBeNull();

    // A check-in of the person's own, made since, is newer than anything the sync brought.
    aMinuteLater();
    aMinuteLater();
    await checkInAt(app, crawlId, 'Pet klobukov');
    await tab('Map');
    const arrived = (await db().get<{ happened_at: string }>(
      'SELECT happened_at FROM check_ins WHERE pending_action_id IS NOT NULL',
    ))!.happened_at;
    expect(formatTime(arrived)).not.toBe(formatTime(heard));
    const now = screen.getByTestId('crew-strip');
    expect(within(now).getByText(AT_KLOBUKI)).toBeTruthy();
    expect(within(now).getByText(`as of ${formatTime(arrived)}`)).toBeTruthy();

    // Back online it is sent, and the strip counts the minutes again.
    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));
    await waitFor(() =>
      expect(within(screen.getByTestId('crew-strip')).queryByText(/as of/)).toBeNull(),
    );
    expect(within(screen.getByTestId('crew-strip')).getByText(/^\d+ min$/)).toBeTruthy();
  });

  it('from a fixture keeps the fixture when it opens the Stops tab', async () => {
    const app = await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/map?fixture=stops`);
    const strip = await screen.findByTestId('crew-strip');
    expect(within(strip).getByText('Crew is at Zlata riba')).toBeTruthy();
    expect(within(strip).getByText('12 min')).toBeTruthy();
    await fireEvent.press(within(strip).getByRole('button'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/stops`));
    expect(await screen.findByText('Stops · 3')).toBeTruthy();
    // Ana has not checked in at the stop the crew is at.
    expect(button("I'm here too, at Zlata riba")).toBeTruthy();
  });
});

describe("Home's card", () => {
  it('with no connection says how old its line is, and is plain again with one', async () => {
    const { crawlId } = await asMember();
    await borChecksIn(crawlId, LIPA);
    await fireEvent.press(button('Back'));
    expect(await screen.findByText(AT_LIPA)).toBeTruthy();

    const heard = await lastSyncAt();
    await goOffline();
    expect(await screen.findByText(`${AT_LIPA}, as of ${formatTime(heard)}`)).toBeTruthy();
    await goOnline();
    expect(await screen.findByText(AT_LIPA)).toBeTruthy();
  });

  it('says "No stops yet" with no connection too', async () => {
    await asAdmin();
    await fireEvent.press(button('Back'));
    await goOffline();
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    expect(screen.queryByText(/as of/)).toBeNull();
  });
});

describe('"With the crew" on the Crew tab', () => {
  const memberRow = (name: string) =>
    screen.getAllByTestId('member-row').find((row) => within(row).queryByText(name) !== null)!;
  const isWithTheCrew = (name: string) =>
    within(memberRow(name)).queryByText(WITH_THE_CREW) !== null;

  it("is under whoever has checked in at the stop the crew is at, this person's own unsent check-in included", async () => {
    const { crawlId } = await asMember();
    await tab('Crew');
    await screen.findByText('Members · 2');
    expect(screen.queryByText(WITH_THE_CREW)).toBeNull();

    await borChecksIn(crawlId, LIPA);
    await waitFor(() => expect(isWithTheCrew('Bor')).toBe(true));
    expect(isWithTheCrew('Ana')).toBe(false);

    // Ana adds herself with no connection: on her own device she is with the crew at once.
    await goOffline();
    await tab('Stops');
    aMinuteLater();
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    await screen.findByText(MY_WAITING);
    await tab('Crew');
    await waitFor(() => expect(isWithTheCrew('Ana')).toBe(true));
    expect(isWithTheCrew('Bor')).toBe(true);
    await goOnline();
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(2));

    // The crew moves on with Bor: Ana has not checked in at the new stop.
    await borChecksIn(crawlId, KLOBUKI);
    await waitFor(() => expect(isWithTheCrew('Ana')).toBe(false));
    expect(isWithTheCrew('Bor')).toBe(true);
  });

  it('is on nobody once the one who checked in has left the crawl', async () => {
    const { crawlId } = await asMember();
    const cita = server.someoneChecksIn(crawlId, 'Cita', LIPA);
    expect(cita).toBeTruthy();
    await sync();
    await tab('Crew');
    await screen.findByText('Members · 3');
    await waitFor(() => expect(isWithTheCrew('Cita')).toBe(true));
    const citaId = [...server.persons.entries()].find(([, { name }]) => name === 'Cita')![0];
    server.memberLeaves(crawlId, citaId);
    await sync();
    await screen.findByText('Members · 2');
    expect(screen.queryByText(WITH_THE_CREW)).toBeNull();
  });

  it('in the fixture: on Bor and Cita, who are at Zlata riba, and not on Ana', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=stops`);
    await screen.findByText('Members · 3');
    expect(isWithTheCrew('Bor')).toBe(true);
    expect(isWithTheCrew('Cita')).toBe(true);
    expect(isWithTheCrew('Ana')).toBe(false);
  });

  it('an admin sees it on the rows that open a sheet too, and the row is named with it', async () => {
    const { crawlId } = await asAdmin();
    await borChecksIn(crawlId, LIPA);
    await tab('Crew');
    await screen.findByText('Members · 2');
    await waitFor(() => expect(isWithTheCrew('Bor')).toBe(true));
    expect(isWithTheCrew('Ana')).toBe(false);
    // Bor's row is a button for the admin, and its name says the line too.
    expect(screen.getByRole('button', { name: 'Bor, With the crew' })).toBeTruthy();
  });
});

describe('the Past crawl', () => {
  it('of an ended crawl lists its stops, the oldest first and numbered, with when and how long', async () => {
    const { app, crawlId } = await asMember();
    for (const place of [LIPA, KLOBUKI, LIPA]) await borChecksIn(crawlId, place);
    aMinuteLater();
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));

    await openPast(crawlId);
    expect(await screen.findByText('2 members · 3 stops')).toBeTruthy();
    expect(screen.getByText('Stops')).toBeTruthy();
    const rows = pastRows();
    expect(rows.map(([number, name]) => [number, name])).toEqual([
      ['1', 'Gostilna Lipa'],
      ['2', 'Pet klobukov'],
      ['3', 'Gostilna Lipa'],
    ]);
    for (const [, , detail] of rows) expect(detail).toMatch(new RegExp(`^${TIME} · 1 min$`));
    // Nothing to check in at and nothing to discard: each row is one button, which opens the
    // stop (read-only there: flows-stop.test.tsx).
    expect(screen.queryByRole('button', { name: /here too|Discard/ })).toBeNull();
    expect(within(screen.getByTestId('past-stops')).getAllByRole('button')).toHaveLength(3);
  });

  it('of a crawl the person left shows the stops as they were then, and all of them once it has ended', async () => {
    const { app, crawlId, me } = await asMember();
    await borChecksIn(crawlId, LIPA);
    aMinuteLater();
    server.memberLeaves(crawlId, me);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    // The crew moves on without her.
    await borChecksIn(crawlId, KLOBUKI);

    await openPast(crawlId);
    expect(await screen.findByText('You left this crawl')).toBeTruthy();
    expect(screen.getByText('1 member · 1 stop')).toBeTruthy();
    // The stop she left the crew at has no end she knows of: the time alone.
    expect(pastRows()).toEqual([['1', 'Gostilna Lipa', expect.stringMatching(`^${TIME}$`)]]);
    expect(screen.queryByText('Pet klobukov')).toBeNull();

    // The crawl's end reaches her own feed first, and the rest of the crawl in a request after
    // it, which can fail: until then it is still the crawl as she left it, and the crawl's end
    // is not the end of the last stop she holds.
    aMinuteLater();
    await act(async () => {
      await db().run('UPDATE crawls SET ended_at = ? WHERE id = ?', [
        new Date(Date.now() + 5 * 60_000).toISOString(),
        crawlId,
      ]);
    });
    expect(await db().get('SELECT ended_at FROM crawls WHERE id = ?', [crawlId])).not.toEqual({
      ended_at: null,
    });
    expect(screen.getByText('You left this crawl')).toBeTruthy();
    expect(screen.queryByText('Ended')).toBeNull();
    expect(pastRows()).toEqual([['1', 'Gostilna Lipa', expect.stringMatching(`^${TIME}$`)]]);
    expect(screen.getByText(/The rest arrives when the crawl ends/)).toBeTruthy();
    await act(async () => {
      await db().run('UPDATE crawls SET ended_at = NULL WHERE id = ?', [crawlId]);
    });

    aMinuteLater();
    server.crawlEnds(crawlId);
    await sync();
    expect(await screen.findByText('Ended')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId('numbered-stop')).toHaveLength(2));
    expect(pastRows()).toEqual([
      ['1', 'Gostilna Lipa', expect.stringMatching(`^${TIME} · 2 min$`)],
      ['2', 'Pet klobukov', expect.stringMatching(`^${TIME} · 2 min$`)],
    ]);
  });

  it('of the fixture with stops has each stop with its time and how long the crew stayed', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/past?fixture=past-stops`);
    expect(await screen.findByText('3 members · 3 stops')).toBeTruthy();
    const at = (time: string) => formatTime(`2026-12-18T${time}:00.000Z`);
    expect(pastRows()).toEqual([
      ['1', 'Gostilna Lipa', `${at('19:20')} · 55 min`],
      ['2', 'Pet klobukov', `${at('20:15')} · 1 h 13 min`],
      ['3', 'Zlata riba', `${at('21:28')} · 1 h 37 min`],
    ]);
    // Whoever deleted their data is named nowhere here.
    expect(screen.queryByText(/Someone/)).toBeNull();
  });

  it('of the fixture of a crawl the person left has the stops up to then, the last with no end', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/past?fixture=left-stops`);
    expect(await screen.findByText('You left this crawl')).toBeTruthy();
    expect(screen.getByText('2 members · 2 stops')).toBeTruthy();
    const at = (time: string) => formatTime(`2026-12-18T${time}:00.000Z`);
    expect(pastRows()).toEqual([
      ['1', 'Gostilna Lipa', `${at('19:20')} · 55 min`],
      ['2', 'Pet klobukov', at('20:15')],
    ]);
    expect(screen.queryByText('Zlata riba')).toBeNull();
  });
});
