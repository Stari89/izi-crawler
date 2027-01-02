import { act, cleanup, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { resetClock, setClock } from '@/data/clock';
import { resetOnline, setSystemOnline } from '@/data/online';
import { discard } from '@/data/outbox/outbox';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID, fixtureCheckInId } from '@/dev/fixture-ids';

import { locationAsks } from './location';
import { renderApp } from './render-app';

// The Stop screen and "Change venue" of a crawl from the device's database, through the routes
// and against the fake server: who checked in, "Undo" on a person's row, "Change venue", and
// "Discard" for a check-in that has not been sent.

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

// The real one, which a test can make fail once: nothing else makes a write on the device fail.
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
const noButton = (name: string | RegExp) => screen.queryByRole('button', { name }) === null;
const isOff = (name: string | RegExp) => button(name).props.accessibilityState.disabled === true;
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
type Place = typeof LIPA | typeof KLOBUKI;

const TIME = '\\d\\d:\\d\\d';
const SO_FAR = new RegExp(`^Arrived ${TIME} · So far \\d+ min$`);
const STAYED = new RegExp(`^Arrived ${TIME} · Stayed \\d+ min$`);
const ARRIVED_ONLY = new RegExp(`^Arrived ${TIME}$`);
const GONE = 'This stop is no longer there.';
const NEEDS_CONNECTION = 'Needs a connection';
const UNREACHED =
  'Could not reach the server. If it got through all the same, the stop shows it when you are back online.';
const WAITING = 'Waiting to send';
const MY_WAITING = 'Your check-in is waiting to send';
const ON_ITS_WAY =
  'A try to send it has gone out. It can be discarded only once the server has answered.';
const DISCARD_LIPA = 'Discard the check-in at Gostilna Lipa';
const HERE_TOO_LIPA = "I'm here too, at Gostilna Lipa";
// "Undo" on a person's row. The button under the question is "Undo check-in".
const ROW_UNDO = /^Undo .+ check-in$/;
const UNDO_BORS = "Undo Bor's check-in";
const UNDO_MINE = 'Undo your check-in';
const CONFIRM_UNDO = 'Undo check-in';
const CHANGE_VENUE = 'Change venue';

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
const outbox = () => db().all<{ type: string; status: string }>('SELECT type, status FROM outbox');
const heldCheckIns = () =>
  db().all<{ id: string; place_id: string; pending_action_id: string | null }>(
    'SELECT id, place_id, pending_action_id FROM check_ins ORDER BY happened_at',
  );
const heldIds = async () => (await heldCheckIns()).map((one) => one.id);
const callsOf = (call: string) => server.calls.filter((made) => made.call === call);
const personNamed = (name: string) =>
  [...server.persons.entries()].find(([, person]) => person.name === name)![0];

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

