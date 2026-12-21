import type { Database, Queries } from './types';

export type Migration = { version: number; name: string; up(tx: Queries): Promise<void> };

export class DatabaseTooNewError extends Error {
  constructor(databaseVersion: number, codeVersion: number) {
    super(
      `The database is at version ${databaseVersion}, but this app only knows versions up to ${codeVersion}.`,
    );
    this.name = 'DatabaseTooNewError';
  }
}

export async function schemaVersion(db: Queries): Promise<number> {
  const row = await db.get<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

export async function migrate(db: Database, list: readonly Migration[]): Promise<void> {
  list.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(
        `Migration "${migration.name}" has version ${migration.version}; expected ${index + 1} (versions must be 1, 2, 3, ... in order).`,
      );
    }
  });

  const current = await schemaVersion(db);
  if (current > list.length) throw new DatabaseTooNewError(current, list.length);

  for (const migration of list.slice(current)) {
    await db.transaction(async (tx) => {
      await migration.up(tx);
      // PRAGMA cannot take a bound parameter: the number goes into the text, so it is checked first.
      if (!Number.isInteger(migration.version) || migration.version < 1) {
        throw new Error(`Invalid migration version ${migration.version}.`);
      }
      await tx.run(`PRAGMA user_version = ${migration.version}`);
    });
  }
}
