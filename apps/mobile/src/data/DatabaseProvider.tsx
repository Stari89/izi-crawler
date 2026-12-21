import { createContext, useContext } from 'react';

import type { Database } from './db/types';

const DatabaseContext = createContext<Database | null>(null);

export function DatabaseProvider(props: { database: Database; children: React.ReactNode }) {
  return <DatabaseContext.Provider value={props.database}>{props.children}</DatabaseContext.Provider>;
}

export function useDatabase(): Database {
  const database = useContext(DatabaseContext);
  if (!database) throw new Error('useDatabase needs a DatabaseProvider above it');
  return database;
}
