import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useAppData } from '../app/AppDataProvider';

// How often a screen that waits for others' changes asks. The live connection (the gateway)
// replaces this timer later.
export const LIVE_PULL_EVERY_MS = 4000;

// While `enabled`, its screen is focused and the app is in the foreground, asks the sync for a
// small pull every few seconds (see `poll` on the runner: only when the sync is idle, so never
// during a cycle or a retry pause). Where no sync runs (a fixture, no API address) it asks
// nothing. For the screens of a crawl that is on, and later for whoever waits to be let in.
export function useLivePull(enabled: boolean): void {
  const appData = useAppData();
  const isFocused = useIsFocused();
  const isOn = enabled && isFocused;
  useEffect(() => {
    if (!isOn) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') appData.poll();
    }, LIVE_PULL_EVERY_MS);
    return () => clearInterval(timer);
  }, [appData, isOn]);
}
