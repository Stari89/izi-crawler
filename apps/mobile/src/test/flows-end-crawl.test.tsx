import { act, cleanup, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { crawlTitle } from '@/data/crawls';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';
import { formatDay } from '@/lib/dates';
import { PAST_CRAWL_ID } from '@/sample';

import { renderApp } from './render-app';

jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));

const envUrl = process.env.EXPO_PUBLIC_API_URL;
let server: FakeServer;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'http://sync.test';
  server = createFakeServer();
  jest.mocked(createHttpApi).mockReturnValue(server);
});

afterEach(() => {
  if (envUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = envUrl;
  resetOnline();
});

const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const NO_SUCH_CRAWL = '00000000-0000-7000-8000-00000000dead';

// The app's own database, as the screens have it.
const appDatabase = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  }).database;
const deviceCrawl = (crawlId: string) =>
  appDatabase().get<{ started_at: string; ended_at: string | null }>(
    'SELECT started_at, ended_at FROM crawls WHERE id = ?',
    [crawlId],
  );
const callsOf = (call: string) => server.calls.filter((made) => made.call === call).length;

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

// What the device does when the connection comes back: one more sync.
async function connectionReturns() {
  await act(async () => setSystemOnline(false));
  await act(async () => setSystemOnline(true));
}

// The app is closed and opened again at `url`, on the same device.
async function reopenAt(url: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(url);
}

type App = Awaited<ReturnType<typeof renderApp>>;

// A crawl started from Crawls, sent, and with its record back on the device. The map is open.
async function inACrawl(): Promise<{ app: App; crawlId: string }> {
  const app = await renderApp('/crawls');
  await fireEvent.press(await screen.findByText('Start a crawl'));
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  await fireEvent.press(button('Continue'));
  await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  const crawlId = CRAWL_MAP.exec(app.getPathname())![1]!;
  await eventually(async () =>
    expect(
      await appDatabase().get('SELECT pending_action_id AS p FROM crawls WHERE id = ?', [crawlId]),
    ).toEqual({ p: null }),
  );
  return { app, crawlId };
}

async function openSettings() {
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(button('Crawl settings'));
  await screen.findByLabelText('Name');
}

async function inSettings() {
  const crawl = await inACrawl();
  await openSettings();
  return crawl;
}

// The title and the day are made on this device's clock, so the tests hold in any time zone.
async function shownOf(crawlId: string) {
  const row = (await deviceCrawl(crawlId))!;
  return {
    title: crawlTitle({ name: null, startedAt: row.started_at }),
    day: row.ended_at === null ? null : formatDay(row.ended_at),
  };
}

async function expectCrawlsAlone(app: App) {
  await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  await quietMoment();
  expect(app.getPathname()).toBe('/crawls');
  expect(testRouter.canGoBack()).toBe(false);
  expect(screen.queryByText(/not found/i)).toBeNull();
}

