import { act, waitFor } from '@testing-library/react-native';
import { type Href, router } from 'expo-router';
import { fireEvent, screen } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';
import { FIXTURE_CRAWL_ID, FIXTURE_MEMBER_ID } from '@/dev/fixture-ids';

import { renderApp } from './render-app';

// What an admin does to the crew, through the routes, against the fake server: a member's sheet
// on the Crew tab with "Make admin" and "Remove from the crawl", and "Stop being an admin" in
// Crawl settings.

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
  await closeSharedAppData();
});

const button = (name: string) => screen.getByRole('button', { name });
const noButton = (name: string) => screen.queryByRole('button', { name }) === null;
const tab = (name: string) => screen.getByRole('tab', { name });
const isOff = (name: string) => button(name).props.accessibilityState.disabled === true;
const CRAWL_MAP = /^\/crawl\/([^/]+)\/map$/;
const TRY_AGAIN = 'The crawl changed at the same moment. Try again.';

const appData = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  });
const callsOf = (call: string) => server.calls.filter((made) => made.call === call);
const sync = () => act(async () => appData().requestSync());

// Two presses with nothing drawn between them: the second comes before the render that turns
// the button off.
async function pressTwice(element: ReturnType<typeof button>) {
  await act(async () => {
    await Promise.all([fireEvent.press(element), fireEvent.press(element)]);
  });
}

