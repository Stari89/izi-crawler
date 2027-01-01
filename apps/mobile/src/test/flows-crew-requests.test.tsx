import { act, waitFor } from '@testing-library/react-native';
import { fireEvent, screen } from 'expo-router/testing-library';
import { AppState } from 'react-native';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';

import { renderApp } from './render-app';

// The Crew tab's "Wants to join" of a crawl from the device's database, through the routes,
// against the fake server: the requests this person may answer, "Let in" and "Decline".

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

const envUrl = process.env.EXPO_PUBLIC_API_URL;
const realAppState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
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
  if (realAppState) Object.defineProperty(AppState, 'currentState', realAppState);
  resetOnline();
  await closeSharedAppData();
});

const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const isOff = (name: string) => button(name).props.accessibilityState.disabled === true;
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const UNREACHED = 'Could not reach the server. Try again when you are back online.';
const GONE = (name: string) =>
  `${name} is no longer waiting: they were answered already, or they cancelled.`;

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const callsOf = (call: string) => server.calls.filter((made) => made.call === call).length;
const sync = () => act(async () => appData().requestSync());

// For what is read from the database: waitFor's own callback cannot await.
async function eventually(check: () => Promise<void>) {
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

type App = Awaited<ReturnType<typeof renderApp>>;

// Ana's crawl, sent and with its details back on the device. The Crew tab is open.
async function onCrew(): Promise<{ app: App; crawlId: string; me: string }> {
  const app = await renderApp('/crawls');
  await fireEvent.press(await screen.findByText('Start a crawl'));
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  await fireEvent.press(button('Continue'));
  await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  const crawlId = CRAWL_MAP.exec(app.getPathname())![1]!;
  await eventually(async () =>
    expect(
      await appData().database.get('SELECT 1 AS here FROM crawl_details WHERE crawl_id = ?', [
        crawlId,
      ]),
    ).toEqual({ here: 1 }),
  );
  await fireEvent.press(tab('Crew'));
  await screen.findByText('Members · 1');
  const me = await appData().database.get<{ person_id: string }>('SELECT person_id FROM identity');
  return { app, crawlId, me: me!.person_id };
}

// The same, with Dora waiting to be let in and her request on the device.
async function withDora() {
  const crew = await onCrew();
  const dora = server.someoneAsks(crew.crawlId, 'Dora');
  await sync();
  await screen.findByText('Wants to join · 1');
  return { ...crew, dora };
}

// Bor is in the crawl and its admin, and Ana is a plain member of it from now on.
function borTakesOver(crawlId: string, me: string) {
  const bor = server.someoneAsks(crawlId, 'Bor');
  server.answerRequest(bor.requestId, 'let-in');
  const at = '2026-12-31T18:00:00.000Z';
  const base = { crawlId, joinedAt: at };
  server.deliver(crawlId, { ...base, personId: bor.personId, name: 'Bor', isAdmin: true });
  server.deliver(crawlId, { ...base, personId: me, name: 'Ana', isAdmin: false });
}

const requestRows = () => appData().database.all('SELECT name FROM crawl_join_requests');
const crawlPosition = async (crawlId: string) =>
  (await appData().database.get<{ position: number }>(
    'SELECT position FROM feed_positions WHERE feed = ?',
    [crawlId],
  ))!.position;
// What the Crew tab's badge says to a screen reader, if it has one.
const onTab = () => tab('Crew').props.accessibilityValue?.text;
const saidLine = () => screen.queryByTestId('requests-said')?.props.children ?? null;

const fixtureAt = (fixture: string) => `/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=${fixture}`;

describe('a request to join, for an admin', () => {
  it('shows with the next sync: the name, the two buttons and the count on the tab', async () => {
    const { crawlId } = await onCrew();
    expect(screen.queryByText(/Wants to join/)).toBeNull();
    expect(onTab()).toBeUndefined();

    server.someoneAsks(crawlId, 'Dora');
    await sync();
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    expect(screen.getByText('Dora')).toBeTruthy();
    expect(isOff('Let Dora in')).toBe(false);
    expect(isOff('Decline Dora')).toBe(false);
    expect(screen.queryByText('Removed earlier')).toBeNull();
    expect(onTab()).toBe('1 waiting to join');
    // Someone who asks is nobody's member yet.
    expect(screen.getByText('Members · 1')).toBeTruthy();

    server.someoneAsks(crawlId, 'Edo');
    await sync();
    expect(await screen.findByText('Wants to join · 2')).toBeTruthy();
    expect(onTab()).toBe('2 waiting to join');
  });

  it('comes by itself within seconds while the crawl is open, on another tab too', async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'active' });
    const { crawlId } = await onCrew();
    await fireEvent.press(tab('Map'));
    server.someoneAsks(crawlId, 'Dora');
    await waitFor(() => expect(onTab()).toBe('1 waiting to join'), { timeout: 9000 });
    await fireEvent.press(tab('Crew'));
    expect(screen.getByText('Wants to join · 1')).toBeTruthy();
  }, 30_000);

  it('"Let in" makes them a member: the row goes and the list has them', async () => {
    const { crawlId, dora } = await withDora();
    await fireEvent.press(button('Let Dora in'));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    expect(screen.queryByText(/Wants to join/)).toBeNull();
    expect(screen.getByText('Dora')).toBeTruthy();
    expect(screen.getAllByText('Admin')).toHaveLength(1);
    expect(saidLine()).toBeNull();
    expect(onTab()).toBeUndefined();
    expect(server.calls.filter(({ call }) => call === 'answerJoinRequest')).toEqual([
      {
        call: 'answerJoinRequest',
        body: { crawlId, requestId: dora.requestId, answer: 'let-in' },
      },
    ]);
    expect(await requestRows()).toEqual([]);
  });

  it('"Decline" takes the row away and lets nobody in', async () => {
    const { crawlId, dora } = await withDora();
    await fireEvent.press(button('Decline Dora'));
    await waitFor(() => expect(screen.queryByText(/Wants to join/)).toBeNull());
    expect(screen.getByText('Members · 1')).toBeTruthy();
    expect(screen.queryByText('Dora')).toBeNull();
    expect(saidLine()).toBeNull();
    expect(server.requests.get(dora.requestId)).toMatchObject({ status: 'declined' });

    // "Ask again" is a new request, and a new row.
    server.requestCancelled(dora.requestId);
    server.someoneAsks(crawlId, 'Dora');
    await sync();
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    await fireEvent.press(button('Let Dora in'));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
  });

  it('an answer leaves the other requests as they are', async () => {
    const { crawlId } = await withDora();
    server.someoneAsks(crawlId, 'Edo');
    await sync();
    await screen.findByText('Wants to join · 2');
    await fireEvent.press(button('Decline Dora'));
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    expect(button('Let Edo in')).toBeTruthy();
    expect(screen.queryByText('Dora')).toBeNull();
  });

  it('the two buttons are off while the answer is on its way, and one press is one call', async () => {
    await withDora();
    server.slow(50);
    await fireEvent.press(button('Let Dora in'));
    expect(isOff('Let Dora in')).toBe(true);
    expect(isOff('Decline Dora')).toBe(true);
    await fireEvent.press(button('Decline Dora'));
    await fireEvent.press(button('Let Dora in'));
    expect(await screen.findByText('Members · 2', {}, { timeout: 5000 })).toBeTruthy();
    expect(callsOf('answerJoinRequest')).toBe(1);
  });
});

