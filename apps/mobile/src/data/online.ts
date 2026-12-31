import {
  addNetworkStateListener,
  getNetworkStateAsync,
  type NetworkState,
  NetworkStateType,
} from 'expo-network';
import { useSyncExternalStore } from 'react';

// Whether the device is online. In memory only.
let systemOnline = true;
let apiReachable = true;
const listeners = new Set<() => void>();

function set(nextSystemOnline: boolean, nextApiReachable: boolean): void {
  if (nextSystemOnline === systemOnline && nextApiReachable === apiReachable) return;
  systemOnline = nextSystemOnline;
  apiReachable = nextApiReachable;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener's fault must not keep the others, or the caller, from going on.
    }
  }
}

export function setSystemOnline(online: boolean): void {
  set(online, apiReachable);
}

export function setApiReachable(reachable: boolean): void {
  set(systemOnline, reachable);
}

// The system's word alone. The sync still tries while the API is not reached.
export function isSystemOnline(): boolean {
  return systemOnline;
}

// The system says there is no connection, or the API was not reached.
export function isOffline(): boolean {
  return !systemOnline || !apiReachable;
}

// Called when either of the two changes, also when isOffline() stays the same.
export function onOnlineChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOffline(): boolean {
  return useSyncExternalStore(onOnlineChange, isOffline, isOffline);
}

export function resetOnline(): void {
  set(true, true);
}

// Only a clear "not connected" counts: Android also gives false when it cannot tell (UNKNOWN).
// isInternetReachable is not used: it can be false on a network where the API answers.
const isConnected = ({ isConnected, type }: NetworkState) =>
  isConnected !== false || type === NetworkStateType.UNKNOWN;

export function watchSystemConnection(): () => void {
  // A change, or the end of the watch, makes the answer about the current state too old to use.
  let isAnswerOld = false;
  const subscription = addNetworkStateListener((state) => {
    isAnswerOld = true;
    setSystemOnline(isConnected(state));
  });
  const takeAnswer = (online: boolean) => {
    if (!isAnswerOld) setSystemOnline(online);
  };
  getNetworkStateAsync().then(
    (state) => takeAnswer(isConnected(state)),
    () => takeAnswer(true),
  );
  return () => {
    isAnswerOld = true;
    subscription.remove();
  };
}
