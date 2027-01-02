import { act, cleanup, waitFor } from '@testing-library/react-native';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { crawlTitle } from '@/data/crawls';
import { resetOnline, setSystemOnline } from '@/data/online';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';
import { ACTIVE_CRAWL_ID } from '@/sample';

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

// The app's own database, as the screens have it.
const appDatabase = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  }).database;
const outboxTypes = async () =>
  (await appDatabase().all<{ type: string }>('SELECT type FROM outbox ORDER BY seq')).map(
    (row) => row.type,
  );
const deviceCrawls = () =>
  appDatabase().all<{ id: string; started_at: string; pending_action_id: string | null }>(
    'SELECT id, started_at, pending_action_id FROM crawls',
  );

// From Crawls: the card's "Start a crawl", the name the first time, and the crawl is open.
async function startFromHome(app: Awaited<ReturnType<typeof renderApp>>, name = 'Ana') {
  await fireEvent.press(await screen.findByText('Start a crawl'));
  expect(app.getPathname()).toBe('/who');
  await fireEvent.changeText(screen.getByLabelText('Your name'), name);
  await fireEvent.press(button('Continue'));
  await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  return CRAWL_MAP.exec(app.getPathname())![1]!;
}

// The title the crawl shows: made from its start, as the device has it.
async function titleOf(crawlId: string) {
  const row = (await deviceCrawls()).find((crawl) => crawl.id === crawlId)!;
  return crawlTitle({ name: null, startedAt: row.started_at });
}

// The app is closed and opened again at `url`, on the same device.
async function reopenAt(url: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(url);
}