// Long enough for anything that needs no timer to have happened.
async function quietMoment() {
  for (let turn = 0; turn < 200; turn++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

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

type App = Awaited<ReturnType<typeof renderApp>>;
type Crew = { app: App; crawlId: string; me: string; bor: string; cita: string };

// Someone with this name is in the crawl, a plain member, with no device.
function joins(crawlId: string, name: string): string {
  const { requestId, personId } = server.someoneAsks(crawlId, name);
  server.answerRequest(requestId, 'let-in');
  return personId;
}

// Ana's crawl, sent, with Bor and Cita in it as plain members. She is its only admin, and her
// Crew tab is open.
async function onCrew(): Promise<Crew> {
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
  const bor = joins(crawlId, 'Bor');
  const cita = joins(crawlId, 'Cita');
  await sync();
  await fireEvent.press(tab('Crew'));
  await screen.findByText('Members · 3');
  const me = await appData().database.get<{ person_id: string }>('SELECT person_id FROM identity');
  return { app, crawlId, me: me!.person_id, bor, cita };
}

const sheetPath = (crawlId: string, personId: string) => `/crawl/${crawlId}/member/${personId}`;
const crewPath = (crawlId: string) => `/crawl/${crawlId}/crew`;

// The same, with Bor's sheet open.
async function onBorsSheet(): Promise<Crew> {
  const crew = await onCrew();
  await fireEvent.press(button('Bor'));
  await waitFor(() => expect(crew.app.getPathname()).toBe(sheetPath(crew.crawlId, crew.bor)));
  await screen.findByRole('button', { name: 'Make admin' });
  return crew;
}

// Bor is an admin too, made one by somebody else.
async function withBorAdmin(): Promise<Crew> {
  const crew = await onCrew();
  server.memberMadeAdmin(crew.crawlId, crew.bor);
  await sync();
  await waitFor(() => expect(screen.getAllByText('Admin')).toHaveLength(2));
  return crew;
}

// Ana is a plain member from now on: Bor is the admin.
async function asPlainMember(): Promise<Crew> {
  const crew = await withBorAdmin();
  server.memberSteppedDown(crew.crawlId, crew.me);
  await sync();
  await waitFor(() => expect(screen.getAllByText('Admin')).toHaveLength(1));
  return crew;
}

const said = () => screen.queryByTestId('member-sheet-said')?.props.children ?? null;
const memberOnServer = (crawlId: string, personId: string) =>
  server.members.get(crawlId)?.get(personId);

describe('the Crew tab of an admin', () => {
  it('makes a row a button only where the sheet has something to offer', async () => {
    const { crawlId, cita } = await onCrew();
    // Two plain members: each row opens a sheet. Her own row does not.
    expect(button('Bor').props.accessibilityHint).toBe('Make admin, or remove from the crawl');
    expect(button('Cita')).toBeTruthy();
    expect(noButton('Ana')).toBe(true);
    expect(screen.getAllByText('Admin')).toHaveLength(1);

    // An admin's row does not either: nothing touches another admin.
    server.memberMadeAdmin(crawlId, cita);
    await sync();
    await waitFor(() => expect(noButton('Cita')).toBe(true));
    expect(screen.getAllByText('Admin')).toHaveLength(2);
    expect(button('Bor')).toBeTruthy();
  });

  it('opens the sheet with the two actions, and no call is made by looking', async () => {
    await onBorsSheet();
    expect(isOff('Make admin')).toBe(false);
    expect(isOff('Remove from the crawl')).toBe(false);
    expect(screen.queryByText('Show on the map')).toBeNull();
    expect(callsOf('makeAdmin')).toEqual([]);
    expect(callsOf('removeMember')).toEqual([]);
  });
});

describe('"Make admin"', () => {
  it('asks first; "Cancel" goes back to the two actions and asks the server nothing', async () => {
    await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    expect(screen.getByText('Make Bor an admin?')).toBeTruthy();
    expect(noButton('Remove from the crawl')).toBe(true);
    await fireEvent.press(button('Cancel'));
    expect(button('Remove from the crawl')).toBeTruthy();
    await quietMoment();
    expect(callsOf('makeAdmin')).toEqual([]);
  });

  it('makes the member an admin: the sheet closes, the label shows, the row is no button', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    await fireEvent.press(button('Make admin'));
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)));
    await waitFor(() => expect(screen.getAllByText('Admin')).toHaveLength(2));
    expect(noButton('Bor')).toBe(true);
    expect(callsOf('makeAdmin')).toEqual([{ call: 'makeAdmin', body: { crawlId, personId: bor } }]);
    expect(memberOnServer(crawlId, bor)).toMatchObject({ isAdmin: true });
  });

  it('two presses before the button is off are one call', async () => {
    const { app, crawlId } = await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    server.slow(50);
    const confirm = button('Make admin');
    await pressTwice(confirm);
    expect(isOff('Making admin...')).toBe(true);
    expect(isOff('Cancel')).toBe(true);
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)), { timeout: 9000 });
    expect(callsOf('makeAdmin')).toHaveLength(1);
  }, 30_000);

  it('the member left a moment before: the sheet says so and offers only to close', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    server.memberLeaves(crawlId, bor);
    await fireEvent.press(button('Make admin'));
    await waitFor(() => expect(said()).toBe('Bor is no longer in the crawl.'));
    expect(noButton('Make admin')).toBe(true);
    expect(noButton('Remove from the crawl')).toBe(true);
    await fireEvent.press(button('Close'));
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)));
    expect(screen.getByText('Members · 2')).toBeTruthy();
  });

  it('someone who is an admin already is done, with nothing said', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    server.memberMadeAdmin(crawlId, bor);
    await fireEvent.press(button('Make admin'));
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)));
    await waitFor(() => expect(screen.getAllByText('Admin')).toHaveLength(2));
  });
});

