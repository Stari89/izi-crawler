import { useEffect, useRef, useState } from 'react';

import { useDatabase } from './DatabaseProvider';
import type { Row, SqlValue } from './db/types';

function keyOf(values: readonly unknown[]): string {
  return JSON.stringify(values, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// Runs the query, and again whenever one of `tables` is written. `rows` is undefined until the first answer.
export function useQuery<T extends Row = Row>(
  sql: string,
  params: readonly SqlValue[],
  tables: readonly string[],
): { rows: T[] | undefined; error: Error | undefined } {
  const database = useDatabase();
  // Compared by value: an inline array does not rerun the query on every render.
  const paramsKey = keyOf(params);
  const tablesKey = keyOf(tables.map((t) => t.toLowerCase()));
  const latestParams = useRef(params);
  const latestTables = useRef(tables);
  useEffect(() => {
    latestParams.current = params;
    latestTables.current = tables;
  });
  const [result, setResult] = useState<{ rows: T[] | undefined; error: Error | undefined }>({
    rows: undefined,
    error: undefined,
  });

  useEffect(() => {
    let active = true;
    let latest = 0;
    const watched = new Set(latestTables.current.map((t) => t.toLowerCase()));

    function run() {
      const mine = ++latest;
      database.all<T>(sql, latestParams.current).then(
        (rows) => {
          if (active && mine === latest) setResult({ rows, error: undefined });
        },
        (error: unknown) => {
          if (active && mine === latest) {
            setResult({ rows: undefined, error: error instanceof Error ? error : new Error(String(error)) });
          }
        },
      );
    }

    run();
    const off = database.onChange((changed) => {
      for (const name of changed) {
        if (watched.has(name.toLowerCase())) {
          run();
          return;
        }
      }
    });
    return () => {
      active = false;
      off();
    };
  }, [database, sql, paramsKey, tablesKey]);

  return result;
}
