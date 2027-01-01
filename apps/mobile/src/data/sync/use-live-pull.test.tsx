import { renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { LIVE_PULL_EVERY_MS, useLivePull } from './use-live-pull';

let mockIsFocused = true;
jest.mock('expo-router', () => ({ useIsFocused: () => mockIsFocused }));
const mockPoll = jest.fn();
jest.mock('../app/AppDataProvider', () => ({ useAppData: () => ({ poll: mockPoll }) }));

// The test preset's AppState has no state of its own.
const realState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
let appState: string;

beforeEach(() => {
  jest.useFakeTimers();
  mockIsFocused = true;
  mockPoll.mockClear();
  appState = 'active';
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => appState });
});

afterEach(() => {
  jest.useRealTimers();
  if (realState) Object.defineProperty(AppState, 'currentState', realState);
});

const rendered = (enabled: boolean) =>
  renderHook(({ on }: { on: boolean }) => useLivePull(on), { initialProps: { on: enabled } });

it('polls every 4 seconds, not at once', async () => {
  expect(LIVE_PULL_EVERY_MS).toBe(4000);
  await rendered(true);
  expect(mockPoll).not.toHaveBeenCalled();
  jest.advanceTimersByTime(3999);
  expect(mockPoll).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(mockPoll).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(8000);
  expect(mockPoll).toHaveBeenCalledTimes(3);
});

it('does nothing while it is not enabled, and stops when it no longer is', async () => {
  const hook = await rendered(false);
  jest.advanceTimersByTime(20_000);
  expect(mockPoll).not.toHaveBeenCalled();
  await hook.rerender({ on: true });
  jest.advanceTimersByTime(4000);
  expect(mockPoll).toHaveBeenCalledTimes(1);
  await hook.rerender({ on: false });
  jest.advanceTimersByTime(20_000);
  expect(mockPoll).toHaveBeenCalledTimes(1);
});

it('does nothing on a screen that is not focused', async () => {
  mockIsFocused = false;
  const hook = await rendered(true);
  jest.advanceTimersByTime(20_000);
  expect(mockPoll).not.toHaveBeenCalled();
  mockIsFocused = true;
  await hook.rerender({ on: true });
  jest.advanceTimersByTime(4000);
  expect(mockPoll).toHaveBeenCalledTimes(1);
});

it('does nothing while the app is not in the foreground', async () => {
  await rendered(true);
  appState = 'background';
  jest.advanceTimersByTime(20_000);
  expect(mockPoll).not.toHaveBeenCalled();
  appState = 'active';
  jest.advanceTimersByTime(4000);
  expect(mockPoll).toHaveBeenCalledTimes(1);
});

it('stops when its screen goes', async () => {
  const hook = await rendered(true);
  await hook.unmount();
  jest.advanceTimersByTime(20_000);
  expect(mockPoll).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
