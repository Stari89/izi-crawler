import { act, cleanup, waitFor } from '@testing-library/react-native';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';
import { Share } from 'react-native';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { setName } from '@/data/me';
import { resetOnline, setSystemOnline } from '@/data/online';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID, FIXTURE_INVITE_CODE } from '@/dev/fixture-ids';
import { forgetInvitePresses } from '@/navigation/invite-press';

import { renderApp } from './render-app';

// Asking to join a crawl, through the routes, against the fake server: the join page by link and
// by code, "Waiting to be let in", the Home card and the plus sheet, and "Share join link".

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
  forgetInvitePresses();
  jest.restoreAllMocks();
});

const button = (name: string) => screen.getByRole('button', { name });
const isOff = (name: string) => button(name).props.accessibilityState?.disabled === true;
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const NEEDS_CONNECTION = 'Needs a connection';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const callsOf = (call: string) => server.calls.filter((made) => made.call === call).length;
const sync = () => act(async () => appData().requestSync());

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

async function connectionReturns() {
  await act(async () => setSystemOnline(false));
  await act(async () => setSystemOnline(true));
}

async function reopenAt(url: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(url);
}

const myRequest = () =>
  appData().database.get<{ id: string; status: string; code: string }>(
    'SELECT id, status, code FROM my_join_request',
  );
const waitingRequestId = () =>
  [...server.requests.values()].find((request) => request.status === 'waiting')!.id;

type App = Awaited<ReturnType<typeof renderApp>>;

// A new install opens the invite link of Bor's crawl, looks, gives a name and asks.
async function asked(name = 'Ana'): Promise<{ app: App; code: string; crawlId: string }> {
  const { code, crawlId } = server.crawlOf('Bor');
  const app = await renderApp(`/join/${code}`);
  await fireEvent.press(await screen.findByText('Show the crawl'));
  await fireEvent.changeText(await screen.findByLabelText('Your name'), name);
  await fireEvent.press(button('Ask to join'));
  await waitFor(() => expect(app.getPathname()).toBe('/join/waiting'));
  await screen.findByText('Waiting for an admin to let you in');
  return { app, code, crawlId };
}

// A person with a name the server has, on Crawls.
async function named(): Promise<App> {
  const app = await renderApp('/crawls');
  await act(async () => setName(appData().database, 'Ana'));
  await eventually(async () =>
    expect(await appData().database.get('SELECT server_name FROM me')).toEqual({
      server_name: 'Ana',
    }),
  );
  return app;
}