describe('Crawl settings of a crawl the server has', () => {
  it('offers "End the crawl", and no "Discard"', async () => {
    await inSettings();
    expect(screen.getByText('The crawl')).toBeTruthy();
    expect(button('End the crawl')).toBeEnabled();
    expect(screen.queryByText('Discard')).toBeNull();
    expect(screen.queryByText('Needs a connection')).toBeNull();
  });

  it('asks first, and "Cancel" leaves the crawl as it is', async () => {
    const { app, crawlId } = await inSettings();
    await fireEvent.press(button('End the crawl'));
    expect(screen.getByText('End the crawl?')).toBeTruthy();
    expect(
      screen.getByText(
        'It ends for everyone and moves to your past crawls. This cannot be undone.',
      ),
    ).toBeTruthy();
    await quietMoment();
    expect(callsOf('endCrawl')).toBe(0);

    await fireEvent.press(button('Cancel'));
    expect(screen.queryByText('End the crawl?')).toBeNull();
    expect(button('End the crawl')).toBeEnabled();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
    expect((await deviceCrawl(crawlId))!.ended_at).toBeNull();
  });

  it('confirming ends it on the server and the device, and leaves Crawls with the crawl under Past', async () => {
    const { app, crawlId } = await inSettings();
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));

    await expectCrawlsAlone(app);
    const { endedAt } = server.crawls.get(crawlId)!;
    expect(endedAt).not.toBeNull();
    expect((await deviceCrawl(crawlId))!.ended_at).toBe(endedAt);
    expect(callsOf('endCrawl')).toBe(1);

    const { title, day } = await shownOf(crawlId);
    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(screen.getByText('Past')).toBeTruthy();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(`Ended ${day}`)).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();

    // The feed brings the same record, and the outbox had nothing to do with it.
    await connectionReturns();
    await quietMoment();
    expect((await deviceCrawl(crawlId))!.ended_at).toBe(endedAt);
    expect(await appDatabase().all('SELECT * FROM outbox')).toEqual([]);
    expect(app.getPathname()).toBe('/crawls');
  });

  it('the past row opens the Past crawl, with Crawls beneath', async () => {
    const { app, crawlId } = await inSettings();
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));
    await expectCrawlsAlone(app);
    const { title, day } = await shownOf(crawlId);

    await fireEvent.press(await screen.findByText(title));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/past`);
    expect(await screen.findByText('Ended')).toBeTruthy();
    expect(screen.getByText(day!)).toBeTruthy();
    expect(screen.getByText('1 member · No stops')).toBeTruthy();
    expect(screen.queryByText('Watch the montage')).toBeNull();
    expect(screen.queryByText('Map of the stops')).toBeNull();

    await fireEvent.press(button('Back'));
    expect(app.getPathname()).toBe('/crawls');
  });

  it('after the end the app opens on Crawls, and a new crawl can start', async () => {
    const { app, crawlId } = await inSettings();
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));
    await expectCrawlsAlone(app);

    const again = await reopenAt('/');
    await waitFor(() => expect(again.getPathname()).toBe('/crawls'));
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await waitFor(() => expect(again.getPathname()).toMatch(CRAWL_MAP));
    const second = CRAWL_MAP.exec(again.getPathname())![1]!;
    expect(second).not.toBe(crawlId);
    await waitFor(() => expect(server.crawls.get(second)?.endedAt).toBeNull());

    // The ended one stays under Past.
    await fireEvent.press(button('Back'));
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect(screen.getByText('Past')).toBeTruthy();
  });

  it('a start the server took, whose record has not come back, can be ended too', async () => {
    const app = await renderApp('/crawls');
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
    await fireEvent.press(button('Continue'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    const crawlId = CRAWL_MAP.exec(app.getPathname())![1]!;
    await eventually(async () =>
      expect(await appDatabase().all('SELECT 1 FROM outbox')).toEqual([]),
    );
    expect(
      await appDatabase().get('SELECT 1 AS p FROM crawls WHERE pending_action_id IS NOT NULL'),
    ).toEqual({ p: 1 });

    await openSettings();
    expect(screen.queryByText('Discard')).toBeNull();
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));
    await expectCrawlsAlone(app);
    expect(server.crawls.get(crawlId)!.endedAt).not.toBeNull();
    expect(await screen.findByText('Past')).toBeTruthy();
  });

  it('a member who is not an admin is not offered it', async () => {
    const { crawlId } = await inACrawl();
    const [personId] = [...server.persons.keys()];
    const row = await appDatabase().get<{ joined_at: string }>(
      'SELECT joined_at FROM crawl_members WHERE crawl_id = ?',
      [crawlId],
    );
    server.deliver(crawlId, {
      crawlId,
      personId: personId!,
      name: 'Ana',
      isAdmin: false,
      joinedAt: row!.joined_at,
    });
    await connectionReturns();
    await eventually(async () =>
      expect(await appDatabase().get('SELECT is_admin FROM crawl_members')).toEqual({
        is_admin: 0,
      }),
    );
    await openSettings();
    expect(screen.queryByText('End the crawl')).toBeNull();
    expect(button('Leave the crawl')).toBeEnabled();
  });
});

describe('ending with no connection', () => {
  it('the row is off, with "Needs a connection"', async () => {
    const { app } = await inSettings();
    await act(async () => setSystemOnline(false));
    // All three rows of "The crawl" say why they are off.
    expect(await screen.findAllByText('Needs a connection')).toHaveLength(3);
    expect(button('End the crawl').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(button('End the crawl'));
    expect(screen.queryByText('End the crawl?')).toBeNull();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(callsOf('endCrawl')).toBe(0);

    await act(async () => setSystemOnline(true));
    await waitFor(() => expect(button('End the crawl')).toBeEnabled());
    expect(screen.queryByText('Needs a connection')).toBeNull();
  });

  it('a connection lost while the question is open turns the answer off', async () => {
    await inSettings();
    await fireEvent.press(button('End the crawl'));
    await act(async () => setSystemOnline(false));
    expect(await screen.findByText('Needs a connection')).toBeTruthy();
    expect(button('End the crawl').props.accessibilityState).toMatchObject({ disabled: true });
    expect(button('Cancel')).toBeEnabled();
  });

  it('a server that is not reached ends nothing, the screen says so, and it works once it is back', async () => {
    const { app, crawlId } = await inSettings();
    await fireEvent.press(button('End the crawl'));
    server.offline(true);
    await fireEvent.press(button('End the crawl'));

    expect(
      await screen.findByText('Could not reach the server. Try again when you are back online.'),
    ).toBeTruthy();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
    expect((await deviceCrawl(crawlId))!.ended_at).toBeNull();
    // The sync found out too: the rows are off until the server answers again.
    expect(await screen.findAllByText('Needs a connection')).toHaveLength(3);

    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect(button('End the crawl')).toBeEnabled());
    await fireEvent.press(button('End the crawl'));
    expect(
      screen.queryByText('Could not reach the server. Try again when you are back online.'),
    ).toBeNull();
    await fireEvent.press(button('End the crawl'));
    await expectCrawlsAlone(app);
    expect(server.crawls.get(crawlId)!.endedAt).not.toBeNull();
  });

  it('an end whose answer was lost shows as soon as the sync pulls it', async () => {
    const { app, crawlId } = await inSettings();
    server.failNext('endCrawl', new ApiUnreachableError('lost'), { afterApplying: true });
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));

    await expectCrawlsAlone(app);
    const { endedAt } = server.crawls.get(crawlId)!;
    expect(endedAt).not.toBeNull();
    expect((await deviceCrawl(crawlId))!.ended_at).toBe(endedAt);
    expect(await screen.findByText('Past')).toBeTruthy();
  });

  it.each([
    [new ApiResponseError(403, 'not_admin'), 'Only an admin can end the crawl.'],
    [new ApiResponseError(500, null), 'The server could not end the crawl. Try again.'],
  ])("the server's refusal is said, and the crawl stays (%#)", async (failure, said) => {
    const { app, crawlId } = await inSettings();
    server.failNext('endCrawl', failure);
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));
    expect(await screen.findByText(said)).toBeTruthy();
    expect(button('End the crawl')).toBeEnabled();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect((await deviceCrawl(crawlId))!.ended_at).toBeNull();
  });
});

describe('a crawl that ends elsewhere while it is open', () => {
  it('on its tabs: the app leaves for Crawls, alone on the stack', async () => {
    const { app, crawlId } = await inACrawl();
    server.crawlEnds(crawlId);
    await connectionReturns();
    await expectCrawlsAlone(app);
    expect(await screen.findByText('Past')).toBeTruthy();
    expect(screen.getAllByText('Going out?')).toHaveLength(1);
  });

  it('on its settings, with the tabs beneath: the same, and one Crawls only', async () => {
    const { app, crawlId } = await inSettings();
    server.crawlEnds(crawlId);
    await connectionReturns();
    await expectCrawlsAlone(app);
    expect(await screen.findByText('Past')).toBeTruthy();
    expect(screen.getAllByText('Going out?')).toHaveLength(1);
  });
});

describe('an ended crawl opened by its address', () => {
  const at = (page: string, fixture: string) =>
    `/crawl/${FIXTURE_CRAWL_ID}/${page}?fixture=${fixture}`;
  const ENDED_TITLE = crawlTitle({ name: null, startedAt: '2026-12-11T19:10:00.000Z' });
  const ENDED_DAY = formatDay('2026-12-12T00:30:00.000Z');

  it('its Past crawl shows the day it ended, its one member and no stops', async () => {
    await renderApp(at('past', 'ended-crawl'));
    expect(await screen.findByText('Ended')).toBeTruthy();
    expect(screen.getByText(ENDED_TITLE)).toBeTruthy();
    expect(screen.getByText(ENDED_DAY)).toBeTruthy();
    expect(screen.getByText('1 member · No stops')).toBeTruthy();
    expect(screen.queryByText('Watch the montage')).toBeNull();
  });

  it.each(['map', 'stops', 'chat', 'crew', 'settings'])(
    'its %s leads to the Past crawl',
    async (page) => {
      const app = await renderApp(at(page, 'ended-crawl'));
      await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`));
      expect(await screen.findByText('Ended')).toBeTruthy();
      expect(screen.queryByText(/not found/i)).toBeNull();
      expect(testRouter.canGoBack()).toBe(false);
    },
  );
});