describe('a request that no longer waits', () => {
  it('another admin let them in first: the tab says so, and they are among the members', async () => {
    const { dora } = await withDora();
    server.answerRequest(dora.requestId, 'let-in');
    await fireEvent.press(button('Decline Dora'));
    await waitFor(() => expect(saidLine()).toBe(GONE('Dora')));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Let Dora in' })).toBeNull();
    // The heading stays over the line, with no count.
    expect(screen.getByText('Wants to join')).toBeTruthy();
    expect(await requestRows()).toEqual([]);
  });

  it('another admin declined first: the same line, and nobody came in', async () => {
    const { dora } = await withDora();
    server.answerRequest(dora.requestId, 'decline');
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe(GONE('Dora')));
    await eventually(async () => expect(await requestRows()).toEqual([]));
    expect(screen.getByText('Members · 1')).toBeTruthy();
    expect(server.requests.get(dora.requestId)).toMatchObject({ status: 'declined' });
  });

  it('the person who asked cancelled: the same line, and the row is off at once', async () => {
    const { dora } = await withDora();
    server.requestCancelled(dora.requestId);
    // The sync that would take the row away does not get through.
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe(GONE('Dora')));
    expect(screen.queryByRole('button', { name: 'Let Dora in' })).toBeNull();
    expect(screen.getByText('Members · 1')).toBeTruthy();
  });

  it('a request that was cancelled goes by itself with the next sync, with nothing said', async () => {
    const { dora } = await withDora();
    server.requestCancelled(dora.requestId);
    await sync();
    await waitFor(() => expect(screen.queryByText(/Wants to join/)).toBeNull());
    expect(onTab()).toBeUndefined();
  });

  it('the line is about the last answer only: it goes when the tab is left', async () => {
    const { dora } = await withDora();
    server.answerRequest(dora.requestId, 'decline');
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe(GONE('Dora')));
    await fireEvent.press(tab('Chat'));
    await fireEvent.press(tab('Crew'));
    expect(screen.queryByText(/Wants to join/)).toBeNull();
  });

  it('the crawl ended meanwhile: the screen leaves for Crawls', async () => {
    const { app, crawlId } = await withDora();
    server.crawlEnds(crawlId);
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await requestRows()).toEqual([]);
    expect(server.crawls.get(crawlId)!.endedAt).not.toBeNull();
  });
});