// Long enough for anything that needs no timer to have happened.
async function quietMoment() {
  for (let turn = 0; turn < 200; turn++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// Two presses before anything is drawn again, as two taps in a row are on a phone. They come
// in as the system's own clicks do, straight to the pressable: two `fireEvent.press` would each
// draw the screen before the next.
const pressTwice = (name: string) =>
  act(() => {
    const { onClick } = button(name).props as { onClick: (event: object) => void };
    onClick({});
    onClick({});
  });

type App = Awaited<ReturnType<typeof renderApp>>;

// Ana's own crawl, sent and back on the device: she is its admin. Its map is open.
async function asAdmin(): Promise<{ app: App; crawlId: string; me: string }> {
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
  return { app, crawlId, me: await myId() };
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

// Someone of this name checks in, a minute on. The device hears of it at the next sync.
function checksIn(crawlId: string, name: string, place: Place): string {
  aMinuteLater();
  return server.someoneChecksIn(crawlId, name, place);
}

// A check-in of someone who has deleted their data since, a minute on: nobody's.
function nobodyChecksIn(crawlId: string, place: Place): string {
  aMinuteLater();
  const id = '00000000-0000-7000-8000-0000000f0001';
  server.deliverRaw(crawlId, {
    kind: 'check-in',
    id,
    record: {
      id,
      crawlId,
      placeId: place.id,
      personId: null,
      name: null,
      happenedAt: new Date(Date.now() + passed).toISOString(),
    },
  });
  return id;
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

// "I'm here too" on the Stops tab, and the check-in has reached the server.
async function hereToo(crawlId: string) {
  aMinuteLater();
  const before = server.checkInsOf(crawlId).length;
  await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
  await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(before + 1));
  await waitFor(() => expect(screen.queryByText(MY_WAITING)).toBeNull());
}

async function goOffline() {
  await act(async () => setSystemOnline(false));
  server.offline(true);
}

const stopPath = (crawlId: string, checkInId: string) => `/crawl/${crawlId}/stop/${checkInId}`;
const venuePath = (crawlId: string, checkInId: string) => `${stopPath(crawlId, checkInId)}/venue`;
const stopsPath = (crawlId: string) => `/crawl/${crawlId}/stops`;

// The row of the place, on the Stops tab or on the Past crawl, opens its Stop screen. A screen
// beneath the one on top is hidden from the queries, as it is from a screen reader.
async function openStop(app: App, place: string) {
  await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${place}, `) }));
  await waitFor(() => expect(app.getPathname()).toMatch(/\/stop\/[^/]+$/));
  await screen.findByText(/^Checked in · \d+$/);
}

// "Change venue" on the Stop screen that is open.
async function openVenue(app: App, place: string) {
  await fireEvent.press(button(CHANGE_VENUE));
  await waitFor(() => expect(app.getPathname()).toMatch(/\/venue$/));
  await screen.findByText(`Where was the crew, if not at ${place}?`);
}

// The people of the Stop screen, from the top: who, and what they did ("Bor: Here too"), with
// how many check-ins where the stop holds more than one of theirs ("Bor: Here too, 2 check-ins").
const PEOPLE = ['Ana', 'Bor', 'Cita', 'You', 'Someone'];
const WHAT = new RegExp(`^(Checked the crew in|Here too) · ${TIME}(?: · (\\d+ check-ins))?$`);
const people = () =>
  screen.getAllByTestId('stop-person').map((row) => {
    const who = PEOPLE.find((name) => within(row).queryByText(name) !== null);
    const [, what, twice] = WHAT.exec(within(row).getByText(WHAT).props.children as string)!;
    return `${who}: ${what}${twice === undefined ? '' : `, ${twice}`}`;
  });
// The rows that have an "Undo", by the button's own name.
const undoButtons = () =>
  screen.queryAllByRole('button', { name: ROW_UNDO }).map((one) => one.props.accessibilityLabel);
// The place the Stop screen is of, wherever the screen names it (its title at least).
const shownPlace = (name: string) => screen.queryAllByText(name).length > 0;
const stopSaid = () => screen.queryByTestId('stop-said');
const venueSaid = () => screen.queryByTestId('venue-said');

// The Stop screen's own "Back", where the stop is gone: the header has one too, drawn first.
async function backFromGoneStop() {
  expect(await screen.findByTestId('stop-gone')).toHaveTextContent(GONE);
  await fireEvent.press(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
}

// Ana's crawl with Bor and Cita at Gostilna Lipa, Bor first. Ana is the admin and has not
// checked in. The Stop screen is open.
async function adminOnBorsStop() {
  const crew = await asAdmin();
  const bors = checksIn(crew.crawlId, 'Bor', LIPA);
  const citas = checksIn(crew.crawlId, 'Cita', LIPA);
  await sync();
  await tab('Stops');
  await openStop(crew.app, 'Gostilna Lipa');
  return { ...crew, bors, citas, bor: personNamed('Bor') };
}

// Bor is an admin too, and Ana has stepped down: the server knows, her device does not.
function steppedDownUnheard(crawlId: string, me: string, bor: string) {
  server.memberMadeAdmin(crawlId, bor);
  server.memberSteppedDown(crawlId, me);
}

describe('opening a stop', () => {
  it('from its row on the Stops tab shows the place, the times and who checked in, and checks nobody in', async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Cita', LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    expect(app.getPathname()).toBe(stopPath(crawlId, bors));

    expect(shownPlace('Gostilna Lipa')).toBe(true);
    expect(screen.getByText(SO_FAR)).toBeTruthy();
    expect(screen.getByText('Checked in · 2')).toBeTruthy();
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too']);
    // Nothing of the tab beneath, and nothing to check in with here.
    expect(noButton(/here too/)).toBe(true);
    expect(screen.queryByText('Stops · 1')).toBeNull();

    // Looking is not checking in.
    await quietMoment();
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
    expect(await heldCheckIns()).toHaveLength(2);
    expect(await outbox()).toEqual([]);
    expect(callsOf('undoCheckIn')).toEqual([]);
    expect(callsOf('changeVenue')).toEqual([]);
    expect(locationAsks()).toBe(0);
    // The file's first test loads every route for the first time.
  }, 30_000);

  it('"I\'m here too" on the row still checks in, and does not open the stop; then the stop has each person once', async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Cita', LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    expect(app.getPathname()).toBe(stopsPath(crawlId));
    expect(await screen.findByText('Bor and 2 more')).toBeTruthy();
    expect(server.checkInsOf(crawlId)).toHaveLength(3);

    await openStop(app, 'Gostilna Lipa');
    // The address names the stop by its first check-in, which is Bor's.
    expect(app.getPathname()).toBe(stopPath(crawlId, bors));
    expect(screen.getByText('Checked in · 3')).toBeTruthy();
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too', 'You: Here too']);
    expect(server.checkInsOf(crawlId)).toHaveLength(3);
  });

  it('a stop the crew has left says how long it stayed', async () => {
    const { app, crawlId } = await asMember();
    checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Bor', KLOBUKI);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    expect(screen.getByText(STAYED)).toBeTruthy();
    expect(screen.queryByText(SO_FAR)).toBeNull();
  });

  it('of a crawl the device does not hold says "not found"', async () => {
    await renderApp(stopPath('00000000-0000-7000-8000-00000000aaaa', fixtureCheckInId(1)));
    expect(await screen.findByText(/not found/i)).toBeTruthy();
    expect(screen.queryByTestId('stop-person')).toBeNull();
  });

  it('of a check-in the crawl does not have says the stop is not there, and "Back" leads to the Stops tab', async () => {
    const { app, crawlId } = await asMember();
    checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await screen.findByText('Stops · 1');
    await act(async () => router.push(stopPath(crawlId, fixtureCheckInId(1)) as never));
    await backFromGoneStop();
    await waitFor(() => expect(app.getPathname()).toBe(stopsPath(crawlId)));
    expect(await screen.findByText('Stops · 1')).toBeTruthy();
  });
});

describe('what a person may do on a stop', () => {
  it('a plain member has "Undo" only on their own row, and "Change venue" only on a stop they made', async () => {
    const { app, crawlId } = await asMember();
    checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Cita', LIPA);
    nobodyChecksIn(crawlId, LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    await openStop(app, 'Gostilna Lipa');
    expect(people()).toEqual([
      'Bor: Checked the crew in',
      'Cita: Here too',
      'Someone: Here too',
      'You: Here too',
    ]);
    expect(undoButtons()).toEqual([UNDO_MINE]);
    expect(noButton(CHANGE_VENUE)).toBe(true);

    // A stop she made herself: its venue is hers to change.
    await act(async () => router.back());
    await checkInAt(app, crawlId, 'Pet klobukov');
    await waitFor(() => expect(server.checkInsOf(crawlId)).toHaveLength(4));
    await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
    await openStop(app, 'Pet klobukov');
    expect(people()).toEqual(['You: Checked the crew in']);
    expect(undoButtons()).toEqual([UNDO_MINE]);
    expect(isOff(CHANGE_VENUE)).toBe(false);
  });

  it('an admin has "Change venue", and "Undo" on every row, that of someone who deleted their data too', async () => {
    const { app, crawlId } = await asAdmin();
    checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Cita', LIPA);
    nobodyChecksIn(crawlId, LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too', 'Someone: Here too']);
    expect(undoButtons()).toEqual([UNDO_BORS, "Undo Cita's check-in", 'Undo this check-in']);
    expect(isOff(CHANGE_VENUE)).toBe(false);

    // Nobody's check-in is asked about as that: no name is made up for it.
    await fireEvent.press(button('Undo this check-in'));
    const question = screen.getByTestId('undo-question');
    expect(within(question).getByText('Undo this check-in?')).toBeTruthy();
    expect(within(question).getByText('It cannot be brought back.')).toBeTruthy();
    await fireEvent.press(button('Cancel'));
    expect(screen.queryByTestId('undo-question')).toBeNull();
    expect(callsOf('undoCheckIn')).toEqual([]);
  });

  it('follows the role while the screen is open: made an admin, then a plain member again', async () => {
    const { app, crawlId, me } = await asMember();
    checksIn(crawlId, 'Bor', LIPA);
    checksIn(crawlId, 'Cita', LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    expect(undoButtons()).toEqual([]);
    expect(noButton(CHANGE_VENUE)).toBe(true);

    server.memberMadeAdmin(crawlId, me);
    await sync();
    await waitFor(() => expect(undoButtons()).toEqual([UNDO_BORS, "Undo Cita's check-in"]));
    expect(isOff(CHANGE_VENUE)).toBe(false);

    // The question that is open goes with the right to ask it.
    await fireEvent.press(button(UNDO_BORS));
    expect(screen.getByTestId('undo-question')).toBeTruthy();
    server.memberSteppedDown(crawlId, me);
    await sync();
    await waitFor(() => expect(screen.queryByTestId('undo-question')).toBeNull());
    expect(undoButtons()).toEqual([]);
    expect(noButton(CHANGE_VENUE)).toBe(true);
    expect(noButton(CONFIRM_UNDO)).toBe(true);
    expect(callsOf('undoCheckIn')).toEqual([]);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
  });
});

describe('"Undo"', () => {
  it('asks first, in the row, and "Cancel" asks the server nothing', async () => {
    const { app, crawlId } = await asAdmin();
    checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    await openStop(app, 'Gostilna Lipa');
    expect(undoButtons()).toEqual([UNDO_BORS, UNDO_MINE]);

    await fireEvent.press(button(UNDO_BORS));
    const question = screen.getByTestId('undo-question');
    expect(within(question).getByText("Undo Bor's check-in?")).toBeTruthy();
    expect(
      within(question).getByText('It cannot be brought back. They can check in again.'),
    ).toBeTruthy();
    // The question takes the place of the row's button; the other row keeps its own.
    expect(undoButtons()).toEqual([UNDO_MINE]);
    await fireEvent.press(button('Cancel'));
    expect(screen.queryByTestId('undo-question')).toBeNull();
    expect(undoButtons()).toEqual([UNDO_BORS, UNDO_MINE]);

    await fireEvent.press(button(UNDO_MINE));
    expect(
      within(screen.getByTestId('undo-question')).getByText('Undo your check-in?'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('undo-question')).getByText(
        'It cannot be brought back. You can check in again.',
      ),
    ).toBeTruthy();
    await fireEvent.press(button('Cancel'));

    await quietMoment();
    expect(callsOf('undoCheckIn')).toEqual([]);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
    expect(people()).toEqual(['Bor: Checked the crew in', 'You: Here too']);
  });

  it("confirmed, takes the person's row away, on the server and on the device, and the stop stays", async () => {
    const { app, crawlId, bors, citas } = await adminOnBorsStop();
    await fireEvent.press(button("Undo Cita's check-in"));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    expect(screen.getByText('Checked in · 1')).toBeTruthy();
    expect(screen.queryByTestId('undo-question')).toBeNull();
    expect(stopSaid()).toBeNull();
    expect(app.getPathname()).toBe(stopPath(crawlId, bors));

    expect(callsOf('undoCheckIn')).toEqual([
      { call: 'undoCheckIn', body: { crawlId, checkInId: citas } },
    ]);
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
    expect(await heldIds()).toEqual([bors]);
  });

  it("a member undoes their own check-in, and is out of the stop: the tab's button is back", async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    await openStop(app, 'Gostilna Lipa');
    await fireEvent.press(button(UNDO_MINE));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
    expect(await heldIds()).toEqual([bors]);
    await act(async () => router.back());
    expect(await screen.findByRole('button', { name: HERE_TOO_LIPA })).toBeTruthy();
  });

  it('of the only check-in of the stop: the stop is no longer there, and "Back" leads to the Stops tab', async () => {
    const { app, crawlId } = await asAdmin();
    checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    await fireEvent.press(button(UNDO_BORS));
    await fireEvent.press(button(CONFIRM_UNDO));
    await backFromGoneStop();
    await waitFor(() => expect(app.getPathname()).toBe(stopsPath(crawlId)));
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    expect(server.checkInsOf(crawlId)).toEqual([]);
    expect(await heldCheckIns()).toEqual([]);
  });

  it('two presses before the button is off are one call', async () => {
    const { crawlId, bors } = await adminOnBorsStop();
    await fireEvent.press(button("Undo Cita's check-in"));
    await pressTwice(CONFIRM_UNDO);
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    await quietMoment();
    expect(callsOf('undoCheckIn')).toHaveLength(1);
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
    expect(stopSaid()).toBeNull();
  });

  it('done, and the sync could not bring it yet: the screen says so', async () => {
    const { crawlId, bors } = await adminOnBorsStop();
    await fireEvent.press(button("Undo Cita's check-in"));
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() =>
      expect(stopSaid()).toHaveTextContent(
        'The check-in was undone. It shows here after the next sync.',
      ),
    );
    expect(screen.queryByTestId('undo-question')).toBeNull();
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
    // The next sync brings it.
    await sync();
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
  });

  it('someone undid it a moment before: "undone already", and the row goes', async () => {
    const { crawlId, bors, citas } = await adminOnBorsStop();
    await fireEvent.press(button("Undo Cita's check-in"));
    server.checkInUndone(citas);
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(stopSaid()).toHaveTextContent('That check-in was undone already.'));
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    expect(callsOf('undoCheckIn')).toHaveLength(1);
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
  });

  it('the person stopped being an admin a moment before: told why, and nothing is undone', async () => {
    const { crawlId, me, bor } = await adminOnBorsStop();
    await fireEvent.press(button(UNDO_BORS));
    steppedDownUnheard(crawlId, me, bor);
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() =>
      expect(stopSaid()).toHaveTextContent(
        'Only whoever checked in, or an admin, can undo a check-in.',
      ),
    );
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
    // The sync that followed brought why: nothing here is hers to undo.
    await waitFor(() => expect(undoButtons()).toEqual([]));
    expect(noButton(CHANGE_VENUE)).toBe(true);
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too']);
  });

  it('the crawl ended a moment before: everything of it closes to Crawls', async () => {
    const { app, crawlId } = await adminOnBorsStop();
    await fireEvent.press(button(UNDO_BORS));
    server.crawlEnds(crawlId);
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
  });

  it('the crawl changed under the call: "try again", and the row has its button back', async () => {
    const { crawlId } = await adminOnBorsStop();
    await fireEvent.press(button(UNDO_BORS));
    server.failNext('undoCheckIn', new ApiResponseError(409, 'try_again'));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() =>
      expect(stopSaid()).toHaveTextContent('The crawl changed at the same moment. Try again.'),
    );
    expect(undoButtons()).toEqual([UNDO_BORS, "Undo Cita's check-in"]);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
    // The line is about the last answer: the next question takes it away.
    await fireEvent.press(button(UNDO_BORS));
    expect(stopSaid()).toBeNull();
  });

  it('a server that is not reached: the screen says so, and nothing is sent again by itself', async () => {
    const { crawlId } = await adminOnBorsStop();
    await fireEvent.press(button(UNDO_BORS));
    server.failNext('undoCheckIn', new ApiUnreachableError('no answer'));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(stopSaid()).toHaveTextContent(UNREACHED));
    expect(screen.queryByTestId('undo-question')).toBeNull();
    expect(server.checkInsOf(crawlId)).toHaveLength(2);

    await sync();
    await quietMoment();
    expect(callsOf('undoCheckIn')).toHaveLength(1);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too']);
  });

  it('an undo that arrived and whose reply was lost shows once the sync has it, and is not sent again', async () => {
    const { crawlId, bors } = await adminOnBorsStop();
    await fireEvent.press(button("Undo Cita's check-in"));
    server.failNext('undoCheckIn', new ApiUnreachableError('lost'), { afterApplying: true });
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(stopSaid()).toHaveTextContent(UNREACHED));
    await sync();
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    await quietMoment();
    expect(callsOf('undoCheckIn')).toHaveLength(1);
    expect(server.checkInsOf(crawlId).map((one) => one.id)).toEqual([bors]);
  });
});

describe('a check-in that someone else undoes while the stop is open', () => {
  it('the only one of the stop: the stop is no longer there', async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    server.checkInUndone(bors);
    await sync();
    expect(await screen.findByTestId('stop-gone')).toHaveTextContent(GONE);
    expect(screen.queryByTestId('stop-person')).toBeNull();
    await backFromGoneStop();
    await waitFor(() => expect(app.getPathname()).toBe(stopsPath(crawlId)));
    expect(await screen.findByText('No stops yet')).toBeTruthy();
  });

  it("the stop's first, while others remain: the screen stays on the stop, whose next person made it", async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    const citas = checksIn(crawlId, 'Cita', LIPA);
    await sync();
    await tab('Stops');
    await openStop(app, 'Gostilna Lipa');
    expect(app.getPathname()).toBe(stopPath(crawlId, bors));

    server.checkInUndone(bors);
    await sync();
    await waitFor(() => expect(people()).toEqual(['Cita: Checked the crew in']));
    expect(screen.getByText('Checked in · 1')).toBeTruthy();
    expect(screen.queryByTestId('stop-gone')).toBeNull();
    expect(shownPlace('Gostilna Lipa')).toBe(true);
    // The address still names the check-in that is gone.
    expect(app.getPathname()).toBe(stopPath(crawlId, bors));
    expect(await heldIds()).toEqual([citas]);

    // And it goes with its last check-in.
    server.checkInUndone(citas);
    await sync();
    expect(await screen.findByTestId('stop-gone')).toHaveTextContent(GONE);
  });
});

// Ana's crawl, of which she is the admin: Bor and Cita at Gostilna Lipa, then both at Pet
// klobukov, where the crew is. The Stops tab is open.
async function twoStops() {
  const crew = await asAdmin();
  const ids = {
    borsLipa: checksIn(crew.crawlId, 'Bor', LIPA),
    citasLipa: checksIn(crew.crawlId, 'Cita', LIPA),
    borsKlobuki: checksIn(crew.crawlId, 'Bor', KLOBUKI),
    citasKlobuki: checksIn(crew.crawlId, 'Cita', KLOBUKI),
  };
  await sync();
  await tab('Stops');
  await screen.findByText('Stops · 2');
  return { ...crew, ...ids, bor: personNamed('Bor') };
}

const placeOnServer = (crawlId: string) =>
  Object.fromEntries(server.checkInsOf(crawlId).map((one) => [one.id, one.placeId]));
const nameField = () => screen.getByLabelText('Name of the place');
const radio = (name: string) => screen.getByRole('radio', { name });

describe('"Change venue"', () => {
  it("opens from the Stop screen with the crawl's other places and a name field, and its button is off until one is given", async () => {
    const { app, crawlId, borsKlobuki } = await twoStops();
    await openStop(app, 'Pet klobukov');
    await openVenue(app, 'Pet klobukov');
    expect(app.getPathname()).toBe(venuePath(crawlId, borsKlobuki));
    expect(screen.getByText(/The whole stop moves/)).toBeTruthy();
    // The other place, and not the stop's own.
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(radio('Gostilna Lipa').props.accessibilityState.checked).toBe(false);
    expect(nameField().props.value).toBe('');
    expect(isOff(CHANGE_VENUE)).toBe(true);
    expect(venueSaid()).toBeNull();
    expect(screen.queryByTestId('venue-joins')).toBeNull();

    // A name that is none leaves it off; a name turns it on.
    await fireEvent.changeText(nameField(), '   ');
    expect(isOff(CHANGE_VENUE)).toBe(true);
    await fireEvent.changeText(nameField(), 'Zlata riba');
    expect(isOff(CHANGE_VENUE)).toBe(false);
    await fireEvent.changeText(nameField(), '');
    expect(isOff(CHANGE_VENUE)).toBe(true);

    // So does a place; a name typed after it takes its place.
    await fireEvent.press(radio('Gostilna Lipa'));
    expect(radio('Gostilna Lipa').props.accessibilityState.checked).toBe(true);
    expect(isOff(CHANGE_VENUE)).toBe(false);
    await fireEvent.changeText(nameField(), 'Zlata riba');
    expect(radio('Gostilna Lipa').props.accessibilityState.checked).toBe(false);
    expect(isOff(CHANGE_VENUE)).toBe(false);

    await quietMoment();
    expect(callsOf('changeVenue')).toEqual([]);
    expect(locationAsks()).toBe(0);
  });

  it('to a new name: a new place where the old one was, the whole stop in it, and the Stop screen beneath shows it', async () => {
    const { app, crawlId, borsLipa, citasLipa, borsKlobuki, citasKlobuki } = await twoStops();
    await openStop(app, 'Gostilna Lipa');
    await openVenue(app, 'Gostilna Lipa');
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    await fireEvent.changeText(nameField(), '  Zlata riba ');
    // Pet klobukov is the next stop, and the name is not its.
    expect(screen.queryByTestId('venue-joins')).toBeNull();
    await fireEvent.press(button(CHANGE_VENUE));

    // The venue screen is gone, and the stop beneath it has the new name.
    await waitFor(() => expect(app.getPathname()).toBe(stopPath(crawlId, borsLipa)));
    await waitFor(() => expect(shownPlace('Zlata riba')).toBe(true));
    expect(shownPlace('Gostilna Lipa')).toBe(false);
    expect(screen.queryByText(/^Where was the crew/)).toBeNull();
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too']);
    expect(stopSaid()).toBeNull();

    // The server: one call, a third place with the old one's position, and both check-ins in it.
    expect(callsOf('changeVenue')).toHaveLength(1);
    expect(callsOf('changeVenue')[0]!.body).toMatchObject({
      crawlId,
      checkInId: borsLipa,
      place: { name: 'Zlata riba' },
    });
    const places = server.placesOf(crawlId);
    expect(places).toHaveLength(3);
    const made = places.find((place) => place.name === 'Zlata riba')!;
    expect(made).toMatchObject({ lat: LIPA.lat, lng: LIPA.lng });
    expect(made.id).not.toBe(LIPA.id);
    expect(placeOnServer(crawlId)).toEqual({
      [borsLipa]: made.id,
      [citasLipa]: made.id,
      [borsKlobuki]: KLOBUKI.id,
      [citasKlobuki]: KLOBUKI.id,
    });
    // The device holds the same.
    expect((await heldCheckIns()).map((one) => one.place_id)).toEqual([
      made.id,
      made.id,
      KLOBUKI.id,
      KLOBUKI.id,
    ]);
    // No location is read: the new place keeps the pin.
    expect(locationAsks()).toBe(0);

    // The tab beneath has it too.
    await act(async () => router.back());
    await waitFor(() => expect(app.getPathname()).toBe(stopsPath(crawlId)));
    expect(await screen.findByText('Stops · 2')).toBeTruthy();
    expect(screen.getByText('Zlata riba')).toBeTruthy();
    expect(screen.queryByText('Gostilna Lipa')).toBeNull();
  });

  it('to the place of the stop before it: the screen warns, and the two stops are one', async () => {
    const { app, crawlId, borsLipa, borsKlobuki } = await twoStops();
    await openStop(app, 'Pet klobukov');
    await openVenue(app, 'Pet klobukov');
    await fireEvent.press(radio('Gostilna Lipa'));
    expect(screen.getByTestId('venue-joins')).toHaveTextContent(
      "The crew's stop before this one is at Gostilna Lipa: the two become one stop, and that cannot be undone.",
    );
    await fireEvent.press(button(CHANGE_VENUE));

    // The Stop screen, whose address names a check-in that is now in the one stop.
    await waitFor(() => expect(app.getPathname()).toBe(stopPath(crawlId, borsKlobuki)));
    await waitFor(() => expect(shownPlace('Gostilna Lipa')).toBe(true));
    expect(shownPlace('Pet klobukov')).toBe(false);
    // Each person once, with both of their check-ins.
    expect(screen.getByText('Checked in · 2')).toBeTruthy();
    expect(people()).toEqual([
      'Bor: Checked the crew in, 2 check-ins',
      'Cita: Here too, 2 check-ins',
    ]);
    expect(screen.getByText(SO_FAR)).toBeTruthy();

    expect(server.placesOf(crawlId)).toHaveLength(2);
    expect(new Set(Object.values(placeOnServer(crawlId)))).toEqual(new Set([LIPA.id]));
    expect(new Set((await heldCheckIns()).map((one) => one.place_id))).toEqual(new Set([LIPA.id]));
    expect(await heldIds()).toHaveLength(4);
    expect(locationAsks()).toBe(0);

    await act(async () => router.back());
    expect(await screen.findByText('Stops · 1')).toBeTruthy();
    expect(button(new RegExp(`^Gostilna Lipa, `))).toBeTruthy();
    expect(server.checkInsOf(crawlId)[0]!.id).toBe(borsLipa);
  });

  it('to the place of the stop after it: the screen says which', async () => {
    const { app } = await twoStops();
    await openStop(app, 'Gostilna Lipa');
    await openVenue(app, 'Gostilna Lipa');
    await fireEvent.press(radio('Pet klobukov'));
    expect(screen.getByTestId('venue-joins')).toHaveTextContent(
      "The crew's next stop after this one is at Pet klobukov: the two become one stop, and that cannot be undone.",
    );
  });

  it('a typed name of a place the crawl has, in other capitals, uses that place: no new one', async () => {
    const { app, crawlId, borsKlobuki } = await twoStops();
    await openStop(app, 'Pet klobukov');
    await openVenue(app, 'Pet klobukov');
    await fireEvent.changeText(nameField(), 'gostilna LIPA');
    // The typed name is the stop before: the same warning as for the row.
    expect(screen.getByTestId('venue-joins')).toHaveTextContent(/stop before this one/);
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() => expect(app.getPathname()).toBe(stopPath(crawlId, borsKlobuki)));
    await waitFor(() => expect(shownPlace('Gostilna Lipa')).toBe(true));

    expect(server.placesOf(crawlId).map((place) => place.name)).toEqual([
      'Gostilna Lipa',
      'Pet klobukov',
    ]);
    expect(new Set(Object.values(placeOnServer(crawlId)))).toEqual(new Set([LIPA.id]));
    expect(await db().all('SELECT id FROM crawl_places')).toHaveLength(2);
    expect(locationAsks()).toBe(0);
  });

  it('two presses before the button is off are one call', async () => {
    const { app, crawlId, borsKlobuki } = await twoStops();
    await openStop(app, 'Pet klobukov');
    await openVenue(app, 'Pet klobukov');
    await fireEvent.changeText(nameField(), 'Zlata riba');
    await pressTwice(CHANGE_VENUE);
    await waitFor(() => expect(app.getPathname()).toBe(stopPath(crawlId, borsKlobuki)));
    await quietMoment();
    expect(callsOf('changeVenue')).toHaveLength(1);
    expect(server.placesOf(crawlId)).toHaveLength(3);
  });

  // The venue screen of Pet klobukov, with a new name typed: the press is the test's.
  async function aboutToChange() {
    const crew = await twoStops();
    await openStop(crew.app, 'Pet klobukov');
    await openVenue(crew.app, 'Pet klobukov');
    await fireEvent.changeText(nameField(), 'Zlata riba');
    return crew;
  }
  // The screen stayed, with what was typed, and nothing moved.
  function expectStayed(crew: Awaited<ReturnType<typeof twoStops>>) {
    expect(crew.app.getPathname()).toBe(venuePath(crew.crawlId, crew.borsKlobuki));
    expect(server.placesOf(crew.crawlId)).toHaveLength(2);
    expect(placeOnServer(crew.crawlId)).toMatchObject({
      [crew.citasKlobuki]: KLOBUKI.id,
      [crew.borsLipa]: LIPA.id,
    });
  }

  it('the venues were changed too many times: said for good, with no word of later, and the screen stays', async () => {
    const crew = await aboutToChange();
    server.setVenueChangeRecords(crew.crawlId, 2000);
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent(
        'The venues of this crawl were changed too many times. No venue can be changed in this crawl any more.',
      ),
    );
    const line = venueSaid()!.props.children as string;
    expect(line).not.toMatch(/later|try again/i);
    expectStayed(crew);
    expect(nameField().props.value).toBe('Zlata riba');
    expect(isOff(CHANGE_VENUE)).toBe(false);
    expect(callsOf('changeVenue')).toHaveLength(1);
  });

  it('the check-in the call names was undone a moment before: "the stop changed", and nothing is moved', async () => {
    const crew = await aboutToChange();
    // The screen names the stop by its first check-in that the server has: Bor's.
    server.checkInUndone(crew.borsKlobuki);
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent(
        'The stop changed at the same moment, and nothing was moved. Look at it again, then try once more.',
      ),
    );
    expect(callsOf('changeVenue')[0]!.body).toMatchObject({ checkInId: crew.borsKlobuki });
    expectStayed(crew);
    // The stop is still there through Cita's check-in, and the next press names that one.
    await eventually(async () => expect(await heldIds()).not.toContain(crew.borsKlobuki));
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() => expect(callsOf('changeVenue')).toHaveLength(2));
    expect(callsOf('changeVenue')[1]!.body).toMatchObject({ checkInId: crew.citasKlobuki });
    await waitFor(() => expect(server.placesOf(crew.crawlId)).toHaveLength(3));
  });

  it('the person stopped being an admin a moment before: told why, and nothing is moved', async () => {
    const crew = await aboutToChange();
    steppedDownUnheard(crew.crawlId, crew.me, crew.bor);
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent(
        'Only whoever checked in first at this stop, or an admin, can change its venue.',
      ),
    );
    expectStayed(crew);
    // The sync that followed brought why: the screen has nothing to change with any more.
    await waitFor(() => expect(noButton(CHANGE_VENUE)).toBe(true));
    expect(venueSaid()).toHaveTextContent(
      'Only whoever checked in first at this stop, or an admin, can change its venue.',
    );
    expect(callsOf('changeVenue')).toHaveLength(1);
  });

  it('the crawl changed under the call: "try again", and the screen stays', async () => {
    const crew = await aboutToChange();
    server.failNext('changeVenue', new ApiResponseError(409, 'try_again'));
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent('The crawl changed at the same moment. Try again.'),
    );
    expectStayed(crew);
    expect(isOff(CHANGE_VENUE)).toBe(false);
  });

  it('a server that is not reached: the screen says so and stays, and nothing is sent again by itself', async () => {
    const crew = await aboutToChange();
    server.failNext('changeVenue', new ApiUnreachableError('no answer'));
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() => expect(venueSaid()).toHaveTextContent(UNREACHED));
    expectStayed(crew);

    await sync();
    await quietMoment();
    expect(callsOf('changeVenue')).toHaveLength(1);
    expectStayed(crew);
  });

  it('done, and the sync could not bring it yet: the screen says so and stays', async () => {
    const crew = await aboutToChange();
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent(
        'The venue was changed. It shows here after the next sync.',
      ),
    );
    expect(crew.app.getPathname()).toBe(venuePath(crew.crawlId, crew.borsKlobuki));
    expect(server.placesOf(crew.crawlId)).toHaveLength(3);
    expect(callsOf('changeVenue')).toHaveLength(1);
  });

  it('the crawl ended a moment before: everything of it closes to Crawls', async () => {
    const crew = await aboutToChange();
    server.crawlEnds(crew.crawlId);
    await fireEvent.press(button(CHANGE_VENUE));
    await waitFor(() => expect(crew.app.getPathname()).toBe('/crawls'));
    expect(server.placesOf(crew.crawlId)).toHaveLength(2);
  });

  it('opened by its address by someone who may not change the venue says why', async () => {
    const { crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await act(async () => router.push(venuePath(crawlId, bors) as never));
    await waitFor(() =>
      expect(venueSaid()).toHaveTextContent(
        'Only whoever checked in first at this stop, or an admin, can change its venue.',
      ),
    );
    expect(noButton(CHANGE_VENUE)).toBe(true);
    expect(screen.queryByLabelText('Name of the place')).toBeNull();
  });
});

describe('with no connection', () => {
  it('"Change venue" and "Undo" are off with "Needs a connection", and nothing is asked', async () => {
    const { crawlId } = await adminOnBorsStop();
    await goOffline();
    expect(isOff(CHANGE_VENUE)).toBe(true);
    expect(screen.getByTestId('venue-needs-connection')).toHaveTextContent(NEEDS_CONNECTION);
    expect(screen.getByTestId('undo-needs-connection')).toHaveTextContent(NEEDS_CONNECTION);
    expect(isOff(UNDO_BORS)).toBe(true);
    expect(isOff("Undo Cita's check-in")).toBe(true);

    await fireEvent.press(button(UNDO_BORS));
    expect(screen.queryByTestId('undo-question')).toBeNull();
    await fireEvent.press(button(CHANGE_VENUE));
    await quietMoment();
    expect(screen.queryByText(/^Where was the crew/)).toBeNull();
    expect(callsOf('undoCheckIn')).toEqual([]);
    expect(callsOf('changeVenue')).toEqual([]);
    expect(server.checkInsOf(crawlId)).toHaveLength(2);
  });

  it('the connection goes while the question is open: its button is off, and says why', async () => {
    await adminOnBorsStop();
    await fireEvent.press(button(UNDO_BORS));
    await goOffline();
    expect(isOff(CONFIRM_UNDO)).toBe(true);
    expect(within(screen.getByTestId('undo-question')).getByText(NEEDS_CONNECTION)).toBeTruthy();
    await fireEvent.press(button(CONFIRM_UNDO));
    await quietMoment();
    expect(callsOf('undoCheckIn')).toEqual([]);
    // "Cancel" needs none.
    await fireEvent.press(button('Cancel'));
    expect(screen.queryByTestId('undo-question')).toBeNull();
  });

  it('the connection goes while "Change venue" is open: its button is off, and says why', async () => {
    const { app } = await twoStops();
    await openStop(app, 'Pet klobukov');
    await openVenue(app, 'Pet klobukov');
    await fireEvent.changeText(nameField(), 'Zlata riba');
    await goOffline();
    expect(isOff(CHANGE_VENUE)).toBe(true);
    expect(screen.getByTestId('venue-needs-connection')).toHaveTextContent(NEEDS_CONNECTION);
    await fireEvent.press(button(CHANGE_VENUE));
    await quietMoment();
    expect(callsOf('changeVenue')).toEqual([]);
  });

  it('a waiting "I\'m here too" has "Discard" on the person\'s row and no "Undo"; discarded, the stop stays without them', async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await goOffline();
    aMinuteLater();
    await fireEvent.press(await screen.findByRole('button', { name: HERE_TOO_LIPA }));
    expect(await screen.findByText(MY_WAITING)).toBeTruthy();
    // The tab has the line, and no "Discard".
    expect(noButton(/^Discard/)).toBe(true);

    await openStop(app, 'Gostilna Lipa');
    expect(people()).toEqual(['Bor: Checked the crew in', 'You: Here too']);
    expect(screen.getByText(MY_WAITING)).toBeTruthy();
    expect(screen.queryByText(WAITING)).toBeNull();
    // What the server has not got is discarded, not undone.
    expect(undoButtons()).toEqual([]);
    expect(screen.queryByTestId('undo-needs-connection')).toBeNull();
    expect(isOff(DISCARD_LIPA)).toBe(false);

    await fireEvent.press(button(DISCARD_LIPA));
    await waitFor(() => expect(people()).toEqual(['Bor: Checked the crew in']));
    expect(screen.getByText('Checked in · 1')).toBeTruthy();
    expect(noButton(/^Discard/)).toBe(true);
    expect(screen.queryByText(MY_WAITING)).toBeNull();
    expect(stopSaid()).toBeNull();
    expect(await heldIds()).toEqual([bors]);
    expect(await outbox()).toEqual([]);
    expect(server.checkInsOf(crawlId)).toHaveLength(1);
  });

  it('discarding the waiting check-in that made the stop: the stop is no longer there', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await screen.findByText(WAITING);
    await openStop(app, 'Gostilna Lipa');
    expect(people()).toEqual(['You: Checked the crew in']);
    expect(screen.getAllByText(WAITING)).toHaveLength(2);
    // Nothing of it is the server's yet: no "Undo", and no venue to change there.
    expect(undoButtons()).toEqual([]);
    expect(noButton(CHANGE_VENUE)).toBe(true);

    await fireEvent.press(button(DISCARD_LIPA));
    await backFromGoneStop();
    await waitFor(() => expect(app.getPathname()).toBe(stopsPath(crawlId)));
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    expect(await heldCheckIns()).toEqual([]);
    expect(await outbox()).toEqual([]);
    expect(await db().all('SELECT id FROM crawl_places')).toEqual([]);
    expect(server.checkInsOf(crawlId)).toEqual([]);
  });

  it('"Discard" is off, and says why, while a try to send the check-in is out', async () => {
    const { app, crawlId } = await asAdmin();
    // The push leaves and gets no answer, twice: the retries come after 2 and 5 seconds.
    server.failNext('push', new ApiUnreachableError('no answer'));
    server.failNext('push', new ApiUnreachableError('no answer'));
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await openStop(app, 'Gostilna Lipa');
    expect(await screen.findByText(ON_ITS_WAY)).toBeTruthy();
    expect(isOff(DISCARD_LIPA)).toBe(true);
    await fireEvent.press(button(DISCARD_LIPA));
    await quietMoment();
    expect(discard).not.toHaveBeenCalled();
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);
    expect(await heldCheckIns()).toHaveLength(1);
  });

  it('a discard that fails says so, and the check-in stays to be discarded again', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await openStop(app, 'Gostilna Lipa');
    expect(screen.queryByText(ON_ITS_WAY)).toBeNull();

    jest.mocked(discard).mockRejectedValueOnce(new Error('the disk is full'));
    await fireEvent.press(button(DISCARD_LIPA));
    await waitFor(() =>
      expect(stopSaid()).toHaveTextContent('Could not discard the check-in: the disk is full'),
    );
    expect(people()).toEqual(['You: Checked the crew in']);
    expect(isOff(DISCARD_LIPA)).toBe(false);
    expect(await outbox()).toEqual([{ type: 'check-in', status: 'waiting' }]);

    await fireEvent.press(button(DISCARD_LIPA));
    expect(await screen.findByTestId('stop-gone')).toBeTruthy();
    expect(await outbox()).toEqual([]);
  });
});

describe('the stop of a crawl that is over', () => {
  // The crawl as the device holds it now, opened by its address in an app started again.
  async function openPast(crawlId: string) {
    await cleanup();
    await closeSharedAppData();
    const app = await renderApp(`/crawl/${crawlId}/past`);
    await screen.findByTestId('past-stops');
    return app;
  }
  const readOnly = () => undoButtons().length === 0 && noButton(CHANGE_VENUE);

  it('of an ended crawl is read-only, and says how long the crew stayed', async () => {
    const { app, crawlId } = await asMember();
    const bors = checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    const last = checksIn(crawlId, 'Bor', KLOBUKI);
    aMinuteLater();
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));

    const past = await openPast(crawlId);
    expect(screen.getAllByTestId('numbered-stop')).toHaveLength(2);
    await openStop(past, 'Gostilna Lipa');
    expect(past.getPathname()).toBe(stopPath(crawlId, bors));
    expect(people()).toEqual(['Bor: Checked the crew in', 'You: Here too']);
    expect(screen.getByText(STAYED)).toBeTruthy();
    // Her own check-in too: nothing is undone after the end.
    expect(readOnly()).toBe(true);
    expect(noButton(/^Discard/)).toBe(true);
    expect(screen.queryByText(NEEDS_CONNECTION)).toBeNull();

    // The last stop ended with the crawl.
    await act(async () => router.back());
    await openStop(past, 'Pet klobukov');
    expect(past.getPathname()).toBe(stopPath(crawlId, last));
    expect(screen.getByText(STAYED)).toBeTruthy();
    expect(screen.queryByText(SO_FAR)).toBeNull();
    expect(readOnly()).toBe(true);
    expect(callsOf('undoCheckIn')).toEqual([]);
  });

  it("an admin's stop of an ended crawl is read-only too", async () => {
    const { app, crawlId } = await adminOnBorsStop();
    expect(readOnly()).toBe(false);
    aMinuteLater();
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    const past = await openPast(crawlId);
    await openStop(past, 'Gostilna Lipa');
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too']);
    expect(readOnly()).toBe(true);
  });

  it('a waiting check-in of one\'s own in an ended crawl still has "Discard" there, and "Back" leads to the Past crawl', async () => {
    const { app, crawlId } = await asAdmin();
    await goOffline();
    await checkInAt(app, crawlId, 'Gostilna Lipa');
    await screen.findByText(WAITING);
    aMinuteLater();
    await act(async () =>
      db().run('UPDATE crawls SET ended_at = ? WHERE id = ?', [
        new Date(Date.now() + 120_000).toISOString(),
        crawlId,
      ]),
    );
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));

    const past = await openPast(crawlId);
    expect(noButton(/^Discard/)).toBe(true);
    await openStop(past, 'Gostilna Lipa');
    expect(people()).toEqual(['You: Checked the crew in']);
    expect(readOnly()).toBe(true);
    expect(isOff(DISCARD_LIPA)).toBe(false);
    await fireEvent.press(button(DISCARD_LIPA));
    await backFromGoneStop();
    await waitFor(() => expect(past.getPathname()).toBe(`/crawl/${crawlId}/past`));
    expect(await screen.findByText('1 member · No stops')).toBeTruthy();
    expect(await outbox()).toEqual([]);
    expect(await heldCheckIns()).toEqual([]);
  });

  it('of a crawl the person left, which is still on, shows the stop as it was when they left, read-only', async () => {
    const { app, crawlId, me } = await asMember();
    checksIn(crawlId, 'Bor', LIPA);
    await sync();
    await tab('Stops');
    await hereToo(crawlId);
    aMinuteLater();
    server.memberLeaves(crawlId, me);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    // Cita comes to the stop after she has gone.
    checksIn(crawlId, 'Cita', LIPA);
    await sync();
    expect(server.checkInsOf(crawlId)).toHaveLength(3);

    const past = await openPast(crawlId);
    expect(screen.getByText('You left this crawl')).toBeTruthy();
    await openStop(past, 'Gostilna Lipa');
    expect(screen.getByText('Checked in · 2')).toBeTruthy();
    expect(people()).toEqual(['Bor: Checked the crew in', 'You: Here too']);
    expect(screen.queryByText('Cita')).toBeNull();
    // The stop has no end she knows of.
    expect(screen.getByText(ARRIVED_ONLY)).toBeTruthy();
    expect(readOnly()).toBe(true);
    expect(noButton(/^Discard/)).toBe(true);
    expect(await heldCheckIns()).toHaveLength(2);
  });
});

describe('the fixtures', () => {
  const stopOf = (n: number, fixture: string) =>
    `${stopPath(FIXTURE_CRAWL_ID, fixtureCheckInId(n))}?fixture=${fixture}`;

  it('a plain member on the first stop: "Undo" only on their own row, and no "Change venue"', async () => {
    await renderApp(stopOf(1, 'stops'));
    expect(await screen.findByText('Checked in · 3')).toBeTruthy();
    expect(shownPlace('Gostilna Lipa')).toBe(true);
    expect(people()).toEqual(['Bor: Checked the crew in', 'You: Here too', 'Someone: Here too']);
    expect(screen.getByText(STAYED)).toBeTruthy();
    expect(undoButtons()).toEqual([UNDO_MINE]);
    expect(noButton(CHANGE_VENUE)).toBe(true);
    expect(server.calls).toEqual([]);
  });

  it('an admin on the first stop: "Change venue", and three "Undo"; there is no server to ask', async () => {
    const app = await renderApp(stopOf(1, 'stops-admin'));
    expect(await screen.findByText('Checked in · 3')).toBeTruthy();
    expect(undoButtons()).toEqual([UNDO_BORS, UNDO_MINE, 'Undo this check-in']);
    expect(isOff(CHANGE_VENUE)).toBe(false);

    await fireEvent.press(button(UNDO_BORS));
    await fireEvent.press(button(CONFIRM_UNDO));
    await waitFor(() => expect(stopSaid()).toHaveTextContent('There is no server to ask here.'));
    expect(people()).toHaveLength(3);

    // "Change venue" stays on the fixture: its places are the night's.
    await openVenue(app, 'Gostilna Lipa');
    expect(app.getPathname()).toBe(venuePath(FIXTURE_CRAWL_ID, fixtureCheckInId(1)));
    expect(screen.getAllByRole('radio').map((one) => one.props.accessibilityLabel)).toHaveLength(2);
    expect(radio('Zlata riba')).toBeTruthy();
    expect(radio('Pet klobukov')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it('the stop of the check-in that waits: "Discard" on the person\'s row', async () => {
    await renderApp(stopOf(9, 'stops-waiting'));
    expect(await screen.findByText('Checked in · 1')).toBeTruthy();
    expect(shownPlace('Kavarna Rog')).toBe(true);
    expect(people()).toEqual(['You: Checked the crew in']);
    expect(isOff('Discard the check-in at Kavarna Rog')).toBe(false);
    expect(undoButtons()).toEqual([]);
    expect(noButton(CHANGE_VENUE)).toBe(true);
  });

  it('a stop of the ended night is read-only', async () => {
    await renderApp(stopOf(4, 'past-stops'));
    expect(await screen.findByText('Checked in · 3')).toBeTruthy();
    expect(shownPlace('Pet klobukov')).toBe(true);
    expect(people()).toEqual(['Bor: Checked the crew in', 'Cita: Here too', 'You: Here too']);
    expect(screen.getByText(/^Arrived \d\d:\d\d · Stayed 1 h 13 min$/)).toBeTruthy();
    expect(undoButtons()).toEqual([]);
    expect(noButton(CHANGE_VENUE)).toBe(true);
    expect(noButton(/^Discard/)).toBe(true);
  });
});