// Long enough for a sync that should not have started to have made its first call: nothing on
// the way to it waits on a timer, and each turn here lets every waiting promise go on.
async function quietMoment() {
  for (let turn = 0; turn < 200; turn++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// The fixtures' crawls have no name: their title depends on the time zone the tests run in.
const FIXTURE_TITLE = crawlTitle({ name: null, startedAt: '2026-12-18T19:10:00.000Z' });
const ENDED_FIXTURE_TITLE = crawlTitle({ name: null, startedAt: '2026-12-11T19:10:00.000Z' });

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

// What the device does when the connection comes back: one more sync.
async function connectionReturns() {
  await act(async () => setSystemOnline(false));
  await act(async () => setSystemOnline(true));
}

describe('Home, before any crawl', () => {
  it('offers to start one, and shows no sample crawl', async () => {
    await renderApp('/crawls');
    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(button('Start a crawl')).toBeTruthy();
    expect(screen.getByText('Planned and past crawls will show up here.')).toBeTruthy();
    for (const gone of ['Live now', 'Planned', 'Past', 'Offline']) {
      expect(screen.queryByText(gone)).toBeNull();
    }
    await quietMoment();
    expect(server.calls).toEqual([]);
  });
});

describe('starting a crawl', () => {
  it('the first time asks for the name, then opens the real crawl with only Crawls beneath', async () => {
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);
    expect(crawlId).not.toBe(ACTIVE_CRAWL_ID);

    // The title row: the made name, back, and nothing of what is not built.
    expect(await screen.findByText(await titleOf(crawlId))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'SOS' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check in' })).toBeTruthy();
    expect(screen.queryByText(/Crew is at/)).toBeNull();
    for (const name of ['Map', 'Stops', 'Chat', 'Crew']) expect(tab(name)).toBeTruthy();

    // The server gets the name and the crawl, and the device has its record.
    await waitFor(() => expect([...server.crawls.keys()]).toEqual([crawlId]));
    expect([...server.persons.values()].map((person) => person.name)).toEqual(['Ana']);
    await eventually(async () =>
      expect(await deviceCrawls()).toMatchObject([{ id: crawlId, pending_action_id: null }]),
    );
    expect(await outboxTypes()).toEqual([]);

    await fireEvent.press(button('Back'));
    expect(app.getPathname()).toBe('/crawls');
    expect(testRouter.canGoBack()).toBe(false);
  });

  it('the four tabs show only what is true', async () => {
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);

    await fireEvent.press(tab('Stops'));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/stops`);
    expect(screen.getByText('No stops yet')).toBeTruthy();
    expect(screen.queryByText('Add a stop')).toBeNull();

    await fireEvent.press(tab('Chat'));
    expect(screen.getByText('Ana started the crawl')).toBeTruthy();
    expect(screen.queryByPlaceholderText(/message/i)).toBeNull();

    await fireEvent.press(tab('Crew'));
    expect(screen.getByText('Members · 1')).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByText('Admin')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invite' })).toBeTruthy();
    for (const gone of ["I'm heading home", 'Share my location', 'Directions']) {
      expect(screen.queryByText(gone)).toBeNull();
    }

    await eventually(async () =>
      expect(await deviceCrawls()).toMatchObject([{ pending_action_id: null }]),
    );
    await fireEvent.press(button('Crawl settings'));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/settings`);
    const name = screen.getByLabelText('Name');
    // No name of its own yet: the field is empty over the made one, for the admin to fill.
    expect(name.props).toMatchObject({ value: '', placeholder: await titleOf(crawlId) });
    // Sent: nothing to discard, and it can be left or ended.
    for (const gone of ['Discard', 'Save as a route', 'Mute notifications']) {
      expect(screen.queryByText(gone)).toBeNull();
    }
    expect(button('Leave the crawl')).toBeEnabled();
    expect(button('End the crawl')).toBeEnabled();
  });

  it('with a name already, the plus sheet starts it in one tap', async () => {
    const app = await renderApp('/crawls');
    const first = await startFromHome(app);
    // Out of that crawl, so that a new one can be started.
    await waitFor(() => expect(server.crawls.size).toBe(1));
    server.crawlEnds(first);
    await fireEvent.press(button('Back'));
    await connectionReturns();
    expect(await screen.findByText('Going out?')).toBeTruthy();

    await fireEvent.press(button('Crawl!'));
    await fireEvent.press(screen.getByText('Start a crawl'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    expect(CRAWL_MAP.exec(app.getPathname())![1]).not.toBe(first);
    await fireEvent.press(button('Back'));
    expect(app.getPathname()).toBe('/crawls');
    expect(testRouter.canGoBack()).toBe(false);
    // The ended one is under Past.
    expect(screen.getByText('Past')).toBeTruthy();
    expect(screen.getByText(/^Ended /)).toBeTruthy();
  });
});

describe('while in a crawl', () => {
  it('Home shows it live, with the way back to it', async () => {
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);
    await waitFor(() => expect(server.crawls.size).toBe(1));
    await fireEvent.press(button('Back'));

    expect(screen.getByText('Live now')).toBeTruthy();
    expect(screen.getByText(await titleOf(crawlId))).toBeTruthy();
    await waitFor(() => expect(screen.getByText('No stops yet')).toBeTruthy());
    expect(screen.queryByText('Start a crawl')).toBeNull();
    await fireEvent.press(button('Back to crawl'));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`);
    await testRouter.back('/crawls');
  });

  it('pulling Crawls down asks the server for anything new', async () => {
    const app = await renderApp('/crawls');
    await startFromHome(app);
    await waitFor(() => expect(server.crawls.size).toBe(1));
    await fireEvent.press(button('Back'));
    await waitFor(() => expect(screen.getByText('No stops yet')).toBeTruthy());
    const before = server.calls.length;
    const { refreshControl } = screen.getByTestId('crawls-list').props;
    await act(async () => refreshControl.props.onRefresh());
    await waitFor(() => expect(server.calls.slice(before).map((c) => c.call)).toContain('pull'));
  });

  it('"Who are you?" opened again starts no second crawl: it leads to Crawls', async () => {
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);
    await waitFor(() => expect(server.crawls.size).toBe(1));
    const again = await reopenAt('/who');
    await fireEvent.press(await screen.findByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(again.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect((await deviceCrawls()).map((crawl) => crawl.id)).toEqual([crawlId]);
  });

  it('the plus sheet offers neither starting nor joining', async () => {
    const app = await renderApp('/crawls');
    await startFromHome(app);
    await fireEvent.press(button('Back'));
    await fireEvent.press(button('Crawl!'));

    expect(button('Start a crawl')).toBeDisabled();
    expect(button('Join a crawl')).toBeDisabled();
    expect(screen.getAllByText('You are in a crawl')).toHaveLength(2);
    await fireEvent.press(button('Start a crawl'));
    await fireEvent.press(button('Join a crawl'));
    expect(app.getPathname()).toBe('/new');
    expect(await deviceCrawls()).toHaveLength(1);
    expect(button('Plan a crawl')).toBeEnabled();
  });

  it('the app opens straight to it, with Crawls beneath', async () => {
    const first = await renderApp('/crawls');
    const crawlId = await startFromHome(first);
    await waitFor(() => expect(server.crawls.size).toBe(1));

    const app = await reopenAt('/');
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
    await fireEvent.press(button('Back'));
    expect(app.getPathname()).toBe('/crawls');
    expect(testRouter.canGoBack()).toBe(false);
  });

  it('a new name shows on Crew at once; the chat keeps the name the crawl started with', async () => {
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);
    await waitFor(() => expect(server.crawls.size).toBe(1));
    server.offline(true);
    await fireEvent.press(button('Back'));
    await fireEvent.press(screen.getByLabelText('Profile'));
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Bo');
    await fireEvent(screen.getByLabelText('Your name'), 'blur');
    await screen.findByText('Waiting to send');
    await testRouter.back('/crawls');
    await fireEvent.press(button('Back to crawl'));
    await fireEvent.press(tab('Crew'));
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/crew`);
    expect(screen.getByText('Bo')).toBeTruthy();
    await fireEvent.press(tab('Chat'));
    // The line is from the crawl's details, which have the name as it was at the start.
    expect(screen.getByText('Ana started the crawl')).toBeTruthy();
  });
});