describe('"Remove from the crawl"', () => {
  it('asks first, then removes: the sheet closes and the list has lost the row', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    expect(screen.getByText('Remove Bor from the crawl?')).toBeTruthy();
    expect(callsOf('removeMember')).toEqual([]);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    expect(screen.queryByText('Bor')).toBeNull();
    expect(callsOf('removeMember')).toEqual([
      { call: 'removeMember', body: { crawlId, personId: bor } },
    ]);
    expect(memberOnServer(crawlId, bor)).toBeUndefined();
    expect(server.pastMembers.get(crawlId)?.get(bor)).toMatchObject({ how: 'removed' });
  });

  it('two presses before the button is off are one call', async () => {
    const { app, crawlId } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.slow(50);
    const confirm = button('Remove from the crawl');
    await pressTwice(confirm);
    expect(isOff('Removing...')).toBe(true);
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)), { timeout: 9000 });
    expect(callsOf('removeMember')).toHaveLength(1);
  }, 30_000);

  it('the member was made an admin a moment before: told why, and nobody is removed', async () => {
    const { crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.memberMadeAdmin(crawlId, bor);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() =>
      expect(said()).toBe('Bor is an admin now, and an admin cannot be removed.'),
    );
    expect(noButton('Remove from the crawl')).toBe(true);
    expect(button('Close')).toBeTruthy();
    expect(memberOnServer(crawlId, bor)).toMatchObject({ isAdmin: true });
  });

  it('another admin removed them at the same moment: it is done, with nothing said', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.memberRemoved(crawlId, bor);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(app.getPathname()).toBe(crewPath(crawlId)));
    expect(await screen.findByText('Members · 2')).toBeTruthy();
  });

  it('the person stopped being an admin a moment before: told why', async () => {
    const { crawlId, me, bor, cita } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.memberMadeAdmin(crawlId, cita);
    server.memberSteppedDown(crawlId, me);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() =>
      expect(said()).toBe('You are not an admin any more: only an admin can remove a member.'),
    );
    expect(memberOnServer(crawlId, bor)).toBeDefined();
  });

  it('the crawl changed under the call: "try again", and the two actions are back', async () => {
    const { crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.failNext('removeMember', new ApiResponseError(409, 'try_again'));
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(said()).toBe(TRY_AGAIN));
    expect(isOff('Remove from the crawl')).toBe(false);
    expect(isOff('Make admin')).toBe(false);
    expect(memberOnServer(crawlId, bor)).toBeDefined();
    // The line is about the last answer: the next question takes it away.
    await fireEvent.press(button('Make admin'));
    expect(said()).toBeNull();
  });

  it('the crawl ended a moment before: everything of it closes to Crawls', async () => {
    const { app, crawlId } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.crawlEnds(crawlId);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  });
});

describe('with no connection, or no answer', () => {
  it('both actions are off with "Needs a connection", and nothing is asked', async () => {
    await onBorsSheet();
    await act(async () => setSystemOnline(false));
    expect(isOff('Make admin')).toBe(true);
    expect(isOff('Remove from the crawl')).toBe(true);
    expect(screen.getAllByText('Needs a connection')).toHaveLength(2);
    await fireEvent.press(button('Remove from the crawl'));
    expect(screen.queryByText('Remove Bor from the crawl?')).toBeNull();
    await act(async () => setSystemOnline(true));
    expect(isOff('Remove from the crawl')).toBe(false);
  });

  it('the connection goes while the question is open: the button is off, and says why', async () => {
    await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    await act(async () => setSystemOnline(false));
    expect(isOff('Remove from the crawl')).toBe(true);
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    await fireEvent.press(button('Remove from the crawl'));
    await quietMoment();
    expect(callsOf('removeMember')).toEqual([]);
  });

  it('a server that is not reached: the sheet says so, and nothing is sent again by itself', async () => {
    const { crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.failNext('removeMember', new ApiUnreachableError('no answer'));
    server.offline(true);
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() =>
      expect(said()).toBe(
        'Could not reach the server. If it got through all the same, the crew shows it when you are back online.',
      ),
    );
    expect(memberOnServer(crawlId, bor)).toBeDefined();

    server.offline(false);
    await sync();
    await quietMoment();
    expect(callsOf('removeMember')).toHaveLength(1);
    expect(memberOnServer(crawlId, bor)).toBeDefined();
  });

  it('a removal that arrived and whose reply was lost shows once the sync has it', async () => {
    const { crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.failNext('removeMember', new ApiUnreachableError('lost'), { afterApplying: true });
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(said()).toBe('Bor is no longer in the crawl.'));
    expect(noButton('Remove from the crawl')).toBe(true);
    expect(callsOf('removeMember')).toHaveLength(1);
    expect(memberOnServer(crawlId, bor)).toBeUndefined();
  });

  it('done, and the sync could not bring it yet: the sheet says so', async () => {
    await onBorsSheet();
    await fireEvent.press(button('Remove from the crawl'));
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(said()).toBe('Bor was removed. It shows here after the next sync.'));
    expect(noButton('Remove from the crawl')).toBe(true);
    expect(button('Close')).toBeTruthy();
  });

  it('made an admin, and the sync could not bring it yet: the sheet says so', async () => {
    await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button('Make admin'));
    await waitFor(() =>
      expect(said()).toBe('Bor is an admin now. It shows here after the next sync.'),
    );
    expect(noButton('Make admin')).toBe(true);
  });
});

