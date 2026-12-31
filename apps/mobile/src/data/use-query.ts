import { useEffect, useRef, useState } from 'react';

import { useDatabase, useDatabaseSource } from './DatabaseProvider';
import type { Database, Row, SqlValue } from './db/types';

function keyOf(values: readonly unknown[]): string {
  return JSON.stringify(values, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// Runs the query, and again whenever one of `tables` is written. `rows` is undefined until the first answer.
// When the provider's source changes (another database behind the same object), the answer of
// the one before is dropped at once and the query runs again: a screen never acts on it.
export function useQuery<T extends Row = Row>(
  sql: string,
  params: readonly SqlValue[],
  tables: readonly string[],
): { rows: T[] | undefined; error: Error | undefined } {
  const database = useDatabase();
  const source = useDatabaseSource();
  // Compared by value: an inline array does not rerun the query on every render.
  const paramsKey = keyOf(params);
  const tablesKey = keyOf(tables.map((t) => t.toLowerCase()));
  const latestParams = useRef(params);
  const latestTables = useRef(tables);
  useEffect(() => {
    latestParams.current = params;
    latestTables.current = tables;
  });
  // The answer is kept with the query it belongs to: a different query has no answer yet.
  const [result, setResult] = useState<{
    database: Database;
    source: string;
    sql: string;
    paramsKey: string;
    rows: T[] | undefined;
    error: Error | undefined;
  }>();

  useEffect(() => {
    let active = true;
    let latest = 0;
    const watched = new Set(latestTables.current.map((t) => t.toLowerCase()));

    function run() {
      const mine = ++latest;
      database.all<T>(sql, latestParams.current).then(
        (rows) => {
          if (active && mine === latest)
            setResult({ database, source, sql, paramsKey, rows, error: undefined });
        },
        (error: unknown) => {
          if (active && mine === latest) {
            setResult({
              database,
              source,
              sql,
              paramsKey,
              rows: undefined,
              error: error instanceof Error ? error : new Error(String(error)),
            });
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
  }, [database, source, sql, paramsKey, tablesKey]);

  if (
    !result ||
    result.database !== database ||
    result.source !== source ||
    result.sql !== sql ||
    result.paramsKey !== paramsKey
  ) {
    return { rows: undefined, error: undefined };
  }
  return { rows: result.rows, error: result.error };
}

// The rows of a live query, for a hook a screen uses. A query that fails is a fault of the app or
// of the database, and nothing a screen could show instead: it is thrown to the error boundary.
export function useRows<T extends Row = Row>(
  sql: string,
  params: readonly SqlValue[],
  tables: readonly string[],
): T[] | undefined {
  const { rows, error } = useQuery<T>(sql, params, tables);
  if (error) throw error;
  return rows;
}