describe('with no connection', () => {
  it('a crawl starts at once, waits to be sent, and is sent when the connection is back', async () => {
    server.offline(true);
    const app = await renderApp('/crawls');
    const crawlId = await startFromHome(app);
    // The first try to reach the API failed.
    expect(await screen.findByText('Offline')).toBeTruthy();
    expect(await outboxTypes()).toEqual(['set-name', 'start-crawl']);
    expect(server.crawls.size).toBe(0);

    await fireEvent.press(button('Back'));
    expect(screen.getByText('Live now')).toBeTruthy();
    expect(screen.getByText('Waiting to send')).toBeTruthy();
    expect(screen.getByText('Offline')).toBeTruthy();

    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect([...server.crawls.keys()]).toEqual([crawlId]));
    await waitFor(() => expect(screen.getByText('No stops yet')).toBeTruthy());
    expect(screen.queryByText('Waiting to send')).toBeNull();
    expect(screen.queryByText('Offline')).toBeNull();
    // The start keeps the time it happened on the device.
    const [row] = await deviceCrawls();
    expect(server.crawls.get(crawlId)!.startedAt).toBe(row!.started_at);
  });

  it('a waiting crawl survives closing the app, and the app opens to it', async () => {
    server.offline(true);
    const first = await renderApp('/crawls');
    const crawlId = await startFromHome(first);
    const app = await reopenAt('/');
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
    expect(await outboxTypes()).toEqual(['set-name', 'start-crawl']);
  });

  it('a waiting crawl can be discarded in its settings, and nothing of it is sent', async () => {
    server.offline(true);
    const app = await renderApp('/crawls');
    await startFromHome(app);
    await fireEvent.press(tab('Crew'));
    await fireEvent.press(button('Crawl settings'));
    expect(
      screen.getByText('Not sent yet. Discarding removes the crawl from this device.'),
    ).toBeTruthy();
    // The server does not have it: there is nothing there to leave or to end.
    expect(screen.queryByText('Leave the crawl')).toBeNull();
    expect(screen.queryByText('End the crawl')).toBeNull();
    await fireEvent.press(button('Discard'));

    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(testRouter.canGoBack()).toBe(false);
    expect(await screen.findByText('Going out?')).toBeTruthy();
    expect(screen.queryByText(/not found/i)).toBeNull();
    expect(await deviceCrawls()).toEqual([]);
    expect(await appDatabase().all('SELECT * FROM crawl_members')).toEqual([]);
    expect(await outboxTypes()).toEqual(['set-name']);

    server.offline(false);
    await connectionReturns();
    await eventually(async () => expect(await outboxTypes()).toEqual([]));
    expect(server.crawls.size).toBe(0);
  });

  it('a start that is already on its way cannot be discarded, and its row says so', async () => {
    const app = await renderApp('/crawls');
    const first = await startFromHome(app);
    await waitFor(() => expect(server.crawls.size).toBe(1));
    server.crawlEnds(first);
    await fireEvent.press(button('Back'));
    await connectionReturns();
    await screen.findByText('Going out?');

    // The device holds a token, so a push is tried with the start, and the server is not reached.
    server.offline(true);
    await fireEvent.press(button('Start a crawl'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    await eventually(async () =>
      expect(
        await appDatabase().get('SELECT 1 AS sent FROM outbox WHERE first_sent_at IS NOT NULL'),
      ).toEqual({ sent: 1 }),
    );
    await fireEvent.press(tab('Crew'));
    await fireEvent.press(button('Crawl settings'));
    // The row says why it is off, and a press does nothing.
    expect(
      await screen.findByText(
        'A try to send it has gone out. It can be discarded only once the server has answered.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Not sent yet/)).toBeNull();
    expect(button('Discard').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(button('Discard'));
    expect(app.getPathname()).toMatch(/\/settings$/);
    expect(await deviceCrawls()).toHaveLength(2);
  });
});

describe('a start the server would not take', () => {
  it('is a row on Home with the reason, does not block a new start, and can be discarded', async () => {
    const app = await renderApp('/crawls');
    server.refuseNext('start-crawl', 'already_in_crawl');
    const refused = await startFromHome(app);
    // The crawl on the screen is no longer one the person is in.
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Back to Crawls' }));
    expect(app.getPathname()).toBe('/crawls');

    expect(screen.getByText('Not sent: You are already in a crawl')).toBeTruthy();
    expect(screen.getByText('Going out?')).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();

    // It does not block a new start.
    await fireEvent.press(button('Start a crawl'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    const second = CRAWL_MAP.exec(app.getPathname())![1]!;
    expect(second).not.toBe(refused);
    await waitFor(() => expect([...server.crawls.keys()]).toEqual([second]));
    await fireEvent.press(button('Back'));
    expect(screen.getByText('Live now')).toBeTruthy();

    await fireEvent.press(button(`Discard ${await titleOf(refused)}`));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());
    expect((await deviceCrawls()).map((crawl) => crawl.id)).toEqual([second]);
    expect(await outboxTypes()).toEqual([]);
  });

  it('is not where the app opens', async () => {
    const first = await renderApp('/crawls');
    server.refuseNext('start-crawl', 'already_in_crawl');
    await startFromHome(first);
    await screen.findByText('Crawl not found');
    const app = await reopenAt('/');
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('Not sent: You are already in a crawl')).toBeTruthy();
  });
});

describe('the fixtures of the dev list', () => {
  const at = (screenName: string, fixture: string) =>
    `/crawl/${FIXTURE_CRAWL_ID}/${screenName}?fixture=${fixture}`;

  it('in a crawl: Home, the crawl and its settings', async () => {
    await renderApp('/crawls?fixture=in-a-crawl');
    expect(await screen.findByText('Live now')).toBeTruthy();
    expect(screen.getByText(FIXTURE_TITLE)).toBeTruthy();
    expect(screen.getByText('No stops yet')).toBeTruthy();
    expect(screen.getByLabelText('Profile')).toHaveTextContent('A');

    await reopenAt(at('crew', 'in-a-crawl'));
    expect(await screen.findByText('Members · 1')).toBeTruthy();
    expect(screen.getByText(FIXTURE_TITLE)).toBeTruthy();

    await reopenAt(at('settings', 'in-a-crawl'));
    // No name of its own: the field is empty over the name made from the start.
    const name = await screen.findByLabelText('Name');
    expect(name.props).toMatchObject({ value: '', placeholder: FIXTURE_TITLE });
    expect(screen.queryByText('Discard')).toBeNull();
  });

  it('started offline: waiting on Home, and Discard in the settings', async () => {
    await renderApp('/crawls?fixture=started-offline');
    expect(await screen.findByText('Waiting to send')).toBeTruthy();
    await reopenAt(at('settings', 'started-offline'));
    expect(await screen.findByRole('button', { name: 'Discard' })).toBeEnabled();
  });

  it('start refused: the row, and the crawl itself is not found', async () => {
    await renderApp('/crawls?fixture=start-refused');
    expect(await screen.findByText('Not sent: You are already in a crawl')).toBeTruthy();
    expect(screen.getByText('Going out?')).toBeTruthy();
    await fireEvent.press(button(`Discard ${FIXTURE_TITLE}`));
    await waitFor(() => expect(screen.queryByText(/^Not sent:/)).toBeNull());

    await reopenAt(at('map', 'start-refused'));
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    await reopenAt(at('settings', 'start-refused'));
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
  });

  it('ended crawl: under Past, and the idle card', async () => {
    const app = await renderApp('/crawls?fixture=ended-crawl');
    expect(await screen.findByText('Past')).toBeTruthy();
    expect(screen.getByText(ENDED_FIXTURE_TITLE)).toBeTruthy();
    expect(screen.getByText(/^Ended (Fri 11|Sat 12) Dec$/)).toBeTruthy();
    expect(screen.getByText('Going out?')).toBeTruthy();
    expect(screen.queryByText('Planned and past crawls will show up here.')).toBeNull();
    expect(app.getPathname()).toBe('/crawls');
  });

  it('nothing of a fixture reaches the server', async () => {
    await renderApp('/crawls?fixture=started-offline');
    await screen.findByText('Waiting to send');
    await quietMoment();
    expect(server.calls).toEqual([]);
  });
});

describe('a crawl the device does not have', () => {
  it('is not found, with the way back to Crawls', async () => {
    const app = await renderApp('/crawl/00000000-0000-7000-8000-00000000dead/map');
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Back to Crawls' }));
    expect(app.getPathname()).toBe('/crawls');
  });

  it('has no settings either', async () => {
    await renderApp('/crawl/00000000-0000-7000-8000-00000000dead/settings');
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
  });
});

describe('a sample crawl', () => {
  it('keeps its SOS pill, its "Check in" and its settings', async () => {
    await renderApp(`/crawl/${ACTIVE_CRAWL_ID}/map`);
    expect(button('SOS')).toBeTruthy();
    expect(button('Check in')).toBeTruthy();
    await reopenAt(`/crawl/${ACTIVE_CRAWL_ID}/settings`);
    expect(screen.getByText('End the crawl')).toBeTruthy();
    expect(screen.getByText('Leave the crawl')).toBeTruthy();
  });
});
