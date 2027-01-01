import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ApiResponseError, ApiUnreachableError } from '@/data/sync/api';
import { resetOnline, setApiReachable } from '@/data/online';
import { createHttpApi } from '@/data/sync/http-api';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';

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

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const callsOf = () => server.calls.map(({ call }) => call);

test("opening it shows the app's own identity and asks the server nothing", async () => {
  await renderApp('/dev/sync');
  expect(await screen.findByText(/^Identity: [0-9a-f]{8}, not registered$/)).toBeTruthy();
  expect(screen.getByText('Sync: quiet: not registered and nothing to send')).toBeTruthy();
  expect(screen.getByText('Online')).toBeTruthy();
  expect(await screen.findByText('Name: None')).toBeTruthy();
  expect(await screen.findByText('No crawls')).toBeTruthy();
  expect(await screen.findByText('Nothing waiting')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sync now' })).toBeDisabled();
  expect(server.calls).toEqual([]);
  expect(createHttpApi).toHaveBeenCalledWith('http://sync.test');
});

test('Set the name starts the sync by itself, which registers and sends it', async () => {
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Set the name');
  expect(await screen.findByText('Name: Tester (sent)')).toBeTruthy();
  expect(await screen.findByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeTruthy();
  expect(await screen.findByText('Sync: idle')).toBeTruthy();
  expect([...server.persons.values()]).toEqual([{ name: 'Tester' }]);
  expect(await screen.findByText('Nothing waiting')).toBeTruthy();
});

test('without an API address the name waits, and Discard removes it', async () => {
  delete process.env.EXPO_PUBLIC_API_URL;
  await renderApp('/dev/sync');
  expect(await screen.findByText('Sync: off: API URL not configured')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Start the sync' })).toBeDisabled();
  await press('Set the name');
  expect(await screen.findByText('Name: Tester (waiting)')).toBeTruthy();
  expect(await screen.findByText('set-name: waiting')).toBeTruthy();
  await press('Discard');
  expect(await screen.findByText('Name: None')).toBeTruthy();
  expect(await screen.findByText('Nothing waiting')).toBeTruthy();
  expect(createHttpApi).not.toHaveBeenCalled();
});

test('Start a crawl shows the crawl, and a second one shows the error', async () => {
  await renderApp('/dev/sync');
  await screen.findByText('No crawls');
  await press('Start a crawl');
  expect(await screen.findByText(/^\d{4}-\d\d-\d\dT.*\((waiting|sent)\)$/)).toBeTruthy();
  await press('Start a crawl');
  expect(await screen.findByText(/already in a crawl/i)).toBeTruthy();
});

test('an entry on its way cannot be discarded, and the screen says so', async () => {
  // The push leaves and gets no answer, twice: the retries come after 2 and 5 seconds.
  server.failNext('push', new ApiUnreachableError('no answer'));
  server.failNext('push', new ApiUnreachableError('no answer'));
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Set the name');
  expect(await screen.findByText('Sync: waiting to retry')).toBeTruthy();
  expect(await screen.findByText('Offline')).toBeTruthy();
  await press('Discard');
  expect(await screen.findByText(/on its way/i)).toBeTruthy();
  expect(screen.getByText('Name: Tester (waiting)')).toBeTruthy();
});

test('Stop the sync stops it, Start the sync starts it again, Sync now asks again', async () => {
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Start the sync');
  // Starting it here ends the quiet: the device registers with nothing to send.
  expect(await screen.findByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeTruthy();
  expect(await screen.findByText('Sync: idle')).toBeTruthy();

  const pulls = () => callsOf().filter((call) => call === 'pull').length;
  const before = pulls();
  await press('Sync now');
  await waitFor(() => expect(pulls()).toBe(before + 1));

  await press('Stop the sync');
  expect(await screen.findByText('Sync: stopped here')).toBeTruthy();
  await press('Set the name');
  expect(await screen.findByText('Name: Tester (waiting)')).toBeTruthy();
  expect(server.persons.values().next().value).toEqual({ name: null });

  await press('Start the sync');
  expect(await screen.findByText('Name: Tester (sent)')).toBeTruthy();
});

test('a refusal shows its reason', async () => {
  server.refuseNext('set-name', 'name_length');
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Set the name');
  expect(await screen.findByText(/^Name: None \(refused: .+\)$/)).toBeTruthy();
  expect(await screen.findByText(/^set-name: refused: .+$/)).toBeTruthy();
});

test('a sync that cannot go on says why', async () => {
  server.failNext('registerDevice', new ApiResponseError(409, 'device_exists'));
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Set the name');
  expect(await screen.findByText('Sync: stopped: device_exists')).toBeTruthy();
});

test('Offline follows the online state', async () => {
  await renderApp('/dev/sync');
  expect(await screen.findByText('Online')).toBeTruthy();
  await act(async () => setApiReachable(false));
  expect(screen.getByText('Offline')).toBeTruthy();
});

test('a fixture never syncs, whatever is pressed', async () => {
  await renderApp('/dev/sync?fixture=named');
  expect(await screen.findByText('Sync: off: a fixture never syncs')).toBeTruthy();
  expect(await screen.findByText('Name: Ana (sent)')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Start the sync' })).toBeDisabled();
  await press('Set the name');
  expect(await screen.findByText('Name: Tester (waiting)')).toBeTruthy();
  expect(server.calls).toEqual([]);
});

test("a crawl shows its details and its feed's position as the device stores them", async () => {
  await renderApp('/dev/sync');
  await screen.findByText('Name: None');
  await press('Set the name');
  await screen.findByText('Name: Tester (sent)');
  await press('Start a crawl');
  const [crawlId] = await waitFor(() => {
    const ids = [...server.crawls.keys()];
    expect(ids).toHaveLength(1);
    return ids;
  });
  const code = server.details.get(crawlId!)!.inviteCode;
  expect(
    await screen.findByText(`Details: code ${code}, admins let in, started by Tester`),
  ).toBeTruthy();
  expect(screen.getByText('Feed position: 3')).toBeTruthy();
  expect(screen.getByText('Requests to join held: none')).toBeTruthy();

  // The requests as the device holds them: all of them, whoever may answer.
  server.someoneAsks(crawlId!, 'Dora');
  server.someoneAsks(crawlId!, 'Edo', { removedEarlier: true });
  await press('Sync now');
  expect(
    await screen.findByText('Requests to join held: Dora, Edo (removed earlier)'),
  ).toBeTruthy();

  server.crawlEnds(crawlId!);
  await press('Sync now');
  expect(
    await screen.findByText('Details: code none, admins let in, started by Tester'),
  ).toBeTruthy();
  expect(screen.getByText('Requests to join held: none')).toBeTruthy();
  expect(screen.getByText('Feed position: 9')).toBeTruthy();
});
