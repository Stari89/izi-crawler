import { act, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { ErrorBoundary } from '@/app/_layout';
import { sharedAppData } from '@/data/app/shared-app-data';
import * as open from '@/data/open';

import { renderApp } from './render-app';

let mockOpenFailure: Error | null = null;
jest.mock('@/data/open', () => {
  const actual = jest.requireActual('@/data/open') as typeof import('@/data/open');
  return {
    ...actual,
    openAppDatabase: jest.fn(async (fixture: string | null) => {
      if (mockOpenFailure) throw mockOpenFailure;
      return actual.openAppDatabase(fixture);
    }),
  };
});

beforeEach(() => {
  mockOpenFailure = null;
  jest.clearAllMocks();
});

test('the app opens the database once, for every screen', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByLabelText('Profile'));
  expect(await screen.findByText('No name yet')).toBeTruthy();
  await act(async () => router.push('/dev/database'));
  expect(app.getPathname()).toBe('/dev/database');
  expect(await screen.findByText(/^Open: /)).toBeTruthy();
  expect(open.openAppDatabase).toHaveBeenCalledTimes(1);
  expect(open.openAppDatabase).toHaveBeenCalledWith(null);
});

test('a database that does not open says so in place of the app, and Try again opens it', async () => {
  mockOpenFailure = new Error('the file is locked');
  const app = await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl: '/profile' });
  expect(await screen.findByText('Izi Crawler could not open its data')).toBeTruthy();
  expect(screen.getByText('the file is locked')).toBeTruthy();
  expect(screen.queryByText('Delete my data')).toBeNull();

  // Still failing: the message stays.
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('the file is locked')).toBeTruthy();

  mockOpenFailure = null;
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  // The route that was asked for, with its data.
  expect(await screen.findByText('Delete my data')).toBeTruthy();
  expect(app.getPathname()).toBe('/profile');
  expect(screen.queryByText('Izi Crawler could not open its data')).toBeNull();
});

test('a fixture that does not open covers the screens, and the way back uncovers them', async () => {
  const app = await renderApp('/profile');
  await screen.findByText('No name yet');
  mockOpenFailure = new Error('no such fixture file');
  await act(async () => router.push('/profile?fixture=named'));
  expect(await screen.findByText('no such fixture file')).toBeTruthy();
  expect(screen.getByTestId('data-cover')).toBeTruthy();
  // Still failing.
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('no such fixture file')).toBeTruthy();

  // Back on the route of the device's own database, it opens again and the cover goes.
  mockOpenFailure = null;
  await act(async () => router.back());
  await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
  expect(app.getPathname()).toBe('/profile');
  expect(screen.getByText('No name yet')).toBeTruthy();
});

test('a fixture that opens on Try again shows its data', async () => {
  await renderApp('/profile');
  await screen.findByText('No name yet');
  mockOpenFailure = new Error('no such fixture file');
  await act(async () => router.push('/profile?fixture=named'));
  expect(await screen.findByText('no such fixture file')).toBeTruthy();
  mockOpenFailure = null;
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
  await waitFor(() =>
    expect(screen.getAllByTestId('profile-name').at(-1)).toHaveTextContent('Ana'),
  );
});

test('a query that fails reaches the error boundary, and Try again starts the app again', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const app = await renderApp('/crawls');
  const database = sharedAppData(() => {
    throw new Error('the app is not rendered');
  }).database;
  await database.run('ALTER TABLE outbox RENAME TO outbox_gone');
  await act(async () => router.push('/dev/sync'));
  expect(await screen.findByRole('header', { name: 'Something went wrong' })).toBeTruthy();
  expect(screen.getByText(/no such table/)).toBeTruthy();

  // The boundary stands in place of the whole root, so the app's data is closed under it: the
  // repair goes to the file itself.
  const { openExpoEngine } = jest.requireMock('@/data/db/expo-engine') as {
    openExpoEngine(name: string): Promise<{ run(sql: string, params: unknown[]): Promise<void> }>;
  };
  await (await openExpoEngine('izi.db')).run('ALTER TABLE outbox_gone RENAME TO outbox', []);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  // The whole app starts again, with its data open.
  await waitFor(() => expect(screen.queryByText('Something went wrong')).toBeNull());
  await act(async () => router.push('/dev/sync'));
  expect(await screen.findByText('Nothing waiting')).toBeTruthy();
  expect(app.getPathname()).toBe('/dev/sync');
  errors.mockRestore();
});

test('a screen that throws shows the problem and can try again', async () => {
  const retry = jest.fn(async () => undefined);
  await render(<ErrorBoundary error={new Error('no such table: me')} retry={retry} />);
  expect(screen.getByRole('header', { name: 'Something went wrong' })).toBeTruthy();
  expect(screen.getByText('no such table: me')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
});