describe('the Past crawl of a crawl that is not past', () => {
  it('a crawl that is still on leads to its map', async () => {
    const app = await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/past?fixture=in-a-crawl`);
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/map`));
    expect(tab('Map')).toBeTruthy();
  });

  it.each([
    ['a start the server refused', `/crawl/${FIXTURE_CRAWL_ID}/past?fixture=start-refused`],
    ['a crawl the device does not have', `/crawl/${NO_SUCH_CRAWL}/past`],
  ])('%s is not found', async (_what, url) => {
    await renderApp(url);
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
  });

  it('the sample past crawl keeps its montage', async () => {
    await renderApp(`/crawl/${PAST_CRAWL_ID}/past`);
    expect(await screen.findByText('Watch the montage')).toBeTruthy();
  });
});

describe('the fixtures', () => {
  it('in a crawl: "End the crawl" is offered, and a fixture has no server to end it on', async () => {
    const app = await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/settings?fixture=in-a-crawl`);
    await fireEvent.press(await screen.findByRole('button', { name: 'End the crawl' }));
    await fireEvent.press(button('End the crawl'));
    expect(
      await screen.findByText('The crawl cannot be ended here: this device is not syncing.'),
    ).toBeTruthy();
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(server.calls).toEqual([]);
  });

  // The screens beneath stay mounted while a later address names another fixture, and read the
  // same crawl ID from it. This shows that the journey ends on the right screens. It does not
  // show that a screen beneath keeps from redirecting: this router lets it redirect without
  // moving the screen on top, and the phones do not. That rule is tested where the router is
  // replaced, in src/components/real-crawl/use-ended-exit.test.tsx.
  it('an address that names another fixture opens its screen over the ones beneath', async () => {
    const past = `/crawl/${FIXTURE_CRAWL_ID}/past?fixture=ended-crawl`;
    const settings = `/crawl/${FIXTURE_CRAWL_ID}/settings?fixture=in-a-crawl`;
    const app = await renderApp(past);
    expect(await screen.findByText('Ended')).toBeTruthy();

    await act(async () => router.push(settings));
    expect(await screen.findByRole('button', { name: 'End the crawl' })).toBeTruthy();
    await quietMoment();
    expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/settings`);

    await act(async () => router.push(past));
    await waitFor(() => expect(screen.getAllByText('Ended').length).toBeGreaterThan(0));
    await quietMoment();
    expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`);

    await act(async () => router.push(`/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=in-a-crawl`));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/crew`));
    await quietMoment();
    expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/crew`);
    expect(screen.queryByText('Going out?')).toBeNull();
  });

  // Seen on Android with addresses opened one after the other. An address of the tabs goes back
  // to the tabs that are already in the stack. Their navigator must stay mounted while the
  // database changes, or it starts again without the address's `fixture`, and every screen then
  // reads the device's own database: "Crawl not found".
  it('an address that goes back to tabs beneath, in another fixture, keeps that fixture', async () => {
    const at = (page: string, fixture: string) =>
      `/crawl/${FIXTURE_CRAWL_ID}/${page}?fixture=${fixture}` as const;
    const app = await renderApp(at('past', 'ended-crawl'));
    expect(await screen.findByText('Ended')).toBeTruthy();
    await act(async () => router.push(at('chat', 'started-offline')));
    expect(await screen.findByText('Ana started the crawl')).toBeTruthy();
    await act(async () => router.push(at('settings', 'in-a-crawl')));
    expect(await screen.findByRole('button', { name: 'End the crawl' })).toBeTruthy();

    // Back to the tabs, on another tab and in the fixture where the crawl has ended.
    await act(async () => router.dismissTo(at('map', 'ended-crawl')));
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`));
    await quietMoment();
    expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/past`);
    expect(screen.queryByText('Crawl not found')).toBeNull();
    expect(screen.getAllByText('Ended').length).toBeGreaterThan(0);

    // And to the tabs of a fixture where it is on.
    await act(async () => router.push(at('crew', 'in-a-crawl')));
    expect(await screen.findByText('Members · 1')).toBeTruthy();
    await act(async () => router.push(at('settings', 'in-a-crawl')));
    await screen.findByRole('button', { name: 'End the crawl' });
    await act(async () => router.dismissTo(at('stops', 'started-offline')));
    expect(await screen.findByText('No stops yet')).toBeTruthy();
    await quietMoment();
    expect(screen.queryByText('Crawl not found')).toBeNull();
    expect(app.getPathname()).toBe(`/crawl/${FIXTURE_CRAWL_ID}/stops`);
  });

  it('started offline: "Discard", and no "End the crawl"', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/settings?fixture=started-offline`);
    expect(await screen.findByRole('button', { name: 'Discard' })).toBeEnabled();
    expect(screen.queryByText('End the crawl')).toBeNull();
  });
});
