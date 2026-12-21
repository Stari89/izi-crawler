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

export async function deleteExpoDatabase(fileName: string): Promise<void> {
  try {
    await SQLite.deleteDatabaseAsync(fileName);
  } catch {
    // Nothing to delete: the file does not exist yet.
  }
}
