import { act, cleanup, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import { closeSharedAppData, sharedAppData } from '@/data/app/shared-app-data';
import { createDeviceKeyStore } from '@/data/identity/key-store';
import { resetOnline, setSystemOnline } from '@/data/online';
import { ApiUnreachableError } from '@/data/sync/api';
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

const nameField = () => screen.getByLabelText('Your name');
const button = (name: string) => screen.getByRole('button', { name });
const names = () => [...server.persons.values()].map((person) => person.name);

// The app's own database, as the screens have it.
const appDatabase = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  }).database;
const outbox = () => appDatabase().all('SELECT type, status FROM outbox ORDER BY seq');

async function typeName(name: string) {
  await fireEvent.changeText(nameField(), name);
  await fireEvent(nameField(), 'blur');
}

describe('first open', () => {
  it('shows a person icon for the profile, asks nothing and tells the server nothing', async () => {
    const app = await renderApp('/');
    expect(app.getPathname()).toBe('/crawls');
    expect(await screen.findByTestId('profile-icon')).toBeTruthy();
    expect(server.calls).toEqual([]);
  });
});

describe('Who are you?, when starting', () => {
  it('keeps Continue disabled until the name is 1 to 40 characters', async () => {
    await renderApp('/who');
    await waitFor(() => expect(nameField()).toBeTruthy());
    expect(button('Continue')).toBeDisabled();
    await fireEvent.changeText(nameField(), '   ');
    expect(button('Continue')).toBeDisabled();
    await fireEvent.changeText(nameField(), 'a'.repeat(41));
    expect(button('Continue')).toBeDisabled();
    expect(screen.getByText('A name has 1 to 40 characters.')).toBeTruthy();
    await fireEvent.changeText(nameField(), `  ${'a'.repeat(40)} `);
    expect(button('Continue')).toBeEnabled();
    expect(screen.queryByLabelText(/photo/i)).toBeNull();
    expect(screen.queryByText(/sign in/i)).toBeNull();
  });

  it('saves the name, sends it, and goes on in place of the screen', async () => {
    const app = await renderApp('/crawls');
    await fireEvent.press(button('Crawl!'));
    await fireEvent.press(screen.getByText('Start a crawl'));
    expect(app.getPathname()).toBe('/who');
    await fireEvent.changeText(nameField(), '  Ana ');
    await fireEvent.press(button('Continue'));
    await waitFor(() => expect(app.getPathname()).toMatch(/^\/crawl\/[^/]+\/map$/));
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await testRouter.back('/crawls');
    expect(await screen.findByLabelText('Profile')).toHaveTextContent('A');
  });

  it('submitting the field continues too', async () => {
    const app = await renderApp('/who');
    await waitFor(() => expect(nameField()).toBeTruthy());
    await fireEvent.changeText(nameField(), 'Ana');
    await fireEvent(nameField(), 'submitEditing');
    await waitFor(() => expect(app.getPathname()).toMatch(/^\/crawl\/[^/]+\/map$/));
  });

  it('shows the name a person already has', async () => {
    await renderApp('/who?fixture=named');
    await waitFor(() => expect(nameField().props.value).toBe('Ana'));
    expect(button('Continue')).toBeEnabled();
  });
});

