import { act, cleanup, waitFor } from '@testing-library/react-native';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';
import { AppState } from 'react-native';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { crawlTitle } from '@/data/crawls';
import { askToJoin } from '@/data/join-requests';
import { setName } from '@/data/me';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';
import { formatDay } from '@/lib/dates';

import { renderApp } from './render-app';

// "Leave the crawl" in Crawl settings, what the person who left keeps, and being removed from a
// crawl, through the routes, against the fake server. Nobody can remove a member in the app yet:
// the fake server's script does it.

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
const KEEP = 'You keep this crawl in your past crawls.';
const QUESTION = 'It moves to your past crawls, as it is now. To come back you ask to join again.';
const LAST = 'You are the last one here, so this ends the crawl.';
const ONLY_ADMIN = 'You are the only admin: the member who has been here longest becomes one.';
const UNREACHED = 'Could not reach the server. Try again when you are back online.';
const REMOVED = 'You were removed from this crawl';
const LEFT = 'You left this crawl';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const db = () => appData().database;
const callsOf = (call: string) => server.calls.filter((made) => made.call === call).length;
const sync = () => act(async () => appData().requestSync());
const myId = async () =>
  (await db().get<{ person_id: string }>('SELECT person_id FROM identity'))!.person_id;
const deviceCrawls = () =>
  db().all<{ id: string; name: string | null; ended_at: string | null; left_at: string | null }>(
    'SELECT id, name, ended_at, left_at FROM crawls',
  );
const titleOf = (crawlId: string) =>
  crawlTitle({ name: null, startedAt: server.crawls.get(crawlId)!.startedAt });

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

// The app is closed and opened again at `url`, on the same device.
async function reopenAt(url: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(url);
}

type App = Awaited<ReturnType<typeof renderApp>>;
type InCrawl = { app: App; crawlId: string; code: string; me: string };

// Ana is a plain member of Bor's crawl: she asked by its link and was let in. Its map is open.
async function asMember(): Promise<InCrawl> {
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
  return { app, crawlId, code, me: await myId() };
}

// Ana's own crawl, which she is the admin of, sent and back on the device. Its map is open.
async function asAdmin(): Promise<InCrawl> {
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
  const code = server.details.get(crawlId)!.inviteCode!;
  return { app, crawlId, code, me: await myId() };
}

// Someone with no device is let into the crawl.
function joins(crawlId: string, name: string): string {
  const { requestId, personId } = server.someoneAsks(crawlId, name);
  server.answerRequest(requestId, 'let-in');
  return personId;
}

async function openSettings() {
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(button('Crawl settings'));
  await screen.findByLabelText('Name');
}

async function leaveHere() {
  await fireEvent.press(button('Leave the crawl'));
  await screen.findByText('Leave the crawl?');
  await fireEvent.press(button('Leave the crawl'));
}

async function expectCrawlsAlone(app: App) {
  await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  await quietMoment();
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
  expect(screen.queryByText(/not found/i)).toBeNull();
}

