import { useGlobalSearchParams } from 'expo-router';
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { appApiUrl } from '@/api/app-api-url';

import { DatabaseProvider } from '../DatabaseProvider';
import { createDeviceKeyStore } from '../identity/key-store';
import { openAppDatabase, resolveFixtureName } from '../open';
import { createHttpApi } from '../sync/http-api';
import { type AppData, type AppDataState, createAppData } from './app-data';
import { sharedAppData } from './shared-app-data';

const AppDataContext = createContext<AppData | null>(null);

function createDeviceAppData(): AppData {
  return createAppData({
    open: (fixture) => openAppDatabase(fixture),
    createApi() {
      const url = appApiUrl();
      return url ? createHttpApi(url) : null;
    },
    deviceKeyStore: createDeviceKeyStore(),
  });
}

// The app's data for everything beneath: one database for the run, opened here and nowhere
// else, with its sync. The database is the app's own, or the fixture a route names with
// ?fixture=<name> in a build that has fixtures. This renders its children at once: what to show
// while the database opens, or when it does not, is the root layout's.
export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [appData] = useState(() => sharedAppData(createDeviceAppData));
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const wanted = resolveFixtureName(typeof fixture === 'string' ? fixture : null);

  useEffect(() => {
    appData.open(wanted);
  }, [appData, wanted]);

  useEffect(
    () => () => {
      void appData.close();
    },
    [appData],
  );

  return (
    <AppDataContext.Provider value={appData}>
      <DatabaseProvider database={appData.database}>{children}</DatabaseProvider>
    </AppDataContext.Provider>
  );
}

export function useAppData(): AppData {
  const appData = useContext(AppDataContext);
  if (!appData) throw new Error('useAppData needs an AppDataProvider above it');
  return appData;
}

export function useAppDataState(): AppDataState {
  const appData = useAppData();
  return useSyncExternalStore(appData.onState, appData.state, appData.state);
}