describe('Profile', () => {
  it('before a name: a person icon, an empty field, the offer to sign in, and no account rows', async () => {
    await renderApp('/profile');
    expect(await screen.findByTestId('profile-avatar-icon')).toBeTruthy();
    expect(screen.getByText('No name yet')).toBeTruthy();
    expect(nameField().props.value).toBe('');
    expect(screen.getByText('The name your crew sees.')).toBeTruthy();
    expect(screen.getByText('Keep your crawls')).toBeTruthy();
    expect(button('Sign in')).toBeTruthy();
    expect(button('Create an account')).toBeTruthy();
    expect(button('Delete my data')).toBeEnabled();
    expect(screen.getByText('Map and venue data © OpenStreetMap contributors')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Dev' })).toBeTruthy();
    for (const gone of ['Sign out', 'Delete account', 'Sign-in methods', 'Linked']) {
      expect(screen.queryByText(gone)).toBeNull();
    }
  });

  it('with a name: the initial and the name', async () => {
    await renderApp('/profile?fixture=named');
    expect(await screen.findByTestId('profile-avatar-initial')).toHaveTextContent('A');
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    expect(nameField().props.value).toBe('Ana');
    expect(screen.queryByText('Waiting to send')).toBeNull();
  });

  it('a name that waits says so', async () => {
    await renderApp('/profile?fixture=name-waiting');
    expect(await screen.findByText('Waiting to send')).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
  });

  it('a name the server refused shows the reason, and Discard removes it', async () => {
    await renderApp('/profile?fixture=name-refused');
    expect(await screen.findByText('Not sent: A name is 1 to 40 characters')).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    await fireEvent.press(button('Discard'));
    await waitFor(() => expect(screen.queryByText(/^Not sent: /)).toBeNull());
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
  });

  it('saves the name when the field is left, and the server gets it', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    expect(await screen.findByTestId('profile-name')).toHaveTextContent('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());

    await typeName('Ana K');
    await waitFor(() => expect(names()).toEqual(['Ana K']));
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana K');
  });

  it('with no connection the name shows at once, waits, and is sent when the connection is back', async () => {
    server.offline(true);
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Bo');
    expect(await screen.findByTestId('profile-name')).toHaveTextContent('Bo');
    expect(await screen.findByText('Waiting to send')).toBeTruthy();
    expect(names()).toEqual([]);

    server.offline(false);
    // The connection coming back is a trigger; the retry pause is not waited for.
    await act(async () => setSystemOnline(false));
    await act(async () => setSystemOnline(true));
    await waitFor(() => expect(names()).toEqual(['Bo']));
    await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());
  });

  it('does not save what cannot be a name, and says the rule', async () => {
    await renderApp('/profile?fixture=named');
    await waitFor(() => expect(nameField().props.value).toBe('Ana'));
    await typeName('   ');
    expect(screen.getByText('A name has 1 to 40 characters.')).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    await typeName('a'.repeat(41));
    expect(screen.getByText('A name has 1 to 40 characters.')).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    // The same name again, with spaces round it, is no change.
    await typeName(' Ana ');
    expect(screen.getByText('The name your crew sees.')).toBeTruthy();
    // Nothing was written, and nothing went wrong on the way.
    expect(await outbox()).toEqual([]);
    expect(await appDatabase().get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    expect(screen.queryByText('Waiting to send')).toBeNull();
    expect(screen.queryByText(/^Could not save/)).toBeNull();
  });

  it('submitting the field saves the name, once, though the field is left right after', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await fireEvent.changeText(nameField(), 'Ana');
    // "Done" on the keyboard: submit, then blur, before the first save has ended.
    await act(async () => {
      nameField().props.onSubmitEditing();
      nameField().props.onBlur();
    });
    expect(await screen.findByTestId('profile-name')).toHaveTextContent('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    const pushed = server.calls.flatMap((c) =>
      c.call === 'push' ? (c.body as { actions: { type: string }[] }).actions : [],
    );
    expect(pushed.filter(({ type }) => type === 'set-name')).toHaveLength(1);
  });

  it('a name typed and not left is saved when the screen goes', async () => {
    const app = await renderApp('/crawls');
    await fireEvent.press(screen.getByLabelText('Profile'));
    await screen.findByText('No name yet');
    await fireEvent.changeText(nameField(), 'Ana');
    await fireEvent.press(button('Back'));
    await waitFor(() => expect(app.getPathname()).toBe('/crawls'));
    await waitFor(() => expect(screen.getByLabelText('Profile')).toHaveTextContent('A'));
  });

  it('a refused name says why and can be discarded', async () => {
    server.refuseNext('set-name', 'name_length');
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    expect(await screen.findByText(/^Not sent: .+/)).toBeTruthy();
    await fireEvent.press(button('Discard'));
    await waitFor(() => expect(screen.queryByText(/^Not sent: /)).toBeNull());
    expect(screen.getByText('No name yet')).toBeTruthy();
  });
});