describe('"Leave the crawl", for a plain member', () => {
  it('is offered in Crawl settings, with what the person keeps, and "End the crawl" is not', async () => {
    await asMember();
    await openSettings();
    expect(screen.getByText('The crawl')).toBeTruthy();
    expect(isOff('Leave the crawl')).toBe(false);
    expect(screen.getByText(KEEP)).toBeTruthy();
    expect(screen.queryByText('End the crawl')).toBeNull();
    expect(screen.queryByText('Discard')).toBeNull();
    // The file's first test loads every route for the first time: it timed out once on CI.
  }, 30_000);

  it('asks first, and "Cancel" leaves the person in the crawl', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.getByText('Leave the crawl?')).toBeTruthy();
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(screen.queryByText(LAST)).toBeNull();
    expect(screen.queryByText(ONLY_ADMIN)).toBeNull();
    await quietMoment();
    expect(callsOf('leaveCrawl')).toBe(0);

    await fireEvent.press(button('Cancel'));
    expect(screen.queryByText('Leave the crawl?')).toBeNull();
    expect(isOff('Leave the crawl')).toBe(false);
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.members.get(crawlId)!.has(me)).toBe(true);
    expect(await deviceCrawls()).toMatchObject([{ left_at: null }]);
  });

  it('confirming takes the person out, and leaves Crawls with the crawl under Past', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    await leaveHere();

    await expectCrawlsAlone(app);
    expect(callsOf('leaveCrawl')).toBe(1);
    expect(server.members.get(crawlId)!.has(me)).toBe(false);
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
    const leftAt = server.pastMembers.get(crawlId)!.get(me)!.at;
    expect(await deviceCrawls()).toEqual([
      { id: crawlId, name: null, ended_at: null, left_at: leftAt },
    ]);
    // Nothing of it went through the outbox.
    expect(await db().all('SELECT * FROM outbox')).toEqual([]);

    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(screen.getByText('Past')).toBeTruthy();
    expect(screen.getByText(titleOf(crawlId))).toBeTruthy();
    expect(screen.getByText(LEFT)).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();
    expect(screen.queryByText(REMOVED)).toBeNull();
  });

  it('the past row opens the Past crawl as it was when the person left', async () => {
    const { app, crawlId, me } = await asMember();
    joins(crawlId, 'Cita');
    await sync();
    await openSettings();
    // She leaves a day after the crawl started.
    server.setServerClockOffset(24 * 60 * 60 * 1000);
    await leaveHere();
    await expectCrawlsAlone(app);

    await fireEvent.press(await screen.findByText(titleOf(crawlId)));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/past`);
    expect(await screen.findByText(LEFT)).toBeTruthy();
    expect(screen.queryByText('Ended')).toBeNull();
    const leftDay = formatDay(server.pastMembers.get(crawlId)!.get(me)!.at);
    expect(leftDay).not.toBe(formatDay(server.crawls.get(crawlId)!.startedAt));
    expect(screen.getByText(leftDay)).toBeTruthy();
    // Bor and Cita: she is no longer one of them.
    expect(screen.getByText('2 members · No stops')).toBeTruthy();
    expect(
      screen.getByText(
        'It is shown as it was when you left. The rest arrives when the crawl ends.',
      ),
    ).toBeTruthy();
    await fireEvent.press(button('Back'));
    expect(app.getPathname()).toBe('/crawls');
  });

  it('what happens in the crawl afterwards does not reach the leaver, until it ends', async () => {
    const { app, crawlId } = await asMember();
    await openSettings();
    await leaveHere();
    await expectCrawlsAlone(app);
    const title = titleOf(crawlId);

    server.settingsChange(crawlId, { name: 'Later' });
    joins(crawlId, 'Dora');
    await sync();
    await quietMoment();
    expect(screen.queryByText('Later')).toBeNull();
    expect(screen.getByText(title)).toBeTruthy();
    expect(await db().all('SELECT name FROM crawl_members ORDER BY name')).toEqual([
      { name: 'Bor' },
    ]);

    // The end opens all of it: the name it got, and everyone who was in it at the end.
    server.crawlEnds(crawlId);
    await sync();
    expect(await screen.findByText('Later')).toBeTruthy();
    const [row] = await deviceCrawls();
    expect(screen.getByText(`Ended ${formatDay(row!.ended_at!)}`)).toBeTruthy();
    expect(screen.queryByText(LEFT)).toBeNull();
    expect(row!.left_at).not.toBeNull();
    await fireEvent.press(screen.getByText('Later'));
    expect(await screen.findByText('Ended')).toBeTruthy();
    expect(screen.getByText('2 members · No stops')).toBeTruthy();
  });

  it('a crawl the person left opens as its Past crawl from any of its addresses', async () => {
    const { app, crawlId } = await asMember();
    await openSettings();
    await leaveHere();
    await expectCrawlsAlone(app);
    for (const page of ['map', 'crew', 'chat', 'settings', 'invite']) {
      const again = await reopenAt(`/crawl/${crawlId}/${page}`);
      await waitFor(() => expect(again.getPathname()).toBe(`/crawl/${crawlId}/past`));
      expect(await screen.findByText(LEFT)).toBeTruthy();
      expect(screen.queryByText(/not found/i)).toBeNull();
    }
  });

  it('after leaving, the app opens on Crawls and a new crawl can be started', async () => {
    const { app, crawlId } = await asMember();
    await openSettings();
    await leaveHere();
    await expectCrawlsAlone(app);

    const again = await reopenAt('/');
    await waitFor(() => expect(again.getPathname()).toBe('/crawls'));
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await waitFor(() => expect(again.getPathname()).toMatch(CRAWL_MAP));
    const second = CRAWL_MAP.exec(again.getPathname())![1]!;
    expect(second).not.toBe(crawlId);
    await waitFor(() => expect(server.crawls.has(second)).toBe(true));
    await testRouter.back('/crawls');
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect(screen.getByText(LEFT)).toBeTruthy();
  });

  it('asks again by the code and is let back in: the crawl is live again, with all of it', async () => {
    const { app, crawlId, code, me } = await asMember();
    await openSettings();
    await leaveHere();
    await expectCrawlsAlone(app);
    server.settingsChange(crawlId, { name: 'Later' });

    const again = await reopenAt(`/join/${code}`);
    // The server knows this device: the crawl shows at once.
    await fireEvent.press(await screen.findByRole('button', { name: 'Ask to join' }));
    await waitFor(() => expect(again.getPathname()).toBe('/join/waiting'));
    const request = [...server.requests.values()].find(({ status }) => status === 'waiting')!;
    expect(request).toMatchObject({ personId: me });
    server.answerRequest(request.id, 'let-in');
    await sync();
    await waitFor(() => expect(again.getPathname()).toBe(`/crawl/${crawlId}/map`));
    expect(await deviceCrawls()).toEqual([
      { id: crawlId, name: 'Later', ended_at: null, left_at: null },
    ]);
    expect(await db().all('SELECT name FROM crawl_members ORDER BY name')).toEqual([
      { name: 'Ana' },
      { name: 'Bor' },
    ]);
    await testRouter.back('/crawls');
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect(screen.queryByText('Past')).toBeNull();
  });
});

describe('"Leave the crawl", for an admin', () => {
  it('the only admin is told the role passes on, and it does', async () => {
    const { app, crawlId, me } = await asAdmin();
    const bor = joins(crawlId, 'Bor');
    joins(crawlId, 'Cita');
    await sync();
    await openSettings();
    expect(isOff('End the crawl')).toBe(false);
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.getByText(ONLY_ADMIN)).toBeTruthy();
    expect(screen.queryByText(LAST)).toBeNull();
    await fireEvent.press(button('Leave the crawl'));

    await expectCrawlsAlone(app);
    expect(server.members.get(crawlId)!.has(me)).toBe(false);
    // One of the two is the admin now (they joined in the same moment, so the ID decides).
    const admins = [...server.members.get(crawlId)!.values()].filter(({ isAdmin }) => isAdmin);
    expect(admins).toHaveLength(1);
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
    expect(await screen.findByText(LEFT)).toBeTruthy();
    // Her copy ends with the role passed on.
    const isBor = server.members.get(crawlId)!.get(bor)!.isAdmin;
    expect(await db().all('SELECT name, is_admin FROM crawl_members ORDER BY name')).toEqual([
      { name: 'Bor', is_admin: isBor ? 1 : 0 },
      { name: 'Cita', is_admin: isBor ? 0 : 1 },
    ]);
  });

  it('one of two admins is told nothing of the role', async () => {
    const { crawlId } = await asAdmin();
    const bor = joins(crawlId, 'Bor');
    const { joinedAt } = server.members.get(crawlId)!.get(bor)!;
    server.deliver(crawlId, { crawlId, personId: bor, name: 'Bor', isAdmin: true, joinedAt });
    await sync();
    await openSettings();
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(screen.queryByText(ONLY_ADMIN)).toBeNull();
  });

  it('the last member is told it ends the crawl, and it does: the crawl is under Past, ended', async () => {
    const { app, crawlId } = await asAdmin();
    await openSettings();
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.getByText(LAST)).toBeTruthy();
    expect(screen.queryByText(ONLY_ADMIN)).toBeNull();
    await fireEvent.press(button('Leave the crawl'));

    await expectCrawlsAlone(app);
    const { endedAt } = server.crawls.get(crawlId)!;
    expect(endedAt).not.toBeNull();
    expect(await deviceCrawls()).toEqual([
      { id: crawlId, name: null, ended_at: endedAt, left_at: endedAt },
    ]);
    expect(await screen.findByText(`Ended ${formatDay(endedAt!)}`)).toBeTruthy();
    expect(screen.queryByText(LEFT)).toBeNull();
    // Nobody was in it at the end, so the Past crawl counts nobody.
    await fireEvent.press(screen.getByText(titleOf(crawlId)));
    expect(await screen.findByText('Ended')).toBeTruthy();
    expect(screen.getByText('No stops')).toBeTruthy();
  });

  it('"End the crawl?" and "Leave the crawl?" are never open together', async () => {
    await asAdmin();
    await openSettings();
    await fireEvent.press(button('End the crawl'));
    expect(screen.getByText('End the crawl?')).toBeTruthy();
    expect(screen.queryByText('Leave the crawl')).toBeNull();
    await fireEvent.press(button('Cancel'));
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.getByText('Leave the crawl?')).toBeTruthy();
    expect(screen.queryByText('End the crawl')).toBeNull();
  });
});

describe('leaving with no connection', () => {
  it('the row is off, with "Needs a connection", and on again when it is back', async () => {
    const { app } = await asMember();
    await openSettings();
    await act(async () => setSystemOnline(false));
    expect(await screen.findByText('Needs a connection')).toBeTruthy();
    expect(screen.queryByText(KEEP)).toBeNull();
    expect(isOff('Leave the crawl')).toBe(true);
    await fireEvent.press(button('Leave the crawl'));
    expect(screen.queryByText('Leave the crawl?')).toBeNull();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(callsOf('leaveCrawl')).toBe(0);

    await act(async () => setSystemOnline(true));
    await waitFor(() => expect(isOff('Leave the crawl')).toBe(false));
    expect(screen.getByText(KEEP)).toBeTruthy();
  });

  it('a connection lost while the question is open turns the answer off', async () => {
    await asMember();
    await openSettings();
    await fireEvent.press(button('Leave the crawl'));
    await act(async () => setSystemOnline(false));
    expect(await screen.findByText('Needs a connection')).toBeTruthy();
    expect(isOff('Leave the crawl')).toBe(true);
    expect(isOff('Cancel')).toBe(false);
  });

  it('a server that is not reached takes nobody out, and the screen says so', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    await fireEvent.press(button('Leave the crawl'));
    server.offline(true);
    await fireEvent.press(button('Leave the crawl'));
    expect(await screen.findByText(UNREACHED)).toBeTruthy();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.members.get(crawlId)!.has(me)).toBe(true);
    expect(await deviceCrawls()).toMatchObject([{ left_at: null }]);
  });

  it('a leave whose answer was lost shows as soon as the sync pulls it', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    server.failNext('leaveCrawl', new ApiUnreachableError('lost'), { afterApplying: true });
    await leaveHere();
    await expectCrawlsAlone(app);
    expect(server.members.get(crawlId)!.has(me)).toBe(false);
    expect(await screen.findByText(LEFT)).toBeTruthy();
  });

  it.each([
    [new ApiResponseError(409, 'try_again'), 'The crawl changed at the same moment. Try again.'],
    [new ApiResponseError(500, null), 'The server could not take you out of the crawl. Try again.'],
  ])("the server's refusal is said, and the person stays in (%#)", async (failure, said) => {
    const { app } = await asMember();
    await openSettings();
    server.failNext('leaveCrawl', failure);
    await leaveHere();
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.queryByText('Leave the crawl?')).toBeNull();
    expect(isOff('Leave the crawl')).toBe(false);
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(await deviceCrawls()).toMatchObject([{ left_at: null }]);
  });

  it('a crawl the server ended meanwhile is not left: the sync that follows puts it under Past, ended', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    server.crawlEnds(crawlId);
    await leaveHere();

    // The refusal is followed by a sync, and the end it brings closes the crawl's screens.
    await expectCrawlsAlone(app);
    expect(callsOf('leaveCrawl')).toBe(1);
    expect(server.pastMembers.get(crawlId)?.has(me) ?? false).toBe(false);
    const { endedAt } = server.crawls.get(crawlId)!;
    expect(await deviceCrawls()).toEqual([
      { id: crawlId, name: null, ended_at: endedAt, left_at: null },
    ]);
    expect(await screen.findByText(`Ended ${formatDay(endedAt!)}`)).toBeTruthy();
    expect(screen.getByText('Past')).toBeTruthy();
    expect(screen.queryByText(LEFT)).toBeNull();
  });

  it('someone the server removed meanwhile does not leave: the sync that follows ends on Crawls with the notice', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    server.memberRemoved(crawlId, me);
    await leaveHere();

    await expectCrawlsAlone(app);
    expect(callsOf('leaveCrawl')).toBe(1);
    expect(await deviceCrawls()).toEqual([]);
    expect(await screen.findByText(REMOVED)).toBeTruthy();
    expect(screen.getByText(titleOf(crawlId))).toBeTruthy();
    expect(screen.queryByText('Past')).toBeNull();
    expect(screen.queryByText(LEFT)).toBeNull();
  });

  it('a leave the server did, whose sync failed, is said, and the crawl stays until the next sync', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    server.failNext('pull', new ApiUnreachableError('lost'));
    await leaveHere();
    expect(
      await screen.findByText('You left the crawl. It shows here after the next sync.'),
    ).toBeTruthy();
    expect(screen.queryByText('Leave the crawl?')).toBeNull();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.members.get(crawlId)!.has(me)).toBe(false);
    expect(await deviceCrawls()).toMatchObject([{ left_at: null }]);

    await sync();
    await expectCrawlsAlone(app);
    expect(await screen.findByText(LEFT)).toBeTruthy();
  });

  it('in a fixture there is no server to leave it on', async () => {
    const app = await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/settings?fixture=crew-member`);
    await fireEvent.press(await screen.findByRole('button', { name: 'Leave the crawl' }));
    await fireEvent.press(button('Leave the crawl'));
    expect(
      await screen.findByText('The crawl cannot be left here: this device is not syncing.'),
    ).toBeTruthy();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.calls).toEqual([]);
  });
});

