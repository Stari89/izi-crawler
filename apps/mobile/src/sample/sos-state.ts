import { useSyncExternalStore } from 'react';

// Which SOS the sample app pretends is open: someone else's, or the user's own. In memory only.
export type SampleSos = { kind: 'off' } | { kind: 'theirs' | 'mine'; crawlId: string };

const OFF: SampleSos = { kind: 'off' };
let current: SampleSos = OFF;
const listeners = new Set<() => void>();

export function getSampleSos(): SampleSos {
  return current;
}

export function setSampleSos(next: SampleSos): void {
  current = next;
  listeners.forEach((listener) => listener());
}

export function resetSampleSos(): void {
  setSampleSos(OFF);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSampleSos(): SampleSos {
  return useSyncExternalStore(subscribe, getSampleSos, getSampleSos);
}