describe('what changes while the sheet is open', () => {
  it('the member becomes an admin: the sheet says so and offers nothing', async () => {
    const { crawlId, bor } = await onBorsSheet();
    server.memberMadeAdmin(crawlId, bor);
    await sync();
    await waitFor(() =>
      expect(said()).toBe(
        'Bor is an admin. An admin cannot be removed, and only they can stop being one.',
      ),
    );
    expect(noButton('Make admin')).toBe(true);
    expect(noButton('Remove from the crawl')).toBe(true);
  });

  it('the member leaves: the sheet still names them', async () => {
    const { crawlId, bor } = await onBorsSheet();
    server.memberLeaves(crawlId, bor);
    await sync();
    await waitFor(() => expect(said()).toBe('Bor is no longer in the crawl.'));
  });

  it('the crawl ends: the sheet and the crawl close to Crawls', async () => {
    const { app, crawlId } = await onBorsSheet();
    server.crawlEnds(crawlId);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  });

  it('the person is removed themselves: the sheet and the crawl close to Crawls', async () => {
    const { app, crawlId, me, cita } = await onBorsSheet();
    server.memberMadeAdmin(crawlId, cita);
    server.memberSteppedDown(crawlId, me);
    server.memberRemoved(crawlId, me);
    await sync();
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    expect(await screen.findByText('You were removed from this crawl')).toBeTruthy();
  });
});

describe('a sheet that is put away while its answer is on the way', () => {
  // The system's swipe and back, Escape in the browser: the sheet goes, the call does not.
  const putAway = () =>
    act(async () => {
      router.back();
    });

  it('the answer closes nothing: the Crew tab stays', async () => {
    const { app, crawlId, bor } = await onBorsSheet();
    await fireEvent.press(button('Make admin'));
    server.slow(50);
    await fireEvent.press(button('Make admin'));
    await putAway();
    expect(app.getPathname()).toBe(crewPath(crawlId));
    await waitFor(() => expect(screen.getAllByText('Admin')).toHaveLength(2), { timeout: 9000 });
    await quietMoment();
    expect(app.getPathname()).toBe(crewPath(crawlId));
    expect(memberOnServer(crawlId, bor)).toMatchObject({ isAdmin: true });
  }, 30_000);
});