describe('what the others see', () => {
  it('a member who leaves goes from the Crew tab', async () => {
    const { crawlId } = await asAdmin();
    joins(crawlId, 'Bor');
    const cita = joins(crawlId, 'Cita');
    await fireEvent.press(tab('Crew'));
    await sync();
    expect(await screen.findByText('Members · 3')).toBeTruthy();
    server.memberLeaves(crawlId, cita);
    await sync();
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    expect(screen.queryByText('Cita')).toBeNull();
    expect(screen.getByText('Bor')).toBeTruthy();
  });

  it('a member who is removed goes from the Crew tab, and nothing says how', async () => {
    const { crawlId } = await asAdmin();
    const bor = joins(crawlId, 'Bor');
    await fireEvent.press(tab('Crew'));
    await sync();
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    server.memberRemoved(crawlId, bor);
    await sync();
    expect(await screen.findByText('Members · 1')).toBeTruthy();
    expect(screen.queryByText('Bor')).toBeNull();
    expect(screen.queryByText(/removed/i)).toBeNull();
  });

  it('the only admin leaves: the member who is one now sees it, and can end the crawl', async () => {
    const { crawlId } = await asMember();
    const [bor] = [...server.members.get(crawlId)!.keys()];
    await fireEvent.press(tab('Crew'));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    expect(screen.getAllByText('Admin')).toHaveLength(1);
    server.memberLeaves(crawlId, bor!);
    await sync();
    expect(await screen.findByText('Members · 1')).toBeTruthy();
    expect(screen.queryByText('Bor')).toBeNull();
    expect(screen.getAllByText('Admin')).toHaveLength(1);
    await fireEvent.press(button('Crawl settings'));
    expect(await screen.findByRole('button', { name: 'End the crawl' })).toBeTruthy();
    expect(screen.queryByText('Only an admin can change these.')).toBeNull();
  });
});