describe('with no connection, or no answer', () => {
  it('both buttons are off with one line, and nothing is asked', async () => {
    await withDora();
    await act(async () => setSystemOnline(false));
    expect(isOff('Let Dora in')).toBe(true);
    expect(isOff('Decline Dora')).toBe(true);
    expect(screen.getByTestId('requests-need-connection').props.children).toBe(
      'Needs a connection',
    );
    await fireEvent.press(button('Let Dora in'));
    await quietMoment();
    expect(callsOf('answerJoinRequest')).toBe(0);
    await act(async () => setSystemOnline(true));
    expect(isOff('Let Dora in')).toBe(false);
    expect(screen.queryByTestId('requests-need-connection')).toBeNull();
  });

  it('a server that is not reached answers nothing: the tab says so and the row stays', async () => {
    const { dora } = await withDora();
    server.failNext('answerJoinRequest', new ApiUnreachableError('no answer'));
    server.offline(true);
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe(UNREACHED));
    expect(button('Let Dora in')).toBeTruthy();
    expect(server.requests.get(dora.requestId)).toMatchObject({ status: 'waiting' });
  });

  it('an answer that arrived and whose reply was lost shows once the sync has it', async () => {
    await withDora();
    server.failNext('answerJoinRequest', new ApiUnreachableError('lost'), { afterApplying: true });
    await fireEvent.press(button('Let Dora in'));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Let Dora in' })).toBeNull());
    // Nothing is left to answer, so the group and what it said are gone.
    await waitFor(() => expect(screen.queryByTestId('wants-to-join')).toBeNull());
  });

  it('an answer the sync could not bring yet says so, and the line goes when it has', async () => {
    await withDora();
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe('Dora is in. It shows here after the next sync.'));
    // Off the list at once: a second press would only be refused.
    expect(screen.queryByRole('button', { name: 'Let Dora in' })).toBeNull();
    // And off the tab's count, though the device still holds the row.
    expect(onTab()).toBeUndefined();
    expect(await requestRows()).toEqual([{ name: 'Dora' }]);
    expect(screen.getByText('Members · 1')).toBeTruthy();
    await sync();
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/Wants to join/)).toBeNull());
  });

  it('a decline the sync could not bring yet says so too', async () => {
    await withDora();
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button('Decline Dora'));
    await waitFor(() => expect(saidLine()).toBe('Declined. It shows here after the next sync.'));
  });
});