describe('a sheet of a crawl the device does not have', () => {
  it('says so, and closes to Crawls', async () => {
    const app = await renderApp('/crawls');
    await act(async () => {
      router.push(sheetPath(FIXTURE_CRAWL_ID, FIXTURE_MEMBER_ID) as Href);
    });
    expect(await screen.findByText('Crawl not found.')).toBeTruthy();
    expect(noButton('Make admin')).toBe(true);
    await fireEvent.press(button('Close'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
  });
});

describe('the other questions of Crawl settings', () => {
  it('"Leave the crawl": two presses before the button is off are one call', async () => {
    const { app } = await onCrew();
    await fireEvent.press(button('Crawl settings'));
    await fireEvent.press(await screen.findByRole('button', { name: 'Leave the crawl' }));
    server.slow(50);
    await pressTwice(button('Leave the crawl'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'), { timeout: 9000 });
    expect(callsOf('leaveCrawl')).toHaveLength(1);
  }, 30_000);

  it('"End the crawl": two presses before the button is off are one call', async () => {
    const { app } = await onCrew();
    await fireEvent.press(button('Crawl settings'));
    await fireEvent.press(await screen.findByRole('button', { name: 'End the crawl' }));
    await pressTwice(button('End the crawl'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'), { timeout: 9000 });
    expect(callsOf('endCrawl')).toHaveLength(1);
  }, 30_000);
});

describe('a plain member', () => {
  it('has no row that is a button, and no admin rows in Crawl settings', async () => {
    await asPlainMember();
    for (const name of ['Ana', 'Bor', 'Cita']) expect(noButton(name)).toBe(true);
    await fireEvent.press(button('Crawl settings'));
    expect(await screen.findByRole('button', { name: 'Leave the crawl' })).toBeTruthy();
    expect(noButton('Stop being an admin')).toBe(true);
    expect(noButton('End the crawl')).toBe(true);
  });

  it('who opens a sheet by its address is told why it offers nothing', async () => {
    const { crawlId, cita } = await asPlainMember();
    await act(async () => router.push(sheetPath(crawlId, cita) as never));
    await waitFor(() =>
      expect(said()).toBe('Only an admin can make someone an admin or remove them.'),
    );
    expect(noButton('Make admin')).toBe(true);
    expect(noButton('Remove from the crawl')).toBe(true);
    await quietMoment();
    expect(callsOf('makeAdmin')).toEqual([]);
    expect(callsOf('removeMember')).toEqual([]);
  });
});

describe('a sheet that has nothing to offer, for an admin', () => {
  it("the person's own", async () => {
    const { crawlId, me } = await onCrew();
    await act(async () => router.push(sheetPath(crawlId, me) as never));
    await waitFor(() =>
      expect(said()).toBe('This is you. What you can do yourself is in Crawl settings.'),
    );
    expect(noButton('Remove from the crawl')).toBe(true);
  });

  it('of someone who is not in the crawl', async () => {
    const { crawlId } = await onCrew();
    await act(async () =>
      router.push(sheetPath(crawlId, '00000000-0000-7000-8000-00000000dead') as never),
    );
    await waitFor(() => expect(said()).toBe('This person is not in the crawl.'));
  });
});

describe('"Stop being an admin"', () => {
  const STOP = 'Stop being an admin';
  const settingsSaid = (line: string) => screen.findByText(line);

  async function inSettings(crew: Crew) {
    await fireEvent.press(button('Crawl settings'));
    await screen.findByRole('button', { name: STOP });
    return crew;
  }

  it('is off for the only admin, and says why', async () => {
    await inSettings(await onCrew());
    expect(isOff(STOP)).toBe(true);
    expect(screen.getByText('You are the only admin')).toBeTruthy();
    await fireEvent.press(button(STOP));
    expect(screen.queryByText('Stop being an admin?')).toBeNull();
  });

  it('asks first, then makes the person a plain member: the admin rows go', async () => {
    const { crawlId, me } = await inSettings(await withBorAdmin());
    expect(isOff(STOP)).toBe(false);
    expect(screen.queryByText('You are the only admin')).toBeNull();
    await fireEvent.press(button(STOP));
    expect(screen.getByText('Stop being an admin?')).toBeTruthy();
    expect(callsOf('stepDown')).toEqual([]);
    await fireEvent.press(button(STOP));
    await waitFor(() => expect(noButton(STOP)).toBe(true));
    expect(noButton('End the crawl')).toBe(true);
    expect(button('Leave the crawl')).toBeTruthy();
    expect(screen.getByText('Only an admin can change these.')).toBeTruthy();
    expect(screen.queryByText('Stop being an admin?')).toBeNull();
    expect(callsOf('stepDown')).toEqual([{ call: 'stepDown', body: { crawlId } }]);
    expect(memberOnServer(crawlId, me)).toMatchObject({ isAdmin: false });
  });

  it('"Cancel" asks the server nothing', async () => {
    await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    await fireEvent.press(button('Cancel'));
    expect(button('End the crawl')).toBeTruthy();
    await quietMoment();
    expect(callsOf('stepDown')).toEqual([]);
  });

  it('two presses before the button is off are one call', async () => {
    await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.slow(50);
    const confirm = button(STOP);
    await pressTwice(confirm);
    expect(isOff('Stepping down...')).toBe(true);
    await waitFor(() => expect(noButton('Stepping down...')).toBe(true), { timeout: 9000 });
    expect(callsOf('stepDown')).toHaveLength(1);
  }, 30_000);

  it('the other admin stepped down a moment before: told why, and still an admin', async () => {
    const { crawlId, me, bor } = await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.memberSteppedDown(crawlId, bor);
    await fireEvent.press(button(STOP));
    expect(
      await settingsSaid('You are the only admin now. Make someone else an admin first.'),
    ).toBeTruthy();
    expect(memberOnServer(crawlId, me)).toMatchObject({ isAdmin: true });
    // The sync that followed brought why: the row is off.
    await waitFor(() => expect(isOff(STOP)).toBe(true));
  });

  it('the other admin steps down while the question is open: the button is off', async () => {
    const { crawlId, bor } = await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.memberSteppedDown(crawlId, bor);
    await sync();
    expect(await screen.findByText('You are the only admin.')).toBeTruthy();
    expect(isOff(STOP)).toBe(true);
  });

  it('with no connection the row is off with "Needs a connection"', async () => {
    await inSettings(await withBorAdmin());
    await act(async () => setSystemOnline(false));
    expect(isOff(STOP)).toBe(true);
    await fireEvent.press(button(STOP));
    expect(screen.queryByText('Stop being an admin?')).toBeNull();
  });

  it('a server that is not reached: the screen says so, and nothing is sent again', async () => {
    const { crawlId, me } = await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.failNext('stepDown', new ApiUnreachableError('no answer'));
    server.offline(true);
    await fireEvent.press(button(STOP));
    expect(
      await settingsSaid(
        'Could not reach the server. If it got through all the same, it shows here when you are back online.',
      ),
    ).toBeTruthy();
    server.offline(false);
    await sync();
    await quietMoment();
    expect(callsOf('stepDown')).toHaveLength(1);
    expect(memberOnServer(crawlId, me)).toMatchObject({ isAdmin: true });
  });

  it('done, and the sync could not bring it yet: the screen says so', async () => {
    await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.failNext('pull', new ApiResponseError(500, null));
    await fireEvent.press(button(STOP));
    expect(
      await settingsSaid('You are no longer an admin. It shows here after the next sync.'),
    ).toBeTruthy();
  });

  it('the crawl changed under the call: "try again"', async () => {
    await inSettings(await withBorAdmin());
    await fireEvent.press(button(STOP));
    server.failNext('stepDown', new ApiResponseError(409, 'try_again'));
    await fireEvent.press(button(STOP));
    expect(await settingsSaid(TRY_AGAIN)).toBeTruthy();
    expect(isOff(STOP)).toBe(false);
  });
});

describe('the fixtures', () => {
  const sheetAt = (fixture: string) =>
    `/crawl/${FIXTURE_CRAWL_ID}/member/${FIXTURE_MEMBER_ID}?fixture=${fixture}`;

  it('an admin on a member: both actions, and no server to ask', async () => {
    await renderApp(sheetAt('crew-admin'));
    expect(await screen.findByRole('button', { name: 'Make admin' })).toBeTruthy();
    await fireEvent.press(button('Remove from the crawl'));
    expect(screen.getByText('Remove Bor from the crawl?')).toBeTruthy();
    await fireEvent.press(button('Remove from the crawl'));
    await waitFor(() => expect(said()).toBe('There is no server to ask here.'));
    expect(button('Make admin')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it('a plain member on an admin: nothing to offer', async () => {
    await renderApp(sheetAt('crew-member'));
    await waitFor(() =>
      expect(said()).toBe('Only an admin can make someone an admin or remove them.'),
    );
    expect(screen.getByText('Admin')).toBeTruthy();
    expect(noButton('Make admin')).toBe(true);
  });

  it('the Crew tab of the admin has a button for each plain member', async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=crew-admin`);
    expect(await screen.findByRole('button', { name: 'Bor' })).toBeTruthy();
    expect(button('Cita')).toBeTruthy();
    expect(noButton('Ana')).toBe(true);
    // The sheet it opens is the fixture's too.
    await fireEvent.press(button('Bor'));
    expect(await screen.findByRole('button', { name: 'Make admin' })).toBeTruthy();
  });

  it("the Crew tab of a plain member has none, and Crawl settings no admin's rows", async () => {
    await renderApp(`/crawl/${FIXTURE_CRAWL_ID}/crew?fixture=crew-member`);
    await screen.findByText('Members · 2');
    expect(noButton('Bor')).toBe(true);
    expect(noButton('Ana')).toBe(true);
  });
});