describe('being removed from a crawl', () => {
  const nothingLeft = async (crawlId: string) => {
    expect(await deviceCrawls()).toEqual([]);
    for (const table of ['crawl_members', 'crawl_details', 'crawl_join_requests']) {
      expect(await db().all(`SELECT * FROM ${table}`)).toEqual([]);
    }
    expect(await db().all('SELECT feed FROM feed_positions')).toEqual([{ feed: 'person' }]);
    expect(await db().all('SELECT crawl_id, closed FROM removal_notices')).toEqual([
      { crawl_id: crawlId, closed: 0 },
    ]);
  };

  const removedNotice = async (crawlId: string) => {
    expect(await screen.findByText(REMOVED)).toBeTruthy();
    expect(screen.getByText(titleOf(crawlId))).toBeTruthy();
    expect(screen.getByText('Going out?')).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();
    expect(screen.queryByText('Past')).toBeNull();
  };

  it.each(['Crew', 'Chat', 'Map'])(
    'with the %s tab open: the crawl closes, and Crawls says so',
    async (name) => {
      const { app, crawlId, me } = await asMember();
      await fireEvent.press(tab(name));
      server.memberRemoved(crawlId, me);
      await sync();
      await expectCrawlsAlone(app);
      await removedNotice(crawlId);
      await nothingLeft(crawlId);
    },
  );

  it('with its settings open, over the tabs: the same, and one Crawls only', async () => {
    const { app, crawlId, me } = await asMember();
    await openSettings();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await removedNotice(crawlId);
    expect(screen.getAllByText('Going out?')).toHaveLength(1);
  });

  it('with its invite open: the same', async () => {
    const { app, crawlId, me } = await asMember();
    await fireEvent.press(tab('Crew'));
    await fireEvent.press(screen.getByRole('link', { name: 'Invite' }));
    await waitFor(() => expect(app.getPathname()).toMatch(/\/invite$/));
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await removedNotice(crawlId);
  });

  it('with Crawls open: the live card goes and the notice comes', async () => {
    const { app, crawlId, me } = await asMember();
    await testRouter.back('/crawls');
    expect(await screen.findByText('Live now')).toBeTruthy();
    server.memberRemoved(crawlId, me);
    await sync();
    await removedNotice(crawlId);
    expect(app.getPathname()).toBe('/crawls');
    await nothingLeft(crawlId);
  });

  it('with Crawls open, it shows by itself: Crawls asks every few seconds while a crawl is on', async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'active' });
    const { crawlId, me } = await asMember();
    await testRouter.back('/crawls');
    expect(await screen.findByText('Live now')).toBeTruthy();
    const pulls = callsOf('pull');
    server.memberRemoved(crawlId, me);
    expect(await screen.findByText(REMOVED, {}, { timeout: 9000 })).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();
    // In no crawl any more: nothing is asked by itself from here on.
    const after = callsOf('pull');
    expect(after).toBeGreaterThan(pulls);
    const since = Date.now();
    await waitFor(() => expect(Date.now() - since).toBeGreaterThan(4500), { timeout: 9000 });
    expect(callsOf('pull')).toBe(after);
  }, 30_000);

  it('while the app was closed: it opens on Crawls, with the notice', async () => {
    const { crawlId, me } = await asMember();
    await cleanup();
    await closeSharedAppData();
    server.memberRemoved(crawlId, me);
    const app = await renderApp('/');
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await removedNotice(crawlId);
    await nothingLeft(crawlId);
  });

  it('the crawl named as it was then, and never who removed them', async () => {
    const { app, crawlId, me } = await asMember();
    server.settingsChange(crawlId, { name: 'Stag night' });
    await sync();
    server.memberRemoved(crawlId, me);
    server.settingsChange(crawlId, { name: 'Later' });
    await sync();
    await expectCrawlsAlone(app);
    expect(await screen.findByText(REMOVED)).toBeTruthy();
    expect(screen.getByText('Stag night')).toBeTruthy();
    expect(screen.queryByText('Later')).toBeNull();
    expect(screen.queryByText(/Bor/)).toBeNull();
  });

  it('the notice stays until it is closed, and then stays closed', async () => {
    const { app, crawlId, me } = await asMember();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await reopenAt('/crawls');
    expect(await screen.findByText(REMOVED)).toBeTruthy();

    await fireEvent.press(button(`Close the notice about ${titleOf(crawlId)}`));
    await waitFor(() => expect(screen.queryByText(REMOVED)).toBeNull());
    expect(await db().all('SELECT closed FROM removal_notices')).toEqual([{ closed: 1 }]);
    await sync();
    await reopenAt('/crawls');
    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(screen.queryByText(REMOVED)).toBeNull();
  });

  it('the notice closes with no connection', async () => {
    const { app, crawlId, me } = await asMember();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await screen.findByText(REMOVED);
    await act(async () => setSystemOnline(false));
    await fireEvent.press(button(`Close the notice about ${titleOf(crawlId)}`));
    await waitFor(() => expect(screen.queryByText(REMOVED)).toBeNull());
  });

  it('what waits in the outbox is still sent: a name is the person’s, not the crawl’s', async () => {
    const { app, crawlId, me } = await asMember();
    server.offline(true);
    await act(async () => setName(db(), 'Anna'));
    expect(await db().all('SELECT type FROM outbox')).toEqual([{ type: 'set-name' }]);
    server.memberRemoved(crawlId, me);
    server.offline(false);
    await sync();
    await expectCrawlsAlone(app);
    await eventually(async () => expect(await db().all('SELECT type FROM outbox')).toEqual([]));
    expect(server.persons.get(me)).toEqual({ name: 'Anna' });
    expect(await db().get('SELECT name, server_name FROM me')).toEqual({
      name: 'Anna',
      server_name: 'Anna',
    });
    await nothingLeft(crawlId);
  });

  it('the join link says "not found" to them, as for a code no crawl has', async () => {
    const { app, crawlId, code, me } = await asMember();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await screen.findByText(REMOVED);

    // The server knows this device, so the page looks the code up at once.
    await reopenAt(`/join/${code}`);
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask to join' })).toBeNull();
    expect(callsOf('askToJoin')).toBe(1);
    expect(server.requests.size).toBe(0);
  });

  // The join page no longer leads a removed person to "Ask to join" (above); the server still
  // takes their request, so this one asks with the call itself.
  it('asks again, and is let back in by an admin: the notice goes', async () => {
    const { app, crawlId, code, me } = await asMember();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await screen.findByText(REMOVED);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await askToJoin(appData(), db(), code);
    });
    expect(outcome).toBe('asked');
    // Only an admin answers someone who was removed, whatever the crawl's setting.
    const again = await reopenAt('/join/waiting');
    expect(await screen.findByText('Waiting for an admin to let you in')).toBeTruthy();
    const request = [...server.requests.values()].find(({ status }) => status === 'waiting')!;
    server.answerRequest(request.id, 'let-in');
    await sync();
    await waitFor(() => expect(again.getPathname()).toBe(`/crawl/${crawlId}/map`));
    await testRouter.back('/crawls');
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect(screen.queryByText(REMOVED)).toBeNull();
  });

  it('a new crawl can be started at once', async () => {
    const { app, crawlId, me } = await asMember();
    server.memberRemoved(crawlId, me);
    await sync();
    await expectCrawlsAlone(app);
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  });
});

