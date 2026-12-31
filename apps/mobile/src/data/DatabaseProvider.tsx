import { createContext, useContext } from 'react';

import type { Database } from './db/types';

const DatabaseContext = createContext<Database | null>(null);
const SourceContext = createContext('');

// `source` names what is behind `database` when one Database object stands for several in turn
// (the app's own, then a fixture a route names). An answer a query got from one source is not
// shown for another: see useQuery.
export function DatabaseProvider(props: {
  database: Database;
  source?: string;
  children: React.ReactNode;
}) {
  return (
    <DatabaseContext.Provider value={props.database}>
      <SourceContext.Provider value={props.source ?? ''}>{props.children}</SourceContext.Provider>
    </DatabaseContext.Provider>
  );
}

export function useDatabase(): Database {
  const database = useContext(DatabaseContext);
  if (!database) throw new Error('useDatabase needs a DatabaseProvider above it');
  return database;
}

export function useDatabaseSource(): string {
  return useContext(SourceContext);
}