describe('the join page, from a link', () => {
  it('sends nothing until the person asks to see the crawl', async () => {
    const { code } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    expect(await screen.findByText('Show the crawl')).toBeTruthy();
    expect(screen.getByLabelText(`Invite code ${code.split('').join(' ')}`)).toBeTruthy();
    await quietMoment();
    // Not even a registration: the server has not heard of this device.
    expect(server.calls).toEqual([]);
    expect(server.persons.size).toBe(1);

    await fireEvent.press(button('Show the crawl'));
    expect(await screen.findByText('Started by Bor · 1 member')).toBeTruthy();
    expect(screen.getByText('Live now')).toBeTruthy();
    expect(callsOf('lookUpInvite')).toBe(1);
    expect(server.persons.size).toBe(2);
  });

  it('opened from outside it is alone on the stack, and has its own way to Crawls', async () => {
    const { code } = server.crawlOf('Bor');
    const app = await renderApp(`/join/${code}`);
    await screen.findByText('Show the crawl');
    expect(testRouter.canGoBack()).toBe(false);
    await fireEvent.press(button('Back to Crawls'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(server.calls).toEqual([]);
    // Opened from Crawls it has the title row's Back, and no second way out.
    await fireEvent.press(button('Crawl!'));
    await fireEvent.press(screen.getByText('Join a crawl'));
    await fireEvent.changeText(screen.getByLabelText('Join code'), code);
    await fireEvent.press(button('Join'));
    await screen.findByText('Started by Bor · 1 member');
    expect(screen.queryByText('Back to Crawls')).toBeNull();
  });

  it('asks for a name, asks to join, waits, and opens the crawl when let in', async () => {
    const { app, crawlId } = await asked();
    // The name went first, and the request carries it.
    expect([...server.requests.values()]).toMatchObject([{ status: 'waiting' }]);
    expect([...server.persons.values()].map((person) => person.name)).toEqual(['Bor', 'Ana']);
    expect(screen.getByText('Started by Bor · 1 member')).toBeTruthy();
    // Only Crawls is beneath.
    expect(testRouter.canGoBack()).toBe(true);

    server.answerRequest(waitingRequestId(), 'let-in');
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
    await testRouter.back('/crawls');
    expect(testRouter.canGoBack()).toBe(false);
    expect(await screen.findByText('Back to crawl')).toBeTruthy();
  });

  it('the button waits for a name that can be one', async () => {
    const { code } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    await screen.findByLabelText('Your name');
    expect(screen.getByRole('header', { name: 'Who are you?' })).toBeTruthy();
    expect(isOff('Ask to join')).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Your name'), '   ');
    expect(isOff('Ask to join')).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
    expect(isOff('Ask to join')).toBe(false);
  });

  it('a device the server knows looks the code up at once, and asks with the name it has', async () => {
    await named();
    const { code } = server.crawlOf('Bor');
    const app = await reopenAt(`/join/${code}`);
    expect(
      await screen.findByText("You'll ask as Ana. Someone in the crawl lets you in."),
    ).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Join the crawl' })).toBeTruthy();
    expect(screen.queryByText('Show the crawl')).toBeNull();
    expect(screen.queryByLabelText('Your name')).toBeNull();
    await fireEvent.press(button('Ask to join'));
    await waitFor(() => expect(app.getPathname()).toBe('/join/waiting'));
  });

  it('says who answers when anyone in the crawl may', async () => {
    const { crawlId, code } = server.crawlOf('Bor');
    server.settingsChange(crawlId, { letsIn: 'members' });
    const app = await renderApp(`/join/${code}`);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    await fireEvent.changeText(await screen.findByLabelText('Your name'), 'Ana');
    await fireEvent.press(button('Ask to join'));
    await waitFor(() => expect(app.getPathname()).toBe('/join/waiting'));
    expect(await screen.findByText('Waiting for the crew to let you in')).toBeTruthy();
  });

  it('a code no crawl has is not found, and after ten of them the device waits', async () => {
    server.crawlOf('Bor');
    await named();
    await reopenAt('/join/ZZZZZ2');
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    const wrong = [
      'ZZZZZ3',
      'ZZZZZ4',
      'ZZZZZ5',
      'ZZZZZ6',
      'ZZZZZ7',
      'ZZZZZ8',
      'ZZZZZ9',
      'ZZZZZA',
      'ZZZZZB',
    ];
    for (const code of wrong) {
      await reopenAt(`/join/${code}`);
      expect(await screen.findByText('Crawl not found')).toBeTruthy();
    }
    await reopenAt('/join/ZZZZZC');
    expect(await screen.findByText('Too many tries. Wait a few minutes.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
  });

  it('the code of a crawl that ended is not found', async () => {
    const { code, crawlId } = server.crawlOf('Bor');
    server.crawlEnds(crawlId);
    await named();
    await reopenAt(`/join/${code}`);
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
  });

  it('what is not a code is not found, and nothing is asked', async () => {
    await renderApp('/join/nope');
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    await quietMoment();
    expect(server.calls).toEqual([]);
  });

  it('a crawl that ends while the page is open is not found on asking', async () => {
    const { code, crawlId } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    await fireEvent.changeText(await screen.findByLabelText('Your name'), 'Ana');
    server.crawlEnds(crawlId);
    await fireEvent.press(button('Ask to join'));
    expect(await screen.findByText('Crawl not found')).toBeTruthy();
    expect(await myRequest()).toBeNull();
  });

  it('someone in a crawl is told so, and nothing is asked', async () => {
    const { code } = server.crawlOf('Bor');
    const app = await renderApp('/crawls');
    await fireEvent.press(await screen.findByText('Start a crawl'));
    await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
    await fireEvent.press(button('Continue'));
    await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
    const mine = app.getPathname();
    const again = await reopenAt(`/join/${code}`);
    expect(await screen.findByText('You are in a crawl')).toBeTruthy();
    await quietMoment();
    expect(callsOf('lookUpInvite')).toBe(0);
    await fireEvent.press(button('Back to crawl'));
    await waitFor(() => expect(again.getPathname()).toBe(mine));
  });

  it('someone who waits sees their request, for this crawl and for another', async () => {
    const { code } = await asked();
    const other = server.crawlOf('Cita');
    const looks = callsOf('lookUpInvite');
    const app = await reopenAt(`/join/${code}`);
    expect(await screen.findByText('You asked to join this crawl.')).toBeTruthy();
    await reopenAt(`/join/${other.code}`);
    expect(
      await screen.findByText('Cancel that request before you ask to join another crawl.'),
    ).toBeTruthy();
    expect(callsOf('lookUpInvite')).toBe(looks);
    await fireEvent.press(button('See your request'));
    await waitFor(() => expect(app.getPathname()).not.toBe(`/join/${code}`));
    expect(await screen.findByText('Waiting for an admin to let you in')).toBeTruthy();
  });
});

describe('the join page, with no connection', () => {
  it('a new install cannot look: the button is off and says why', async () => {
    const { code } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    await screen.findByText('Show the crawl');
    await act(async () => setSystemOnline(false));
    expect(screen.getByText(NEEDS_CONNECTION)).toBeTruthy();
    expect(isOff('Show the crawl')).toBe(true);
    await act(async () => setSystemOnline(true));
    expect(isOff('Show the crawl')).toBe(false);
  });

  it('a look-up that gets no answer says so, and is made again when the connection is back', async () => {
    const { code } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    server.offline(true);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    expect(
      await screen.findByText('Could not reach the server. Try again when you are back online.'),
    ).toBeTruthy();
    server.offline(false);
    await fireEvent.press(button('Try again'));
    expect(await screen.findByText('Started by Bor · 1 member')).toBeTruthy();
  });

  it('asking is off while offline, and on again after', async () => {
    const { code } = server.crawlOf('Bor');
    await renderApp(`/join/${code}`);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    await fireEvent.changeText(await screen.findByLabelText('Your name'), 'Ana');
    await act(async () => setSystemOnline(false));
    expect(isOff('Ask to join')).toBe(true);
    expect(screen.getByText(NEEDS_CONNECTION)).toBeTruthy();
    await act(async () => setSystemOnline(true));
    expect(isOff('Ask to join')).toBe(false);
  });

  it('a name that cannot be sent is kept, and nothing is asked', async () => {
    const { code } = server.crawlOf('Bor');
    const app = await renderApp(`/join/${code}`);
    await fireEvent.press(await screen.findByText('Show the crawl'));
    await fireEvent.changeText(await screen.findByLabelText('Your name'), 'Ana');
    server.offline(true);
    await fireEvent.press(button('Ask to join'));
    expect(
      await screen.findByText('Could not send your name. Try again when you are back online.'),
    ).toBeTruthy();
    expect(callsOf('askToJoin')).toBe(0);
    expect(await appData().database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    // The field stays, with the name in it.
    expect(screen.getByLabelText('Your name').props.value).toBe('Ana');
    // The server was not reached, so the device counts as offline until a sync gets through.
    expect(isOff('Ask to join')).toBe(true);
    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect(isOff('Ask to join')).toBe(false));
    await fireEvent.press(button('Ask to join'));
    await waitFor(() => expect(app.getPathname()).toBe('/join/waiting'));
    expect([...server.persons.values()].map((person) => person.name)).toEqual(['Bor', 'Ana']);
  });
});

describe('Join a crawl', () => {
  it('takes a typed code, tidies it, and shows the crawl with no more presses', async () => {
    const { code } = server.crawlOf('Bor');
    const app = await renderApp('/crawls');
    await fireEvent.press(button('Crawl!'));
    await fireEvent.press(screen.getByText('Join a crawl'));
    expect(app.getPathname()).toBe('/join');
    // No scanner that does nothing.
    expect(screen.queryByLabelText('QR scanner')).toBeNull();
    expect(isOff('Join')).toBe(true);
    const typed = `${code.slice(0, 3).toLowerCase()} ${code.slice(3).toLowerCase()}`;
    await fireEvent.changeText(screen.getByLabelText('Join code'), typed);
    expect(screen.getByLabelText('Join code').props.value).toBe(code);
    expect(isOff('Join')).toBe(false);
    await fireEvent.press(button('Join'));
    expect(app.getPathname()).toBe(`/join/${code}`);
    // "Join" was the press: the crawl shows.
    expect(await screen.findByText('Started by Bor · 1 member')).toBeTruthy();
    expect(screen.queryByText('Show the crawl')).toBeNull();
  });

  it('takes a pasted join link for its code', async () => {
    await renderApp('/join');
    await fireEvent.changeText(
      await screen.findByLabelText('Join code'),
      'https://web.example.org/join/K7P2QX',
    );
    expect(screen.getByLabelText('Join code').props.value).toBe('K7P2QX');
    expect(isOff('Join')).toBe(false);
  });

  it('says what a code looks like when the text cannot be one', async () => {
    await renderApp('/join');
    await fireEvent.changeText(await screen.findByLabelText('Join code'), 'K7P2Q0');
    expect(screen.getByText(/A code has 6 letters and digits/)).toBeTruthy();
    expect(isOff('Join')).toBe(true);
  });
});

describe('Waiting to be let in', () => {
  it('Cancel takes the request away and shows Crawls', async () => {
    const { app } = await asked();
    await fireEvent.press(button('Cancel'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('Start a crawl')).toBeTruthy();
    expect(server.requests.size).toBe(0);
    expect(await myRequest()).toBeNull();
    expect(testRouter.canGoBack()).toBe(false);
  });

  it('says when the person was not let in, and asks again', async () => {
    await asked();
    server.answerRequest(waitingRequestId(), 'decline');
    await sync();
    expect(await screen.findByText('You were not let in')).toBeTruthy();
    expect(screen.queryByText('Live now')).toBeNull();
    await fireEvent.press(button('Ask again'));
    expect(await screen.findByText('Waiting for an admin to let you in')).toBeTruthy();
    expect([...server.requests.values()]).toMatchObject([{ status: 'waiting' }]);
  });

  it('"Back to Crawls" leaves a declined request on Home', async () => {
    const { app } = await asked();
    server.answerRequest(waitingRequestId(), 'decline');
    await sync();
    await fireEvent.press(await screen.findByText('Back to Crawls'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('You were not let in')).toBeTruthy();
  });

  it('says when the crawl ended first', async () => {
    const { app, crawlId } = await asked();
    server.crawlEnds(crawlId);
    await sync();
    expect(await screen.findByText('This crawl has ended')).toBeTruthy();
    expect(screen.queryByText('Cancel')).toBeNull();
    await fireEvent.press(button('Back to Crawls'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    // An ended request shows no card.
    expect(await screen.findByText('Start a crawl')).toBeTruthy();
  });

  it('Cancel and Ask again are off with no connection', async () => {
    await asked();
    await act(async () => setSystemOnline(false));
    expect(isOff('Cancel')).toBe(true);
    expect(screen.getByText(NEEDS_CONNECTION)).toBeTruthy();
    await act(async () => setSystemOnline(true));
    expect(isOff('Cancel')).toBe(false);
  });

  it('a Cancel that gets no answer says so and keeps the request', async () => {
    await asked();
    server.offline(true);
    await fireEvent.press(button('Cancel'));
    // Not reached: the device counts as offline until a sync gets through.
    expect(await screen.findByText(NEEDS_CONNECTION)).toBeTruthy();
    expect(await myRequest()).toMatchObject({ status: 'waiting' });
    expect(server.requests.size).toBe(1);
    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect(isOff('Cancel')).toBe(false));
  });

  it('opened with no request, it shows Crawls', async () => {
    const app = await renderApp('/join/waiting');
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  });

  it('opened long after being let in, it shows Crawls when that crawl is over', async () => {
    const { app, crawlId } = await asked();
    server.answerRequest(waitingRequestId(), 'let-in');
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/map`));
    server.crawlEnds(crawlId);
    await sync();
    await eventually(async () =>
      expect(
        await appData().database.get('SELECT ended_at IS NOT NULL AS over FROM crawls'),
      ).toEqual({ over: 1 }),
    );
    const again = await reopenAt('/join/waiting');
    await waitFor(() => expect(again.getPathname()).toBe('/crawls'));
  });
});

describe('Home while a request is open', () => {
  it('shows the request that waits, opens it, and cancels it', async () => {
    const { app } = await asked();
    await testRouter.back('/crawls');
    expect(await screen.findByText('You asked to join')).toBeTruthy();
    expect(screen.getByText('Waiting for an admin to let you in')).toBeTruthy();
    expect(screen.getByText('Started by Bor · 1 member')).toBeTruthy();
    expect(screen.queryByText('Start a crawl')).toBeNull();
    await fireEvent.press(button('Open'));
    expect(app.getPathname()).toBe('/join/waiting');
    await testRouter.back('/crawls');
    await fireEvent.press(await screen.findByText('Cancel'));
    expect(await screen.findByText('Start a crawl')).toBeTruthy();
    expect(server.requests.size).toBe(0);
  });

  it('the plus sheet offers neither starting nor joining', async () => {
    await asked();
    await testRouter.back('/crawls');
    await fireEvent.press(await screen.findByRole('button', { name: 'Crawl!' }));
    expect(await screen.findAllByText('You asked to join a crawl')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Start a crawl/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Join a crawl/ })).toBeDisabled();
  });

  it('a declined request can be closed, and asked again', async () => {
    const { app } = await asked();
    await testRouter.back('/crawls');
    server.answerRequest(waitingRequestId(), 'decline');
    await sync();
    expect(await screen.findByText('You were not let in')).toBeTruthy();
    await fireEvent.press(button('Ask again'));
    expect(await screen.findByText('You asked to join')).toBeTruthy();
    expect(app.getPathname()).toBe('/crawls');

    server.answerRequest(waitingRequestId(), 'decline');
    await sync();
    await fireEvent.press(await screen.findByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Start a crawl')).toBeTruthy();
    expect(server.requests.size).toBe(0);
    expect(await myRequest()).toBeNull();
  });

  it('opens the crawl from Home when the person is let in', async () => {
    const { crawlId } = await asked();
    await testRouter.back('/crawls');
    server.answerRequest(waitingRequestId(), 'let-in');
    await sync();
    expect(await screen.findByText('Back to crawl')).toBeTruthy();
    expect(screen.queryByText('You asked to join')).toBeNull();
    expect(await appData().database.get('SELECT id FROM crawls')).toEqual({ id: crawlId });
  });

  it('with no connection the card says so and its buttons are off', async () => {
    await asked();
    await testRouter.back('/crawls');
    await screen.findByText('You asked to join');
    await act(async () => setSystemOnline(false));
    expect(screen.getByText(NEEDS_CONNECTION)).toBeTruthy();
    expect(isOff('Cancel')).toBe(true);
    expect(isOff('Open')).toBe(false);
  });
});

describe('the fixtures', () => {
  it('a new install sees the gate, and a fixture has no server to ask', async () => {
    await renderApp(`/join/${FIXTURE_INVITE_CODE}?fixture=empty`);
    expect(await screen.findByText('Show the crawl')).toBeTruthy();
    await reopenAt(`/join/${FIXTURE_INVITE_CODE}?fixture=named`);
    expect(await screen.findByText('There is no server to ask here.')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it('waiting and not let in', async () => {
    await renderApp('/join/waiting?fixture=waiting-to-join');
    expect(await screen.findByText('Waiting for an admin to let you in')).toBeTruthy();
    expect(screen.getByText('Stag night')).toBeTruthy();
    expect(screen.getByText('Started by Bor · 3 members')).toBeTruthy();
    await reopenAt('/join/waiting?fixture=join-declined');
    expect(await screen.findByText('You were not let in')).toBeTruthy();
    await reopenAt('/crawls?fixture=join-declined');
    expect(await screen.findByText('You were not let in')).toBeTruthy();
    expect(button('Ask again')).toBeTruthy();
  });
});

describe('Invite', () => {
  it('"Share join link" hands the web link of the code to the share sheet', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction } as never);
    const envWeb = process.env.EXPO_PUBLIC_WEB_URL;
    process.env.EXPO_PUBLIC_WEB_URL = 'https://web.example.org';
    try {
      await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/invite?fixture=in-a-crawl`);
      await fireEvent.press(await screen.findByText('Share join link'));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(share.mock.calls[0]![0])).toContain(
        `https://web.example.org/join/${FIXTURE_INVITE_CODE}`,
      );
    } finally {
      if (envWeb === undefined) delete process.env.EXPO_PUBLIC_WEB_URL;
      else process.env.EXPO_PUBLIC_WEB_URL = envWeb;
    }
  });

  it('has no link to share where nothing says where the web app is', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'https://backend.example.org';
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/invite?fixture=in-a-crawl`);
    expect(await screen.findByText(FIXTURE_INVITE_CODE)).toBeTruthy();
    expect(screen.queryByText('Share join link')).toBeNull();
  });
});
