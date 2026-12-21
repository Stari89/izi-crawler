import * as SQLite from 'expo-sqlite';
import type { Engine, Row, SqlValue } from './types';

// expo-sqlite on Android, iOS and the web (WebAssembly, in the browser's private file storage).
// Change tracking is not used from here: the wrapper in database.ts does it.
export async function openExpoEngine(fileName: string): Promise<Engine> {
  const sqlite = await SQLite.openDatabaseAsync(fileName);
  try {
    await sqlite.runAsync('PRAGMA journal_mode = WAL');
    await sqlite.runAsync('PRAGMA foreign_keys = ON');
  } catch (error) {
    await sqlite.closeAsync().catch(() => undefined);
    throw error;
  }
  return {
    async run(sql, params) {
      await sqlite.runAsync(sql, params as SqlValue[]);
    },
    async all(sql, params) {
      return sqlite.getAllAsync<Row>(sql, params as SqlValue[]);
    },
    async close() {
      await sqlite.closeAsync();
    },
  };
}

// What each platform throws when the file is missing, from the expo-sqlite ~58.0.19 sources:
// - Android: DatabaseNotFoundException, message "Database '<name>' not found".
// - iOS: DatabaseNotFoundException, message "Database <name> not found" (the same code,
//   E_SQLITE_DELETE_DATABASE, as "currently open", so only the message tells them apart).
// - Web: deleting a missing file in the worker does not throw.
// Anything else (still open in this process, file cannot be removed) is a real failure.
// The module wraps the text ("... Caused by: ..."), so the message is searched, not compared.
export function isDatabaseNotFound(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Database .+ not found/.test(message) && !/currently open/.test(message);
}

// Deletes the file if it exists. Only "it does not exist" is ignored; any other failure rejects.
export async function deleteExpoDatabase(fileName: string): Promise<void> {
  try {
    await SQLite.deleteDatabaseAsync(fileName);
  } catch (error) {
    if (!isDatabaseNotFound(error)) throw error;
  }
}
