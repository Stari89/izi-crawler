import { act, renderHook } from '@testing-library/react-native';
import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';

import {
  isOffline,
  isSystemOnline,
  onOnlineChange,
  resetOnline,
  setApiReachable,
  setSystemOnline,
  useOffline,
  watchSystemConnection,
} from './online';

jest.mock('expo-network', () => ({
  NetworkStateType: { NONE: 'NONE', UNKNOWN: 'UNKNOWN', WIFI: 'WIFI' },
  getNetworkStateAsync: jest.fn(),
  addNetworkStateListener: jest.fn(),
}));

afterEach(() => resetOnline());

describe('the state', () => {
  it('starts not offline', () => {
    expect(isOffline()).toBe(false);
  });

  it('is offline when the system has no connection or the API was not reached', () => {
    setSystemOnline(false);
    expect(isOffline()).toBe(true);
    setApiReachable(false);
    setSystemOnline(true);
    expect(isOffline()).toBe(true);
    setApiReachable(true);
    expect(isOffline()).toBe(false);
  });

  it('calls a listener once per change, and not after it unsubscribed', () => {
    const listener = jest.fn();
    const unsubscribe = onOnlineChange(listener);
    setSystemOnline(true);
    expect(listener).not.toHaveBeenCalled();
    setSystemOnline(false);
    setSystemOnline(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setSystemOnline(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('tells a listener that the connection is back while the API is still not reached', () => {
    setApiReachable(false);
    setSystemOnline(false);
    const seen: boolean[] = [];
    const unsubscribe = onOnlineChange(() => seen.push(isSystemOnline()));
    setSystemOnline(true);
    unsubscribe();
    expect(seen).toEqual([true]);
    expect(isOffline()).toBe(true);
  });

  it('goes on to the other listeners when one throws', () => {
    const removeBroken = onOnlineChange(() => {
      throw new Error('broken listener');
    });
    const other = jest.fn();
    const removeOther = onOnlineChange(other);
    expect(() => setSystemOnline(false)).not.toThrow();
    expect(other).toHaveBeenCalledTimes(1);
    removeBroken();
    removeOther();
  });

  it('useOffline rerenders', async () => {
    const { result } = await renderHook(() => useOffline());
    expect(result.current).toBe(false);
    await act(async () => setSystemOnline(false));
    expect(result.current).toBe(true);
    await act(async () => resetOnline());
    expect(result.current).toBe(false);
  });
});

describe('watchSystemConnection', () => {
  const NONE = { type: 'NONE', isConnected: false } as NetworkState;
  const WIFI = { type: 'WIFI', isConnected: true } as NetworkState;
  const remove = jest.fn();
  let emit: (state: NetworkState) => void;
  let answer: { resolve: (state: NetworkState) => void; reject: (error: Error) => void };

  beforeEach(() => {
    remove.mockClear();
    jest.mocked(addNetworkStateListener).mockImplementation((listener) => {
      emit = listener;
      return { remove };
    });
    jest.mocked(getNetworkStateAsync).mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          answer = { resolve, reject };
        }),
    );
  });

  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('takes the current state and then every change', async () => {
    const stop = watchSystemConnection();
    answer.resolve(NONE);
    await settle();
    expect(isOffline()).toBe(true);
    emit(WIFI);
    expect(isOffline()).toBe(false);
    emit(NONE);
    expect(isOffline()).toBe(true);
    stop();
  });

  it.each([
    ['no answer in the state', {}],
    ['a connection of a kind the system does not know', { type: 'UNKNOWN', isConnected: false }],
    // The API may still be reachable, such as on a network that blocks the system's own check.
    ['no internet by the system', { type: 'WIFI', isConnected: true, isInternetReachable: false }],
  ])('takes %s as online', (_name, state) => {
    const stop = watchSystemConnection();
    emit(NONE);
    emit(state as NetworkState);
    expect(isOffline()).toBe(false);
    stop();
  });

  it('keeps a change that arrived before the current state did', async () => {
    const stop = watchSystemConnection();
    emit(WIFI);
    answer.resolve(NONE);
    await settle();
    expect(isOffline()).toBe(false);
    stop();
  });

  it('is online when the current state cannot be read', async () => {
    setSystemOnline(false);
    const stop = watchSystemConnection();
    answer.reject(new Error('unavailable'));
    await settle();
    expect(isOffline()).toBe(false);
    stop();
  });

  it('changes nothing after it was stopped', async () => {
    watchSystemConnection()();
    expect(remove).toHaveBeenCalledTimes(1);
    answer.resolve(NONE);
    await settle();
    expect(isOffline()).toBe(false);
  });
});