describe('Delete my data', () => {
  async function namedOnServer() {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());
  }

  it('asks first, and Cancel changes nothing', async () => {
    await namedOnServer();
    await fireEvent.press(button('Delete my data'));
    expect(screen.getByText('Delete your data?')).toBeTruthy();
    expect(screen.getByText(/from this device and from the server/)).toBeTruthy();
    await fireEvent.press(button('Cancel'));
    expect(screen.queryByText('Delete your data?')).toBeNull();
    expect(button('Delete my data')).toBeTruthy();
    expect(names()).toEqual(['Ana']);
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
  });

  it('deletes on the server and on the device, and the app is as on first open', async () => {
    await namedOnServer();
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText('No name yet')).toBeTruthy();
    expect(names()).toEqual([]);
    expect(nameField().props.value).toBe('');
    expect(screen.queryByText('Delete your data?')).toBeNull();
    // A new person: the next name registers again.
    await typeName('Bo');
    await waitFor(() => expect(names()).toEqual(['Bo']));
  });

  it('a device that never registered deletes with no connection', async () => {
    server.offline(true);
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await act(async () => setSystemOnline(false));
    expect(button('Delete my data')).toBeEnabled();
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    await waitFor(() => expect(screen.queryByText('Delete your data?')).toBeNull());
    expect(server.calls).toEqual([]);
  });

  it('a registered device needs a connection: the row is disabled and says so', async () => {
    await namedOnServer();
    await act(async () => setSystemOnline(false));
    expect(button('Delete my data')).toBeDisabled();
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    await fireEvent.press(button('Delete my data'));
    expect(screen.queryByText('Delete your data?')).toBeNull();
  });

  it('when the server is not reached it says nothing was deleted, and nothing is', async () => {
    await namedOnServer();
    server.offline(true);
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    expect(
      await screen.findByText('Could not reach the server. Nothing was deleted.'),
    ).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    server.offline(false);
    expect(names()).toEqual(['Ana']);
  });

  it('when the answer is lost it says the deletion did not finish, and the next try finishes it', async () => {
    await namedOnServer();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText(/Deleting your data did not finish/)).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText('No name yet')).toBeTruthy();
    expect(screen.queryByText(/Deleting your data did not finish/)).toBeNull();
  });
});

describe('a name typed and not saved', () => {
  it('is not given to the new person when the data is deleted', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());
    // Typed, with the keyboard still up.
    await fireEvent.changeText(nameField(), 'Ana K');
    await fireEvent.press(button('Delete my data'));
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText('No name yet')).toBeTruthy();
    // Whatever the screen still had to write has been written by the time these reads answer.
    await appDatabase().get('SELECT 1');
    expect(await appDatabase().all('SELECT name FROM me')).toEqual([]);
    expect(await outbox()).toEqual([]);
    expect(names()).toEqual([]);
  });

  it('stays in the field when it was typed while another name was being saved', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await fireEvent.changeText(nameField(), 'Ana');
    await act(async () => {
      nameField().props.onBlur();
      nameField().props.onChangeText('Ana K');
    });
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana'));
    expect(nameField().props.value).toBe('Ana K');
  });
});

describe('a device that lost its key', () => {
  it('says so, syncs nothing, and Delete my data starts it afresh on the device only', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await waitFor(() => expect(screen.queryByText('Waiting to send')).toBeNull());
    // The key store is emptied behind the app's back, as a restored backup leaves it.
    await cleanup();
    await closeSharedAppData();
    await createDeviceKeyStore().clear();
    const calls = server.calls.length;

    await renderApp('/profile');
    expect(
      await screen.findByText(/This device lost its key and cannot sync any more/),
    ).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    await act(async () => setSystemOnline(false));
    expect(button('Delete my data')).toBeEnabled();
    await fireEvent.press(button('Delete my data'));
    expect(screen.getByText(/What the server holds stays there/)).toBeTruthy();
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText('No name yet')).toBeTruthy();
    expect(screen.queryByText(/This device lost its key/)).toBeNull();
    expect(server.calls).toHaveLength(calls);
  });
});

describe('a registered device with no API address', () => {
  it('says why it could not delete, and deletes nothing', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Ana');
    await waitFor(() => expect(names()).toEqual(['Ana']));
    await cleanup();
    await closeSharedAppData();
    delete process.env.EXPO_PUBLIC_API_URL;

    await renderApp('/profile');
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete my data' }));
    await fireEvent.press(button('Delete'));
    expect(await screen.findByText('Could not delete: API URL not configured')).toBeTruthy();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana');
    expect(names()).toEqual(['Ana']);
  });
});

describe('the database a route names', () => {
  it('a fixture shows on its route, and the real data is back on the next route', async () => {
    const app = await renderApp('/profile');
    await screen.findByText('No name yet');
    await typeName('Real');
    await waitFor(() => expect(names()).toEqual(['Real']));
    const calls = server.calls.length;

    await act(async () => router.push('/profile?fixture=named'));
    await waitFor(() =>
      expect(screen.getAllByTestId('profile-name').at(-1)).toHaveTextContent('Ana'),
    );
    expect(screen.queryByTestId('data-cover')).toBeNull();
    expect(app.getPathname()).toBe('/profile');

    await act(async () => router.back());
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Real'));
    // Nothing of the fixture reached the server.
    expect(names()).toEqual(['Real']);
    expect(server.calls.filter(({ call }) => call === 'push')).toHaveLength(
      server.calls.slice(0, calls).filter(({ call }) => call === 'push').length,
    );
  });
});
