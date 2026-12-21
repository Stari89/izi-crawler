import { DatabaseTooNewError, migrate, schemaVersion, type Migration } from './migrate';
import { createTestDatabase } from './testing/test-database';

function tableMigration(version: number, table: string, up = jest.fn()): Migration {
  return {
    version,
    name: `create ${table}`,
    async up(tx) {
      up();
      await tx.run(`CREATE TABLE ${table} (id TEXT PRIMARY KEY NOT NULL) STRICT`);
    },
  };
}

async function tableNames(db: ReturnType<typeof createTestDatabase>): Promise<string[]> {
  const rows = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  return rows.map((row) => row.name);
}

describe('migrate', () => {
  it('runs the missing migrations in order and sets the version', async () => {
    const db = createTestDatabase();
    await migrate(db, [tableMigration(1, 'a'), tableMigration(2, 'b')]);
    expect(await schemaVersion(db)).toBe(2);
    expect(await tableNames(db)).toEqual(['a', 'b']);
  });

  it('runs nothing when the database is up to date', async () => {
    const db = createTestDatabase();
    const up1 = jest.fn();
    const up2 = jest.fn();
    const list = [tableMigration(1, 'a', up1), tableMigration(2, 'b', up2)];
    await migrate(db, list);
    await migrate(db, list);
    expect(up1).toHaveBeenCalledTimes(1);
    expect(up2).toHaveBeenCalledTimes(1);
  });

  it('runs only the newer ones on an older database', async () => {
    const db = createTestDatabase();
    await migrate(db, [tableMigration(1, 'a')]);
    const up1 = jest.fn();
    const up2 = jest.fn();
    await migrate(db, [tableMigration(1, 'a', up1), tableMigration(2, 'b', up2)]);
    expect(up1).not.toHaveBeenCalled();
    expect(up2).toHaveBeenCalledTimes(1);
    expect(await schemaVersion(db)).toBe(2);
  });

  it('a failing migration rolls back, leaves the version unchanged and rethrows', async () => {
    const db = createTestDatabase();
    const failing: Migration = {
      version: 2,
      name: 'fails',
      async up(tx) {
        await tx.run('CREATE TABLE b (id TEXT PRIMARY KEY NOT NULL) STRICT');
        throw new Error('boom');
      },
    };
    await expect(migrate(db, [tableMigration(1, 'a'), failing])).rejects.toThrow('boom');
    expect(await tableNames(db)).toEqual(['a']);
    expect(await schemaVersion(db)).toBe(1);
  });

  it('a database newer than the code throws DatabaseTooNewError and changes nothing', async () => {
    const db = createTestDatabase();
    await migrate(db, [tableMigration(1, 'a'), tableMigration(2, 'b')]);
    const error = await migrate(db, [tableMigration(1, 'a')]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseTooNewError);
    expect((error as Error).message).toContain('2');
    expect((error as Error).message).toContain('1');
    expect(await schemaVersion(db)).toBe(2);
    expect(await tableNames(db)).toEqual(['a', 'b']);
  });

  it('rejects a list whose versions are not 1, 2, 3, ... in order', async () => {
    const db = createTestDatabase();
    await expect(migrate(db, [tableMigration(2, 'a')])).rejects.toThrow();
    await expect(migrate(db, [tableMigration(1, 'a'), tableMigration(3, 'b')])).rejects.toThrow();
    await expect(migrate(db, [tableMigration(1, 'a'), tableMigration(1, 'b')])).rejects.toThrow();
    expect(await tableNames(db)).toEqual([]);
  });
});