describe('the fixtures', () => {
  it('left a crawl: Crawls offers a start, and has the crawl under Past', async () => {
    const app = await renderApp('/crawls?fixture=left-crawl');
    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(screen.getByText('Stag night')).toBeTruthy();
    expect(screen.getByText(LEFT)).toBeTruthy();
    await fireEvent.press(screen.getByText('Stag night'));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`));
  });

  it('left a crawl: its Past crawl, and its tabs lead there', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/past?fixture=left-crawl`);
    expect(await screen.findByText(LEFT)).toBeTruthy();
    expect(screen.getByText('2 members · No stops')).toBeTruthy();
    const app = await reopenAt(`/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=left-crawl`);
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`));
  });

  it('removed: the notice, which closes, and nothing else of the crawl', async () => {
    await renderApp('/crawls?fixture=removed');
    expect(await screen.findByText(REMOVED)).toBeTruthy();
    expect(screen.getByText('Stag night')).toBeTruthy();
    expect(screen.getByText('Going out?')).toBeTruthy();
    expect(screen.queryByText('Past')).toBeNull();
    await fireEvent.press(button('Close the notice about Stag night'));
    await waitFor(() => expect(screen.queryByText(REMOVED)).toBeNull());
    expect(screen.getByText('Going out?')).toBeTruthy();
  });
});
