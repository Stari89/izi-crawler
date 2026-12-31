import type { AppData } from './app-data';

// The app's one AppData, for the whole run, whatever mounts and unmounts the provider: everything
// that opens or closes the database goes through its one queue. This file imports nothing, so a
// test's set-up can close it without loading the data layer.
let shared: AppData | null = null;

export function sharedAppData(create: () => AppData): AppData {
  return (shared ??= create());
}

export function hasSharedAppData(): boolean {
  return shared !== null;
}

// For tests: closes the app's data and forgets it, so the next render is a first open again.
export async function closeSharedAppData(): Promise<void> {
  const appData = shared;
  shared = null;
  await appData?.close();
}
