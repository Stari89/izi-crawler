import { act, fireEvent, screen } from '@testing-library/react-native';

process.env.EXPO_PUBLIC_API_URL = 'http://health.test';

const mockFetchHealth = jest.fn();
jest.mock('@/api/health', () => ({
  fetchHealth: (...args: unknown[]) => mockFetchHealth(...args),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderApp } = require('./render-app') as typeof import('./render-app');

const body = (status: 'ok' | 'degraded', database: 'up' | 'down') => ({
  status,
  version: '1.2.3',
  checks: { database, storage: 'up' },
});

test('while checking: shows Checking..., the URL, and a disabled Check again', async () => {
  mockFetchHealth.mockReturnValue(new Promise(() => {}));
  await renderApp('/dev/health');
  expect(screen.getByText('Checking...')).toBeTruthy();
  expect(screen.getByText('API: http://health.test')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Check again' })).toBeDisabled();
});

test('ok: shows the status and the version, and Check again runs another check', async () => {
  mockFetchHealth.mockResolvedValue({ kind: 'ok', body: body('ok', 'up') });
  await renderApp('/dev/health');
  expect(await screen.findByText('Status: ok')).toBeTruthy();
  expect(screen.getByText('API version: 1.2.3')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Check again' });
  expect(button).toBeEnabled();
  mockFetchHealth.mockClear();
  await act(async () => {
    await fireEvent.press(button);
  });
  expect(mockFetchHealth).toHaveBeenCalledTimes(1);
});

test('degraded: lists the failing checks', async () => {
  mockFetchHealth.mockResolvedValue({ kind: 'degraded', body: body('degraded', 'down') });
  await renderApp('/dev/health');
  expect(await screen.findByText('Status: degraded')).toBeTruthy();
  expect(screen.getByText('Failing: database')).toBeTruthy();
  expect(screen.getByText('API version: 1.2.3')).toBeTruthy();
});

test('unreachable: shows the error and no version', async () => {
  mockFetchHealth.mockResolvedValue({ kind: 'unreachable', error: 'boom' });
  await renderApp('/dev/health');
  expect(await screen.findByText('Unreachable: boom')).toBeTruthy();
  expect(screen.queryByText(/API version/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
});