describe('a plain member', () => {
  it('sees no request where only admins let people in, and the device holds none', async () => {
    const { crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    const before = await crawlPosition(crawlId);
    server.someoneAsks(crawlId, 'Dora');
    await sync();
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    // The request's change came as its number alone: the feed moved past it, and nothing is held.
    await eventually(async () => expect(await crawlPosition(crawlId)).toBeGreaterThan(before));
    await quietMoment();
    expect(await requestRows()).toEqual([]);
    expect(screen.queryByText(/Wants to join/)).toBeNull();
    expect(screen.queryByText('Dora')).toBeNull();
    expect(onTab()).toBeUndefined();
  });

  it('gets the request when made an admin, and loses it on stepping down', async () => {
    const { crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    server.someoneAsks(crawlId, 'Dora');
    await sync();
    await screen.findByText('Members · 2');
    await quietMoment();
    expect(await requestRows()).toEqual([]);

    server.memberMadeAdmin(crawlId, me);
    await sync();
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    expect(await requestRows()).toEqual([{ name: 'Dora' }]);

    server.memberSteppedDown(crawlId, me);
    await sync();
    await waitFor(() => expect(screen.queryByText(/Wants to join/)).toBeNull());
    await eventually(async () => expect(await requestRows()).toEqual([]));
  });

  it('gets the requests when any member may let people in, and loses them when only admins do', async () => {
    const { crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    server.someoneAsks(crawlId, 'Dora');
    server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
    await sync();
    await screen.findByText('Members · 2');
    await quietMoment();
    expect(await requestRows()).toEqual([]);

    server.settingsChange(crawlId, { letsIn: 'members' });
    await sync();
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    // Never that of someone who was removed earlier: an admin answers them.
    expect(await requestRows()).toEqual([{ name: 'Dora' }]);

    server.settingsChange(crawlId, { letsIn: 'admins' });
    await sync();
    await waitFor(() => expect(screen.queryByText(/Wants to join/)).toBeNull());
    await eventually(async () => expect(await requestRows()).toEqual([]));
  });

  it('who leaves loses the requests the device held', async () => {
    const { app, crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    server.settingsChange(crawlId, { letsIn: 'members' });
    server.someoneAsks(crawlId, 'Dora');
    await sync();
    await screen.findByText('Wants to join · 1');
    expect(await requestRows()).toEqual([{ name: 'Dora' }]);

    server.memberLeaves(crawlId, me);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await eventually(async () => expect(await requestRows()).toEqual([]));
  });

  it('sees and answers them where any member does, but never someone removed earlier', async () => {
    const { crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    server.settingsChange(crawlId, { letsIn: 'members' });
    server.someoneAsks(crawlId, 'Dora');
    server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
    await sync();
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    expect(screen.queryByText('Edo')).toBeNull();
    // The device holds only the one she may answer.
    expect(await requestRows()).toEqual([{ name: 'Dora' }]);
    await fireEvent.press(button('Let Dora in'));
    expect(await screen.findByText('Members · 3')).toBeTruthy();
    expect(screen.queryByText(/Wants to join/)).toBeNull();
  });

  it('is told when who lets people in was changed under the press, and the row then goes', async () => {
    const { crawlId, me } = await onCrew();
    borTakesOver(crawlId, me);
    server.settingsChange(crawlId, { letsIn: 'members' });
    const dora = server.someoneAsks(crawlId, 'Dora');
    await sync();
    await screen.findByText('Wants to join · 1');
    server.settingsChange(crawlId, { letsIn: 'admins' });
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe('Only an admin can answer in this crawl.'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Let Dora in' })).toBeNull());
    expect(server.requests.get(dora.requestId)).toMatchObject({ status: 'waiting' });
  });
});

describe('the fixtures', () => {
  it('an admin sees both requests, one of them "Removed earlier", and cannot answer there', async () => {
    await renderApp(fixtureAt('crew-admin'));
    expect(await screen.findByText('Wants to join · 2')).toBeTruthy();
    expect(screen.getByText('Dora')).toBeTruthy();
    expect(screen.getByText('Edo')).toBeTruthy();
    expect(screen.getAllByText('Removed earlier')).toHaveLength(1);
    expect(screen.getByText('Members · 3')).toBeTruthy();
    await fireEvent.press(button('Let Dora in'));
    await waitFor(() => expect(saidLine()).toBe('There is no server to ask here.'));
    expect(button('Let Dora in')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it('a plain member where any member lets people in sees the one they may answer', async () => {
    await renderApp(fixtureAt('crew-member'));
    expect(await screen.findByText('Wants to join · 1')).toBeTruthy();
    expect(screen.getByText('Dora')).toBeTruthy();
    expect(screen.queryByText('Edo')).toBeNull();
    expect(screen.queryByText('Removed earlier')).toBeNull();
    expect(onTab()).toBe('1 waiting to join');
  });
});
