import { act, cleanup, waitFor } from '@testing-library/react-native';
import { fireEvent, screen } from 'expo-router/testing-library';
import { AppState } from 'react-native';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { crawlTitle } from '@/data/crawls';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';

import { renderApp } from './render-app';

// Invite and Crawl settings of a crawl from the device's database, through the routes, against
// the fake server.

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

afterEach(() => {
  if (envUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = envUrl;
  if (realAppState) Object.defineProperty(AppState, 'currentState', realAppState);
  resetOnline();
});

const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const link = (name: string) => screen.getByRole('link', { name });
const radio = (name: string) => screen.getByRole('radio', { name });
const isChosen = (name: string) => radio(name).props.accessibilityState.checked === true;
const isOff = (name: string) => radio(name).props.accessibilityState.disabled === true;
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const UNREACHED = 'Could not reach the server. Try again when you are back online.';
const NEEDS_CONNECTION = 'The name and who lets people in need a connection.';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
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

async function connectionReturns() {
  await act(async () => setSystemOnline(false));
  await act(async () => setSystemOnline(true));
}

async function reopenAt(url: string) {
  await cleanup();
  await closeSharedAppData();
  return renderApp(url);
}

type App = Awaited<ReturnType<typeof renderApp>>;

// A crawl started from Crawls. The map is open.
async function started(): Promise<{ app: App; crawlId: string }> {
  const app = await renderApp('/crawls');
  await fireEvent.press(await screen.findByText('Start a crawl'));
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Ana');
  await fireEvent.press(button('Continue'));
  await waitFor(() => expect(app.getPathname()).toMatch(CRAWL_MAP));
  return { app, crawlId: CRAWL_MAP.exec(app.getPathname())![1]! };
}

// The same, sent, and with its record and its details back on the device.
async function inACrawl(): Promise<{ app: App; crawlId: string }> {
  const crawl = await started();
  await eventually(async () =>
    expect(
      await appData().database.get('SELECT 1 AS here FROM crawl_details WHERE crawl_id = ?', [
        crawl.crawlId,
      ]),
    ).toEqual({ here: 1 }),
  );
  return crawl;
}

async function openInvite() {
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(link('Invite'));
  await screen.findByText('Join the crawl');
}

async function inSettings() {
  const crawl = await inACrawl();
  await fireEvent.press(tab('Crew'));
  await fireEvent.press(button('Crawl settings'));
  await screen.findByLabelText('Name');
  return crawl;
}

const nameField = () => screen.getByLabelText('Name');

async function typeName(name: string) {
  await fireEvent.changeText(nameField(), name);
  await fireEvent(nameField(), 'blur');
}

const fixtureAt = (screenName: string, fixture: string) =>
  `/crawl/${FIXTURE_CRAWL_ID}/${screenName}?fixture=${fixture}`;

describe('Invite', () => {
  it('opens from the Crew tab and shows the code the server made', async () => {
    const { app, crawlId } = await inACrawl();
    await openInvite();
    expect(app.getPathname()).toBe(`/crawl/${crawlId}/invite`);
    const code = server.details.get(crawlId)!.inviteCode!;
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(screen.getByText(code)).toBeTruthy();
    expect(
      screen.getByText('Whoever uses this code asks to join, and an admin lets them in.'),
    ).toBeTruthy();
    // Nothing of what is not built: no QR, no link to share, nothing for observers.
    expect(screen.queryByText(/Share/)).toBeNull();
    // As a word: the code itself is drawn as text and can hold the two letters (it did, in CI).
    expect(screen.queryByText(/\bQR\b/)).toBeNull();
    expect(screen.queryByText(/[Oo]bserver/)).toBeNull();
    expect(screen.queryAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      'Back',
    ]);
  });

  it('says who lets people in when any member does', async () => {
    const { crawlId } = await inACrawl();
    await openInvite();
    server.settingsChange(crawlId, { letsIn: 'members' });
    await act(async () => appData().requestSync());
    expect(
      await screen.findByText(
        'Whoever uses this code asks to join, and anyone in the crawl can let them in.',
      ),
    ).toBeTruthy();
  });

  it('a crawl started with no connection has no code until it is back', async () => {
    server.offline(true);
    const { crawlId } = await started();
    await openInvite();
    expect(screen.getByText('The invite appears when you are back online.')).toBeTruthy();
    expect(screen.queryByText('Getting the invite...')).toBeNull();

    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect(server.details.get(crawlId)).toBeDefined());
    expect(await screen.findByText(server.details.get(crawlId)!.inviteCode!)).toBeTruthy();
    expect(screen.queryByText('The invite appears when you are back online.')).toBeNull();
  });

  it('the code it has shows with no connection', async () => {
    const { crawlId } = await inACrawl();
    await act(async () => setSystemOnline(false));
    await openInvite();
    expect(screen.getByText(server.details.get(crawlId)!.inviteCode!)).toBeTruthy();
  });

  it('a crawl the server took, whose details are not here yet, is getting its invite', async () => {
    server.failNext('pull', new ApiResponseError(500, null));
    const { crawlId } = await started();
    await waitFor(() => expect(server.crawls.size).toBe(1));
    await openInvite();
    expect(screen.getByText('Getting the invite...')).toBeTruthy();
    await act(async () => appData().requestSync());
    expect(await screen.findByText(server.details.get(crawlId)!.inviteCode!)).toBeTruthy();
  });

  it('a crawl that ends while Invite is open takes the screen away, code and all', async () => {
    const { app, crawlId } = await inACrawl();
    await openInvite();
    const code = server.details.get(crawlId)!.inviteCode!;
    server.crawlEnds(crawlId);
    await act(async () => appData().requestSync());
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(screen.queryByText(code)).toBeNull();
    expect(
      await appData().database.get('SELECT invite_code FROM crawl_details WHERE crawl_id = ?', [
        crawlId,
      ]),
    ).toEqual({ invite_code: null });
  });

  it('an ended crawl has no invite: its address leads to the past crawl', async () => {
    const { crawlId } = await inACrawl();
    const code = server.details.get(crawlId)!.inviteCode!;
    server.crawlEnds(crawlId);
    await act(async () => appData().requestSync());
    await eventually(async () =>
      expect(await appData().database.get('SELECT ended_at IS NULL AS live FROM crawls')).toEqual({
        live: 0,
      }),
    );
    const app = await reopenAt(`/crawl/${crawlId}/invite`);
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/past`));
    expect(screen.queryByText(code)).toBeNull();
    expect(screen.queryByText('Join the crawl')).toBeNull();
  });

  it('an end written on this device hides the code before the feed takes it away', async () => {
    const { crawlId } = await inACrawl();
    // As "End the crawl" leaves it when the pull after it has not happened yet.
    await appData().pauseSync();
    await appData().database.run("UPDATE crawls SET ended_at = '2026-12-31T23:00:00.000Z'");
    const code = server.details.get(crawlId)!.inviteCode!;
    expect(await appData().database.get('SELECT invite_code FROM crawl_details')).toEqual({
      invite_code: code,
    });
    const app = await reopenAt(`/crawl/${crawlId}/invite`);
    await waitFor(() => expect(app.getPathname()).toBe(`/crawl/${crawlId}/past`));
    expect(screen.queryByText(code)).toBeNull();
  });

  it('is Not found for a crawl the device does not have', async () => {
    await renderApp('/crawl/00000000-0000-7000-8000-00000000dead/invite');
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });

  it('the fixtures: a code, and a crawl that waits to be sent', async () => {
    await renderApp(fixtureAt('invite', 'in-a-crawl'));
    expect(await screen.findByText('K7P2QX')).toBeTruthy();
    await reopenAt(fixtureAt('invite', 'started-offline'));
    expect(await screen.findByText('The invite appears when you are back online.')).toBeTruthy();
    await reopenAt(fixtureAt('invite', 'ended-crawl'));
    await screen.findByText('Ended');
    expect(screen.queryByText('Join the crawl')).toBeNull();
    await quietMoment();
    expect(server.calls).toEqual([]);
  });
});

describe('Crawl settings, for an admin', () => {
  it('the name is empty over the made name, and a typed one is saved when the field is left', async () => {
    const { app, crawlId } = await inSettings();
    const made = crawlTitle({ name: null, startedAt: server.crawls.get(crawlId)!.startedAt });
    expect(nameField().props).toMatchObject({ value: '', placeholder: made });
    expect(nameField().props.editable).not.toBe(false);

    await typeName('  Stag night ');
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBe('Stag night'));
    // The device wrote nothing itself: the sync after the call brought the name.
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'));
    expect(callsOf('changeCrawlSettings')).toBe(1);
    expect(screen.queryByText(/Saved/)).toBeNull();

    // The tabs beneath, and Home, show it.
    await fireEvent.press(button('Back'));
    expect(await screen.findByText('Stag night')).toBeTruthy();
    await fireEvent.press(button('Back'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(screen.getByText('Stag night')).toBeTruthy();
    expect(screen.queryByText(made)).toBeNull();
  });

  it('a name is saved on Done too, and once', async () => {
    const { crawlId } = await inSettings();
    await fireEvent.changeText(nameField(), 'Stag night');
    await fireEvent(nameField(), 'submitEditing');
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'));
    await fireEvent(nameField(), 'blur');
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(1);
    expect(server.crawls.get(crawlId)!.name).toBe('Stag night');
  });

  it('an emptied name goes back to the made one', async () => {
    const { crawlId } = await inSettings();
    await typeName('Stag night');
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'));
    await typeName('   ');
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBeNull());
    await waitFor(() => expect(nameField().props.value).toBe(''));
    expect(server.calls.filter(({ call }) => call === 'changeCrawlSettings').at(-1)!.body).toEqual({
      crawlId,
      name: null,
    });
  });

  it('a field that is left as it was asks nothing', async () => {
    await inSettings();
    await typeName('   ');
    await fireEvent(nameField(), 'focus');
    await fireEvent(nameField(), 'blur');
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(0);
  });

  it('a name typed and not left is saved when the screen goes', async () => {
    const { crawlId } = await inSettings();
    await fireEvent.changeText(nameField(), 'Stag night');
    await fireEvent.press(button('Back'));
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBe('Stag night'));
    expect(await screen.findByText('Stag night')).toBeTruthy();
  });

  it('"Who lets people in" starts on admins, and the other option is saved on a press', async () => {
    const { crawlId } = await inSettings();
    expect(screen.getByText('Who lets people in')).toBeTruthy();
    expect(
      screen.getByText('Someone who was removed can only be let back in by an admin.'),
    ).toBeTruthy();
    expect(isChosen('Only admins')).toBe(true);
    expect(isChosen('Any member')).toBe(false);

    await fireEvent.press(radio('Any member'));
    await waitFor(() => expect(server.details.get(crawlId)!.letsIn).toBe('members'));
    await eventually(async () =>
      expect(await appData().database.get('SELECT lets_in FROM crawl_details')).toEqual({
        lets_in: 'members',
      }),
    );
    await waitFor(() => expect(isOff('Any member')).toBe(false));
    expect(isChosen('Any member')).toBe(true);
    expect(isChosen('Only admins')).toBe(false);

    // The one that is chosen asks nothing.
    await fireEvent.press(radio('Any member'));
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(1);
    await fireEvent.press(radio('Only admins'));
    await waitFor(() => expect(server.details.get(crawlId)!.letsIn).toBe('admins'));
  });

  it('with no connection both are off, with one line, and nothing is asked', async () => {
    await inSettings();
    expect(screen.queryByText(NEEDS_CONNECTION)).toBeNull();
    await act(async () => setSystemOnline(false));
    expect(await screen.findByText(NEEDS_CONNECTION)).toBeTruthy();
    expect(nameField().props.editable).toBe(false);
    expect(isOff('Only admins')).toBe(true);
    expect(isOff('Any member')).toBe(true);
    await fireEvent.press(radio('Any member'));
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(0);

    await act(async () => setSystemOnline(true));
    await waitFor(() => expect(isOff('Any member')).toBe(false));
    expect(screen.queryByText(NEEDS_CONNECTION)).toBeNull();
  });

  it('a crawl that was never sent has them off, with "Discard" as before', async () => {
    server.offline(true);
    await started();
    await fireEvent.press(tab('Crew'));
    await fireEvent.press(button('Crawl settings'));
    expect(await screen.findByText(NEEDS_CONNECTION)).toBeTruthy();
    expect(nameField().props.editable).toBe(false);
    expect(isChosen('Only admins')).toBe(true);
    expect(isOff('Any member')).toBe(true);
    expect(button('Discard')).toBeTruthy();
  });

  it('a server that is not reached saves nothing, says so, and keeps what was typed', async () => {
    const { crawlId } = await inSettings();
    server.offline(true);
    await typeName('Stag night');
    expect(await screen.findByText(UNREACHED)).toBeTruthy();
    expect(server.crawls.get(crawlId)!.name).toBeNull();
    // The sync found out too: the field is off until the server answers again.
    expect(await screen.findByText(NEEDS_CONNECTION)).toBeTruthy();

    server.offline(false);
    await connectionReturns();
    await waitFor(() => expect(nameField().props.editable).not.toBe(false));
    expect(nameField().props.value).toBe('Stag night');
    await fireEvent(nameField(), 'blur');
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBe('Stag night'));
  });

  it('a change whose answer was lost shows once the sync has it', async () => {
    const { crawlId } = await inSettings();
    server.failNext('changeCrawlSettings', new ApiUnreachableError('lost'), {
      afterApplying: true,
    });
    await fireEvent.press(radio('Any member'));
    expect(await screen.findByText(UNREACHED)).toBeTruthy();
    expect(server.details.get(crawlId)!.letsIn).toBe('members');
    await connectionReturns();
    await waitFor(() => expect(isChosen('Any member')).toBe(true));
  });

  it.each([
    [403, 'not_admin', 'Only an admin can change these.'],
    [404, 'crawl_not_found', 'The server no longer has this crawl.'],
    [409, 'try_again', 'The crawl changed at the same moment. Try again.'],
    [429, 'too_many_tries', 'The server could not save it. Try again.'],
    [500, 'internal_error', 'The server could not save it. Try again.'],
    [413, 'body_too_large', 'The server could not save it. Try again.'],
  ] as const)('a refusal %i %s has its line', async (status, code, line) => {
    const { crawlId } = await inSettings();
    server.failNext('changeCrawlSettings', new ApiResponseError(status, code));
    await fireEvent.press(radio('Any member'));
    expect(await screen.findByText(line)).toBeTruthy();
    expect(server.details.get(crawlId)!.letsIn).toBe('admins');
    await waitFor(() => expect(isOff('Any member')).toBe(false));
    expect(isChosen('Only admins')).toBe(true);
  });

  it('a saved change that the sync could not bring yet says so', async () => {
    const { crawlId } = await inSettings();
    server.failNext('pull', new ApiResponseError(500, null));
    await typeName('Stag night');
    expect(await screen.findByText('Saved. It shows here after the next sync.')).toBeTruthy();
    expect(server.crawls.get(crawlId)!.name).toBe('Stag night');
    // The server has the name: the field is the crawl's own again, and not a draft that a later
    // leave would send once more, over whatever the name is by then.
    expect(nameField().props.value).toBe('');
    await fireEvent(nameField(), 'blur');
    await fireEvent.press(button('Back'));
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(1);
  });

  it('Done, the blur that follows it and leaving the screen ask once', async () => {
    const { crawlId } = await inSettings();
    await fireEvent.changeText(nameField(), 'Stag night');
    // No wait in between: the first save is still on its way.
    await act(async () => {
      fireEvent(nameField(), 'submitEditing');
      fireEvent(nameField(), 'blur');
      fireEvent.press(button('Back'));
    });
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(1);
    expect(server.crawls.get(crawlId)!.name).toBe('Stag night');
  });

  it('a name the server did not take is not sent again by leaving the screen', async () => {
    const { crawlId } = await inSettings();
    server.failNext('changeCrawlSettings', new ApiResponseError(409, 'try_again'));
    await typeName('Stag night');
    expect(
      await screen.findByText('The crawl changed at the same moment. Try again.'),
    ).toBeTruthy();
    await fireEvent.press(button('Back'));
    await quietMoment();
    expect(callsOf('changeCrawlSettings')).toBe(1);
    expect(server.crawls.get(crawlId)!.name).toBeNull();
  });

  it('a name the server did not take is tried again when the field is left again', async () => {
    const { crawlId } = await inSettings();
    server.failNext('changeCrawlSettings', new ApiResponseError(409, 'try_again'));
    await typeName('Stag night');
    await screen.findByText('The crawl changed at the same moment. Try again.');
    await fireEvent(nameField(), 'blur');
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBe('Stag night'));
    expect(callsOf('changeCrawlSettings')).toBe(2);
  });

  it('a name that was saved, and typed again over a newer one, is saved when the screen goes', async () => {
    const { crawlId } = await inSettings();
    await typeName('Stag night');
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'));
    server.settingsChange(crawlId, { name: 'Hen night' });
    await act(async () => appData().requestSync());
    await waitFor(() => expect(nameField().props.value).toBe('Hen night'));
    await fireEvent.changeText(nameField(), 'Stag night');
    await fireEvent.press(button('Back'));
    await waitFor(() => expect(server.crawls.get(crawlId)!.name).toBe('Stag night'));
  });

  it('an admin whose crawl has no details here yet is told they are coming', async () => {
    server.failNext('pull', new ApiResponseError(500, null));
    await started();
    await waitFor(() => expect(server.crawls.size).toBe(1));
    await fireEvent.press(tab('Crew'));
    await fireEvent.press(button('Crawl settings'));
    expect(await screen.findByText('Getting what is set...')).toBeTruthy();
    expect(nameField().props.editable).toBe(false);
    expect(isOff('Any member')).toBe(true);
    await act(async () => appData().requestSync());
    await waitFor(() => expect(nameField().props.editable).not.toBe(false));
    expect(screen.queryByText('Getting what is set...')).toBeNull();
  });

  it('a name that is too long cannot be typed', async () => {
    await inSettings();
    expect(nameField().props.maxLength).toBe(40);
  });

  it('"End the crawl" says when the crawl changed under it', async () => {
    const { crawlId } = await inSettings();
    server.failNext('endCrawl', new ApiResponseError(409, 'try_again'));
    await fireEvent.press(button('End the crawl'));
    await fireEvent.press(button('End the crawl'));
    expect(
      await screen.findByText('The crawl changed at the same moment. Try again.'),
    ).toBeTruthy();
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
  });
});

describe("another admin's change", () => {
  it('comes with the next sync: the name, on the tabs and in the settings', async () => {
    const { crawlId } = await inSettings();
    server.settingsChange(crawlId, { name: 'Stag night', letsIn: 'members' });
    await act(async () => appData().requestSync());
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'));
    expect(isChosen('Any member')).toBe(true);
  });

  it('comes by itself within seconds while a screen of the crawl is open', async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => 'active' });
    const { crawlId } = await inSettings();
    const pulls = callsOf('pull');
    server.settingsChange(crawlId, { name: 'Stag night' });
    await waitFor(() => expect(nameField().props.value).toBe('Stag night'), { timeout: 9000 });
    expect(callsOf('pull')).toBe(pulls + 1);

    // On the tabs too.
    await fireEvent.press(button('Back'));
    server.settingsChange(crawlId, { name: 'Hen night' });
    expect(await screen.findByText('Hen night', {}, { timeout: 9000 })).toBeTruthy();
  }, 30_000);

  it('does not come by itself in the background', async () => {
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      get: () => 'background',
    });
    const { crawlId } = await inSettings();
    const pulls = callsOf('pull');
    server.settingsChange(crawlId, { name: 'Stag night' });
    const since = Date.now();
    await waitFor(() => expect(Date.now() - since).toBeGreaterThan(4500), { timeout: 9000 });
    expect(callsOf('pull')).toBe(pulls);
  }, 15_000);
});

describe('Crawl settings, for a plain member', () => {
  it('shows the name and who lets people in, and changes neither', async () => {
    await renderApp(fixtureAt('settings', 'crew-member'));
    const name = await screen.findByLabelText('Name');
    expect(name.props.editable).toBe(false);
    expect(name.props.value).toBe(
      crawlTitle({ name: null, startedAt: '2026-12-18T19:10:00.000Z' }),
    );
    expect(isChosen('Any member')).toBe(true);
    expect(isOff('Any member')).toBe(true);
    expect(isOff('Only admins')).toBe(true);
    expect(screen.getByText('Only an admin can change these.')).toBeTruthy();
    expect(screen.queryByText(NEEDS_CONNECTION)).toBeNull();
    // A plain member can leave the crawl, and cannot end it.
    expect(screen.queryByText('End the crawl')).toBeNull();
    expect(screen.getByText('The crawl')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Leave the crawl' })).toBeEnabled();
  });

  it('an admin in a fixture sees the name, and is told it cannot be changed there', async () => {
    await renderApp(fixtureAt('settings', 'crew-admin'));
    expect((await screen.findByLabelText('Name')).props.value).toBe('Stag night');
    await fireEvent.press(radio('Any member'));
    expect(
      await screen.findByText('It cannot be changed here: this device is not syncing.'),
    ).toBeTruthy();
    expect(server.calls).toEqual([]);
  });
});

describe('the Crew and Chat tabs', () => {
  it('Crew lists every member, with who is an admin', async () => {
    await renderApp(fixtureAt('crew', 'crew-admin'));
    expect(await screen.findByText('Members · 3')).toBeTruthy();
    for (const name of ['Ana', 'Bor', 'Cita']) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getAllByText('Admin')).toHaveLength(1);
    expect(link('Invite')).toBeTruthy();
  });

  it('the chat names who started the crawl, not the first member', async () => {
    await renderApp(fixtureAt('chat', 'crew-member'));
    expect(await screen.findByText('Bor started the crawl')).toBeTruthy();
  });

  it('with nobody to name, the crawl just started', async () => {
    await inACrawl();
    await fireEvent.press(tab('Chat'));
    expect(screen.getByText('Ana started the crawl')).toBeTruthy();
    await act(async () => {
      await appData().database.run('UPDATE crawl_details SET started_by_name = NULL');
    });
    expect(await screen.findByText('The crawl started')).toBeTruthy();
  });

  it('a crawl whose details are not here yet names its one member', async () => {
    server.offline(true);
    await started();
    await fireEvent.press(tab('Chat'));
    expect(screen.getByText('Ana started the crawl')).toBeTruthy();
  });
});
